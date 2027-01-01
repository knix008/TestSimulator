//! A drawn object (a shape, a text box, a picture, a line) as macros see it. Sheets and slides keep
//! the same kind of element, so both object models use this.

use crate::obj::{hex_color, palette_hex, palette_index, rgb_number, ArgsX};
use crate::textrange::*;
use slidecore::model::{Arrow, Bullet, El, Fill, Line, Para, Run as TextRun, Shadow, TextBody, Theme};
use vba::run::error::{RtError, Run};
use vba::run::value::Value;
use vba::run::vm::Args;

/// The shape itself or one of its parts.
#[derive(Clone, PartialEq, Debug)]
pub enum Part {
    Shape,
    Fill,
    Line,
    /// The colour object of the fill (false) or the line (true).
    Color(bool),
    /// The second colour of a fill.
    Back,
    /// The colours of a gradient: all (0) or one, and that one's colour object.
    Stops(usize),
    StopColor(usize),
    Shadow,
    Frame,
    Text(usize, usize),
    /// All words, paragraphs… of a text: a collection that is also the text.
    Texts(usize, usize, Unit),
    Font(usize, usize),
    FontColor(usize, usize),
    Para(usize, usize),
    Bullet(usize, usize),
    Link(usize, usize),
    /// The values that bend a preset; 0: all of them.
    Adjust(usize),
    /// A picture's cut edges and colours.
    Picture,
    Glow,
    GlowColor,
    Soft,
    Mirror,
    /// Word art.
    Art,
}

impl Part {
    pub fn type_name(&self) -> &'static str {
        match self {
            Part::Shape => "Shape",
            Part::Fill => "FillFormat",
            Part::Line => "LineFormat",
            Part::Color(_) | Part::FontColor(..) | Part::Back | Part::StopColor(_) => "ColorFormat",
            Part::Stops(0) => "GradientStops",
            Part::Stops(_) => "GradientStop",
            Part::Shadow => "ShadowFormat",
            Part::Frame => "TextFrame",
            Part::Text(..) | Part::Texts(..) => "TextRange",
            Part::Font(..) => "Font",
            Part::Para(..) => "ParagraphFormat",
            Part::Bullet(..) => "BulletFormat",
            Part::Link(..) => "ActionSetting",
            Part::Adjust(_) => "Adjustments",
            Part::Picture => "PictureFormat",
            Part::Glow => "GlowFormat",
            Part::GlowColor => "ColorFormat",
            Part::Soft => "SoftEdgeFormat",
            Part::Mirror => "ReflectionFormat",
            Part::Art => "TextEffectFormat",
        }
    }
}

pub enum Got {
    Value(Value),
    Part(Part),
    /// The host answers.
    Other,
}

const SHAPES: &[(i64, &str)] = &[
    (1, "rect"), (2, "parallelogram"), (3, "trapezoid"), (4, "diamond"), (5, "roundRect"), (6, "octagon"), (7, "triangle"), (8, "rtTriangle"), (9, "ellipse"), (10, "hexagon"), (11, "plus"), (12, "pentagon"), (13, "can"), (14, "cube"), (15, "bevel"), (16, "foldedCorner"), (17, "smileyFace"), (18, "donut"), (19, "noSmoking"), (20, "blockArc"),
    (21, "heart"), (22, "lightningBolt"), (23, "sun"), (24, "moon"), (25, "arc"), (26, "bracketPair"), (27, "bracePair"), (28, "plaque"), (29, "leftBracket"), (30, "rightBracket"), (31, "leftBrace"), (32, "rightBrace"), (33, "rightArrow"), (34, "leftArrow"), (35, "upArrow"), (36, "downArrow"), (37, "leftRightArrow"), (38, "upDownArrow"), (39, "quadArrow"), (40, "leftRightUpArrow"),
    (41, "bentArrow"), (42, "uturnArrow"), (45, "curvedRightArrow"), (46, "curvedLeftArrow"), (47, "curvedUpArrow"), (48, "curvedDownArrow"), (49, "stripedRightArrow"), (50, "notchedRightArrow"), (51, "homePlate"), (52, "chevron"),
    (61, "flowChartProcess"), (62, "flowChartAlternateProcess"), (63, "flowChartDecision"), (64, "flowChartInputOutput"), (65, "flowChartPredefinedProcess"), (66, "flowChartInternalStorage"), (67, "flowChartDocument"), (68, "flowChartMultidocument"), (69, "flowChartTerminator"), (70, "flowChartPreparation"), (71, "flowChartManualInput"), (72, "flowChartManualOperation"), (73, "flowChartConnector"),
    (89, "irregularSeal1"), (90, "irregularSeal2"), (91, "star4"), (92, "star5"), (93, "star8"), (94, "star16"), (95, "star24"), (96, "star32"), (97, "ribbon2"), (98, "ribbon"), (103, "wave"), (104, "doubleWave"), (105, "wedgeRectCallout"), (106, "wedgeRoundRectCallout"), (107, "wedgeEllipseCallout"), (108, "cloudCallout"), (147, "star6"), (179, "cloud"),
];

pub fn shape_name(n: i64) -> Run<&'static str> {
    SHAPES.iter().find(|(i, _)| *i == n).map(|(_, s)| *s).ok_or_else(|| RtError::new(5))
}
pub fn shape_number(name: &str) -> i64 {
    SHAPES.iter().find(|(_, s)| *s == name).map_or(-2, |(i, _)| *i)
}

const DASHES: &[(i64, &str)] = &[(1, "solid"), (4, "dash"), (3, "dot"), (5, "dashDot"), (2, "dot"), (6, "dashDot"), (7, "lgDash"), (8, "dashDot"), (10, "dash"), (11, "dot")];

/// Scheme colours by the object model's theme colour numbers.
pub fn scheme_of(n: i64) -> Option<&'static str> {
    Some(match n {
        1 | 13 => "dk1",
        2 | 14 => "lt1",
        3 | 15 => "dk2",
        4 | 16 => "lt2",
        5..=10 => ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6"][n as usize - 5],
        11 => "hlink",
        12 => "folHlink",
        _ => return None,
    })
}
fn scheme_number(name: &str) -> i64 {
    match name {
        "dk1" | "tx1" => 13,
        "lt1" | "bg1" => 14,
        "dk2" | "tx2" => 15,
        "lt2" | "bg2" => 16,
        "hlink" => 11,
        "folHlink" => 12,
        s => s.strip_prefix("accent").and_then(|n| n.parse::<i64>().ok()).map_or(0, |n| n + 4),
    }
}
fn theme_hex(theme: &Theme, scheme: &str) -> String {
    serde_json::to_value(&theme.colors).ok().and_then(|v| v.get(scheme).and_then(|c| c.as_str().map(String::from))).unwrap_or_else(|| "#000000".into())
}

fn tri(b: bool) -> Got {
    Got::Value(Value::Long(-(b as i32)))
}
/// One value for a whole stretch of text; None when it is mixed.
fn same<T: PartialEq>(mut it: impl Iterator<Item = T>) -> Option<T> {
    let first = it.next()?;
    it.all(|x| x == first).then_some(first)
}

fn body(el: &El) -> Run<&TextBody> {
    el.text.as_ref().ok_or_else(|| RtError::say(-2147024809, "This shape has no text.", "이 도형에는 텍스트가 없습니다."))
}

fn sub(b: &TextBody, from: usize, to: usize, unit: Unit, a: &Args) -> Run<Got> {
    let Some(start) = a.int(0, "start")? else { return Ok(Got::Part(Part::Texts(from, to, unit))) };
    let n = a.int(1, "length")?.unwrap_or(1).max(0) as usize;
    let list = pieces(b, from, to, unit);
    let i = (start.max(1) - 1) as usize;
    if unit == Unit::Char {
        let s = (from + i).min(to);
        return Ok(Got::Part(Part::Text(s, (s + n).min(to))));
    }
    match (list.get(i), list.get((i + n.max(1) - 1).min(list.len().saturating_sub(1)))) {
        (Some(x), Some(y)) => Ok(Got::Part(Part::Text(x.0, y.1))),
        _ => Ok(Got::Part(Part::Text(to, to))),
    }
}

/// The adjust values of a shape in order: their names, their values and what 1 is worth.
fn adjusts(el: &El) -> Vec<(String, f64, f64)> {
    let list = slidecore::geom::adjust_defaults(el.shape.as_deref().unwrap_or("rect"));
    list.into_iter()
        .map(|(k, usual)| {
            let v = el.adj.as_ref().and_then(|a| a.get(&k)).copied().unwrap_or(usual);
            // Angles are kept in 60000ths of a degree, lengths as parts of 100000.
            let angle = matches!(el.shape.as_deref(), Some("arc" | "pie" | "chord" | "blockArc")) && !(el.shape.as_deref() == Some("blockArc") && k == "adj3");
            (k, v, if angle { 60000.0 } else { 100000.0 })
        })
        .collect()
}

/// Cuts a picture's edge to `cut` points of its whole size; the rest stays where it is.
fn crop(el: &mut El, side: &str, cut: f64) {
    let mut c = el.crop.clone().unwrap_or_default();
    let (w, h) = (el.w / (1.0 - c.l - c.r).max(0.01), el.h / (1.0 - c.t - c.b).max(0.01));
    let (x, y) = (el.x - c.l * w, el.y - c.t * h);
    match side {
        "cropleft" => c.l = (cut / w).min(0.99 - c.r),
        "cropright" => c.r = (cut / w).min(0.99 - c.l),
        "croptop" => c.t = (cut / h).min(0.99 - c.b),
        _ => c.b = (cut / h).min(0.99 - c.t),
    }
    (el.x, el.y, el.w, el.h) = (x + c.l * w, y + c.t * h, w * (1.0 - c.l - c.r), h * (1.0 - c.t - c.b));
    el.crop = Some(c);
}

/// Word art keeps its one text apart from the texts of shapes: here as one, so the same members work.
fn art_text(el: &El) -> Option<TextBody> {
    let art = el.art.as_ref().filter(|_| el.kind == "wordart" && el.text.is_none())?;
    let s = |k: &str| art[k].as_str().unwrap_or("").to_string();
    let run = |t: &str| TextRun { text: t.into(), font: s("font"), size: art["size"].as_f64().unwrap_or(36.0), bold: art["bold"] == true, italic: art["italic"] == true, color: art["fill"]["color"].as_str().unwrap_or("#000000").into(), ..Default::default() };
    let t = s("text");
    Some(TextBody { paragraphs: t.split('\n').map(|l| Para { runs: vec![run(l)], ..Default::default() }).collect(), ..Default::default() })
}
/// Word art takes the text back, with the looks of its first letters.
fn art_back(el: &mut El, old: &TextBody) {
    let Some(b) = el.text.take().filter(|b| b != old) else { return };
    let (Some(art), lines) = (&mut el.art, b.paragraphs.iter().map(Para::plain).collect::<Vec<_>>()) else { return };
    art["text"] = lines.join("\n").into();
    if let Some(r) = b.paragraphs.iter().flat_map(|p| &p.runs).next() {
        (art["size"], art["bold"], art["italic"]) = (r.size.into(), r.bold.into(), r.italic.into());
        if !r.font.is_empty() {
            art["font"] = r.font.clone().into();
        }
        if old.paragraphs.iter().flat_map(|p| &p.runs).next().is_some_and(|o| o.color != r.color) {
            art["fill"] = serde_json::json!({ "kind": "solid", "color": r.color });
        }
    }
}

/// Reads a member or calls a method of the part. What changes the element is done on `el`.
pub fn call(el: &mut El, part: &Part, name: &str, a: &Args) -> Run<Got> {
    let Some(b) = art_text(el) else { return call_own(el, part, name, a) };
    el.text = Some(b.clone());
    let r = call_own(el, part, name, a);
    art_back(el, &b);
    r
}
/// Sets a property. False: the host has it.
pub fn put(el: &mut El, part: &Part, name: &str, v: &Value, theme: &Theme) -> Run<bool> {
    let Some(b) = art_text(el) else { return put_own(el, part, name, v, theme) };
    el.text = Some(b.clone());
    let r = put_own(el, part, name, v, theme);
    art_back(el, &b);
    r
}

thread_local! {
    /// The second colour given to a plain fill, and the shape it was given to.
    static BACK: std::cell::RefCell<Option<(String, String)>> = const { std::cell::RefCell::new(None) };
}
pub fn kept_back(el: &El) -> Option<String> {
    BACK.with(|b| b.borrow().as_ref().filter(|b| b.0 == el.id).map(|b| b.1.clone()))
}

/// Sizes as they are read: without the dust of their units.
fn neat(x: f64) -> Value {
    Value::Double((x * 1e6).round() / 1e6)
}

fn cut(x: f64) -> Value {
    Value::Single((x * 100.0).round() as f32 / 100.0)
}

fn call_own(el: &mut El, part: &Part, name: &str, a: &Args) -> Run<Got> {
    let v = |x: Value| Ok(Got::Value(x));
    let p = |x: Part| Ok(Got::Part(x));
    match part {
        Part::Shape => match name {
            "left" => v(neat(el.x)),
            "top" => v(neat(el.y)),
            "width" => v(neat(el.w)),
            "height" => v(neat(el.h)),
            "texteffect" if el.kind == "wordart" => p(Part::Art),
            "rotation" => v(Value::Double(el.rot)),
            "name" => v(Value::str(&el.name)),
            "alternativetext" => v(Value::str(&el.alt)),
            "title" => v(Value::str("")),
            "horizontalflip" => Ok(tri(el.flip_h)),
            "verticalflip" => Ok(tri(el.flip_v)),
            "lockaspectratio" => Ok(tri(false)),
            "connector" => Ok(tri(el.kind == "line")),
            "visible" => Ok(tri(!el.invisible)),
            "adjustments" => match a.int(0, "index")? {
                Some(i) => call(el, &Part::Adjust(i.max(1) as usize), "", &Args::default()),
                None => p(Part::Adjust(0)),
            },
            "pictureformat" if el.kind == "image" => p(Part::Picture),
            "glow" => p(Part::Glow),
            "softedge" => p(Part::Soft),
            "reflection" => p(Part::Mirror),
            "fill" => p(Part::Fill),
            "line" => p(Part::Line),
            "shadow" => p(Part::Shadow),
            "textframe" | "textframe2" => p(Part::Frame),
            "hastextframe" => Ok(tri(el.text.is_some())),
            "hastable" => Ok(tri(el.table.is_some())),
            "haschart" => Ok(tri(el.chart.is_some())),
            "autoshapetype" => v(Value::int(el.shape.as_deref().map_or(if el.kind == "text" { 1 } else { -2 }, shape_number))),
            "type" => v(Value::Long(match el.kind.as_str() {
                _ if el.placeholder.is_some() => 14,
                "text" => 17,
                "line" => 9,
                "image" => 13,
                "object" => 7,
                "table" => 19,
                "chart" => 3,
                "group" => 6,
                "media" => 16,
                "diagram" => 24,
                "ink" => 22,
                "shape" if el.custom.is_some() => 5,
                _ => 1,
            })),
            "flip" => {
                match a.need(0, "flipcmd")?.to_i32()? {
                    0 => el.flip_h = !el.flip_h,
                    _ => el.flip_v = !el.flip_v,
                }
                v(Value::Empty)
            }
            "incrementleft" => {
                el.x += a.need(0, "increment")?.to_f64()?;
                v(Value::Empty)
            }
            "incrementtop" => {
                el.y += a.need(0, "increment")?.to_f64()?;
                v(Value::Empty)
            }
            "incrementrotation" => {
                el.rot = (el.rot + a.need(0, "increment")?.to_f64()?).rem_euclid(360.0);
                v(Value::Empty)
            }
            "scalewidth" | "scaleheight" => {
                let k = a.need(0, "factor")?.to_f64()?;
                let wide = name == "scalewidth";
                let old = if wide { el.w } else { el.h };
                let shift = match a.int(2, "fscale")?.unwrap_or(0) {
                    1 => old * (1.0 - k) / 2.0,
                    2 => old * (1.0 - k),
                    _ => 0.0,
                };
                if wide {
                    el.w = old * k;
                    el.x += shift;
                } else {
                    el.h = old * k;
                    el.y += shift;
                }
                v(Value::Empty)
            }
            _ => Ok(Got::Other),
        },
        Part::Art => {
            let end = text_len(body(el)?);
            match name {
                "text" => call_own(el, &Part::Text(0, end), "text", a),
                "fontname" | "fontsize" | "fontbold" | "fontitalic" => call_own(el, &Part::Font(0, end), &name[4..], a),
                "toggleverticaltext" => Ok(Got::Value(Value::Empty)),
                "alignment" => v(Value::Long(2)),
                "presettexteffect" | "presetshape" => v(Value::Long(1)),
                _ => Err(RtError::no_member(part.type_name(), name)),
            }
        }
        Part::Adjust(i) => {
            let list = adjusts(el);
            match name {
                "count" => v(Value::Long(list.len() as i32)),
                "item" | "" => {
                    let i = if *i > 0 { *i } else { a.need(0, "index")?.to_i32()?.max(1) as usize };
                    let (_, x, one) = list.get(i - 1).ok_or_else(|| RtError::new(9))?;
                    v(Value::Single((x / one) as f32))
                }
                _ => Err(RtError::no_member("Adjustments", name)),
            }
        }
        Part::Picture => {
            let c = el.crop.clone().unwrap_or_default();
            let (w, h) = (el.w / (1.0 - c.l - c.r).max(0.01), el.h / (1.0 - c.t - c.b).max(0.01));
            match name {
                "cropleft" => v(cut(c.l * w)),
                "cropright" => v(cut(c.r * w)),
                "croptop" => v(cut(c.t * h)),
                "cropbottom" => v(cut(c.b * h)),
                "brightness" => v(Value::Single((el.bright / 2.0 + 0.5) as f32)),
                "contrast" => v(Value::Single((el.contrast / 2.0 + 0.5) as f32)),
                "incrementbrightness" | "incrementcontrast" => {
                    let d = a.need(0, "increment")?.to_f64()? * 2.0;
                    let x = if name.ends_with("brightness") { &mut el.bright } else { &mut el.contrast };
                    *x = (*x + d).clamp(-1.0, 1.0);
                    v(Value::Empty)
                }
                "colortype" => v(Value::Long(match el.effects.as_ref().map(|e| e.recolor.as_str()) {
                    Some("gray") => 2,
                    Some(r) if r.starts_with("bw") => 3,
                    _ => 1,
                })),
                "transparentbackground" => Ok(tri(false)),
                _ => Err(RtError::no_member("PictureFormat", name)),
            }
        }
        Part::Glow => {
            let g = el.effects.as_ref().and_then(|e| e.glow.clone());
            match name {
                "color" => p(Part::GlowColor),
                "radius" => v(Value::Single(g.map_or(0.0, |g| g.radius) as f32)),
                "transparency" => v(Value::Single(g.map_or(0.0, |g| 1.0 - g.alpha) as f32)),
                _ => Err(RtError::no_member("GlowFormat", name)),
            }
        }
        Part::GlowColor => color_get(&el.effects.as_ref().and_then(|e| e.glow.as_ref()).map_or("#000000".into(), |g| g.color.clone()), None, name),
        Part::Soft => match name {
            "radius" => v(Value::Single(el.effects.as_ref().map_or(0.0, |e| e.soft) as f32)),
            "type" => v(Value::Long(i32::from(el.effects.as_ref().is_some_and(|e| e.soft > 0.0)))),
            _ => Err(RtError::no_member("SoftEdgeFormat", name)),
        },
        Part::Mirror => {
            let m = el.effects.as_ref().and_then(|e| e.reflection.clone());
            match name {
                "type" => v(Value::Long(i32::from(m.is_some()))),
                "size" => v(Value::Single(m.map_or(0.0, |m| m.size * 100.0) as f32)),
                "transparency" => v(Value::Single(m.map_or(0.0, |m| 1.0 - m.alpha) as f32)),
                "offset" => v(Value::Single(m.map_or(0.0, |m| m.gap) as f32)),
                "blur" => v(Value::Single(m.map_or(0.0, |m| m.blur) as f32)),
                _ => Err(RtError::no_member("ReflectionFormat", name)),
            }
        }
        Part::Fill => match name {
            "forecolor" => p(Part::Color(false)),
            "backcolor" => p(Part::Back),
            "gradientstops" => match a.int(0, "index")? {
                Some(i) => p(Part::Stops(i.max(1) as usize)),
                None => p(Part::Stops(0)),
            },
            "gradientangle" => v(Value::Single(if let Some(Fill::Gradient { angle, .. }) = &el.fill { *angle as f32 } else { 0.0 })),
            "gradientcolortype" => v(Value::Long(match &el.fill {
                Some(Fill::Gradient { stops, .. }) => if stops.len() > 2 { 4 } else { 2 },
                _ => -2,
            })),
            "gradientstyle" => v(Value::Long(match &el.fill {
                Some(Fill::Gradient { radial: true, .. }) => 7,
                Some(Fill::Gradient { angle, .. }) => match angle.rem_euclid(180.0) as i64 { 0 => 2, 45 => 3, 135 => 4, _ => 1 },
                _ => -2,
            })),
            "visible" => Ok(tri(el.fill.as_ref().is_some_and(|f| !f.is_none()))),
            "transparency" => v(Value::Single(match &el.fill {
                Some(Fill::Solid { alpha, .. }) => 1.0 - *alpha as f32,
                Some(Fill::Gradient { stops, .. }) => stops.first().map_or(0.0, |s| 1.0 - s.alpha as f32),
                _ => 0.0,
            })),
            "type" => v(Value::Long(match &el.fill {
                Some(Fill::Gradient { .. }) => 3,
                Some(Fill::Image { .. }) => 6,
                Some(Fill::Pattern { .. }) => 2,
                _ => 1,
            })),
            "solid" => {
                let c = el.fill.as_ref().and_then(|f| f.main_color()).unwrap_or("#ffffff").to_string();
                el.fill = Some(Fill::solid(&c));
                v(Value::Empty)
            }
            "onecolorgradient" | "twocolorgradient" | "presetgradient" => {
                let c = el.fill.as_ref().and_then(|f| f.main_color()).unwrap_or("#4472c4").to_string();
                let style = a.int(0, "style")?.unwrap_or(1);
                let angle = match style {
                    2 => 0.0,
                    3 => 45.0,
                    4 => 135.0,
                    _ => 90.0,
                };
                // One colour goes to its darker or lighter side; two go from the first to the second.
                let to = match name {
                    "onecolorgradient" => {
                        let d = a.num(2, "degree")?.unwrap_or(1.0).clamp(0.0, 1.0);
                        let part = |i: usize| i64::from_str_radix(c.get(i..i + 2).unwrap_or("80"), 16).unwrap_or(128) as f64;
                        let side = |x: f64| if d < 0.5 { x * d * 2.0 } else { x + (255.0 - x) * (d - 0.5) * 2.0 };
                        format!("#{:02x}{:02x}{:02x}", side(part(1)).round() as u8, side(part(3)).round() as u8, side(part(5)).round() as u8)
                    }
                    _ => kept_back(el).unwrap_or_else(|| "#ffffff".into()),
                };
                let (mut c, mut to) = (c, to);
                // The even variants run the other way.
                if a.int(1, "variant")?.unwrap_or(1) % 2 == 0 {
                    std::mem::swap(&mut c, &mut to);
                }
                el.fill = Some(Fill::Gradient { stops: vec![slidecore::model::Stop::new(0.0, &c), slidecore::model::Stop::new(1.0, &to)], angle, radial: style == 7 });
                v(Value::Empty)
            }
            _ => Err(RtError::no_member("FillFormat", name)),
        },
        Part::Back => {
            let hex = match &el.fill {
                Some(Fill::Gradient { stops, .. }) => stops.last().map(|s| s.color.clone()),
                Some(Fill::Pattern { back, .. }) => Some(back.clone()),
                _ => kept_back(el),
            };
            color_get(&hex.unwrap_or_else(|| "#ffffff".into()), None, name)
        }
        Part::Stops(i) => {
            let Some(Fill::Gradient { stops, .. }) = &mut el.fill else { return Err(RtError::new(5)) };
            match (i, name) {
                (0, "count") => v(Value::Long(stops.len() as i32)),
                (0, "item" | "") => p(Part::Stops(a.need(0, "index")?.to_i32()?.clamp(1, stops.len() as i32) as usize)),
                (0, "insert") => {
                    let mut s = slidecore::model::Stop::new(a.need(1, "position")?.to_f64()?.clamp(0.0, 1.0), &hex_color(a.need(0, "rgb")?.to_whole(i64::MIN, i64::MAX)?));
                    s.alpha = 1.0 - a.num(2, "transparency")?.unwrap_or(0.0).clamp(0.0, 1.0);
                    let at = stops.iter().position(|x| x.pos > s.pos).unwrap_or(stops.len());
                    stops.insert(at, s);
                    v(Value::Empty)
                }
                (0, "delete") => {
                    let i = a.int(0, "index")?.unwrap_or(stops.len() as i64);
                    if stops.len() <= 2 || i < 1 || i as usize > stops.len() {
                        return Err(RtError::new(5));
                    }
                    stops.remove(i as usize - 1);
                    v(Value::Empty)
                }
                (0, _) => Err(RtError::no_member("GradientStops", name)),
                (i, _) => {
                    let s = stops.get(i - 1).ok_or_else(|| RtError::new(9))?;
                    match name {
                        "color" => p(Part::StopColor(*i)),
                        "position" => v(Value::Single(s.pos as f32)),
                        "transparency" => v(Value::Single(1.0 - s.alpha as f32)),
                        _ => Err(RtError::no_member("GradientStop", name)),
                    }
                }
            }
        }
        Part::StopColor(i) => {
            let Some(Fill::Gradient { stops, .. }) = &el.fill else { return Err(RtError::new(5)) };
            let s = stops.get(i - 1).ok_or_else(|| RtError::new(9))?;
            color_get(&s.color, s.scheme.as_deref(), name)
        }
        Part::Line => match name {
            "forecolor" | "backcolor" => p(Part::Color(true)),
            "visible" => Ok(tri(el.line.as_ref().is_some_and(|l| l.width > 0.0))),
            "weight" => v(Value::Single(el.line.as_ref().map_or(0.0, |l| l.width) as f32)),
            "dashstyle" => v(Value::int(el.line.as_ref().map_or(1, |l| DASHES.iter().find(|(_, d)| *d == l.dash).map_or(1, |d| d.0)))),
            "style" => v(Value::Long(1)),
            "transparency" => v(Value::Single(el.line.as_ref().map_or(0.0, |l| 1.0 - l.alpha) as f32)),
            "endarrowheadstyle" | "beginarrowheadstyle" => {
                let a = el.arrow.clone().unwrap_or_default();
                let k = if name.starts_with("end") { a.head } else { a.tail };
                v(Value::Long(match k.as_str() {
                    "triangle" => 2,
                    "arrow" => 3,
                    "stealth" => 4,
                    "diamond" => 5,
                    "oval" => 6,
                    _ => 1,
                }))
            }
            _ => Err(RtError::no_member("LineFormat", name)),
        },
        Part::Color(line) => {
            let (hex, scheme) = if *line {
                el.line.as_ref().map_or(("#000000".into(), None), |l| (l.color.clone(), l.scheme.clone()))
            } else {
                let s = if let Some(Fill::Solid { scheme, .. }) = &el.fill { scheme.clone() } else { None };
                (el.fill.as_ref().and_then(|f| f.main_color()).unwrap_or("#ffffff").to_string(), s)
            };
            color_get(&hex, scheme.as_deref(), name)
        }
        Part::Shadow => match name {
            "visible" => Ok(tri(el.shadow.is_some())),
            "blur" => v(Value::Single(el.shadow.as_ref().map_or(0.0, |s| s.blur) as f32)),
            "offsetx" => v(Value::Single(el.shadow.as_ref().map_or(0.0, |s| s.dx) as f32)),
            "offsety" => v(Value::Single(el.shadow.as_ref().map_or(0.0, |s| s.dy) as f32)),
            "transparency" => v(Value::Single(el.shadow.as_ref().map_or(0.0, |s| 1.0 - s.alpha) as f32)),
            _ => Err(RtError::no_member("ShadowFormat", name)),
        },
        Part::Frame => match name {
            "hastext" => Ok(tri(el.text.as_ref().is_some_and(|t| text_len(t) > 0))),
            "textrange" => p(Part::Text(0, usize::MAX)),
            "characters" => match a.int(0, "start")? {
                Some(s) => {
                    let s = (s.max(1) - 1) as usize;
                    let end = a.int(1, "length")?.map_or(usize::MAX, |n| s + n.max(0) as usize);
                    p(Part::Text(s, end))
                }
                None => p(Part::Text(0, usize::MAX)),
            },
            "deletetext" => {
                if let Some(t) = &mut el.text {
                    let n = text_len(t);
                    set_text(t, 0, n, "");
                }
                v(Value::Empty)
            }
            _ => {
                let t = body(el)?;
                match name {
                    "marginleft" => v(Value::Single(t.insets[0] as f32)),
                    "margintop" => v(Value::Single(t.insets[1] as f32)),
                    "marginright" => v(Value::Single(t.insets[2] as f32)),
                    "marginbottom" => v(Value::Single(t.insets[3] as f32)),
                    "wordwrap" => Ok(tri(t.wrap)),
                    "autosize" => v(Value::Long(match t.autofit.as_str() {
                        "shape" => 1,
                        "shrink" | "text" => 2,
                        _ => 0,
                    })),
                    "verticalanchor" => v(Value::Long(match t.v_align.as_str() {
                        "middle" => 3,
                        "bottom" => 4,
                        _ => 1,
                    })),
                    "verticalalignment" => v(Value::Long(match t.v_align.as_str() {
                        "middle" => -4108,
                        "bottom" => -4107,
                        _ => -4160,
                    })),
                    "horizontalalignment" => v(Value::Long(match t.paragraphs.first().map(|p| p.align.as_str()) {
                        Some("center") => -4108,
                        Some("right") => -4152,
                        _ => -4131,
                    })),
                    "orientation" => v(Value::Long(if t.vertical { 5 } else { 1 })),
                    _ => Err(RtError::no_member("TextFrame", name)),
                }
            }
        },
        Part::Texts(from, to, unit) if matches!(name, "count" | "item" | "") => {
            let b = body(el)?;
            let list = pieces(b, *from, *to, *unit);
            if name == "count" {
                return v(Value::Long(list.len() as i32));
            }
            if name.is_empty() && a.is_empty() {
                return v(Value::str(&text_of(b, *from, *to)));
            }
            let i = a.need(0, "index")?.to_i32()?;
            let (x, y) = list.get((i.max(1) - 1) as usize).copied().ok_or_else(|| RtError::new(9))?;
            p(Part::Text(x, y))
        }
        Part::Text(from, to) | Part::Texts(from, to, _) => {
            if el.text.is_none() && matches!(name, "insertafter" | "insertbefore") {
                el.text = Some(TextBody::default());
            }
            let b = body(el)?;
            let n = text_len(b);
            let (from, to) = ((*from).min(n), (*to).min(n));
            match name {
                "text" | "caption" | "" => v(Value::str(&text_of(b, from, to))),
                "length" | "count" => v(Value::Long((to - from) as i32)),
                "start" => v(Value::Long(from as i32 + 1)),
                "characters" => sub(b, from, to, Unit::Char, a),
                "words" => sub(b, from, to, Unit::Word, a),
                "sentences" => sub(b, from, to, Unit::Sentence, a),
                "paragraphs" | "lines" => sub(b, from, to, Unit::Para, a),
                "runs" => sub(b, from, to, Unit::Run, a),
                "font" => p(Part::Font(from, to)),
                "paragraphformat" => p(Part::Para(from, to)),
                "actionsettings" => p(Part::Link(from, to)),
                "indentlevel" => v(Value::Long(b.paragraphs.get(paras_in(b, from, to).start).map_or(1, |p| p.level as i32 + 1))),
                "insertafter" | "insertbefore" => {
                    let t = a.text(0, "newtext")?.unwrap_or_default();
                    let len = t.replace("\r\n", "\r").chars().count();
                    let at = if name == "insertafter" { to } else { from };
                    if let Some(b) = &mut el.text {
                        set_text(b, at, at, &t);
                    }
                    p(Part::Text(at, at + len))
                }
                "delete" => {
                    if let Some(b) = &mut el.text {
                        set_text(b, from, to, "");
                    }
                    v(Value::Empty)
                }
                "changecase" => {
                    let new: Vec<char> = change_case(&text_of(b, from, to), a.need(0, "type")?.to_i32()? as i64).chars().collect();
                    // Letter by letter, so each keeps its look.
                    if new.len() == to - from {
                        if let Some(b) = &mut el.text {
                            for (i, c) in new.iter().enumerate() {
                                if *c != '\r' {
                                    set_text(b, from + i, from + i + 1, &c.to_string());
                                }
                            }
                        }
                    }
                    v(Value::Empty)
                }
                "trimtext" => {
                    let t: Vec<char> = text_of(b, from, to).chars().collect();
                    let x = t.iter().take_while(|c| c.is_whitespace()).count();
                    let y = t.iter().rev().take_while(|c| c.is_whitespace()).count();
                    p(Part::Text(from + x, (to - y).max(from + x)))
                }
                "find" | "replace" => {
                    let all: Vec<char> = text_of(b, 0, n).chars().collect();
                    let what = a.text(0, "findwhat")?.unwrap_or_default();
                    let k = usize::from(name == "replace");
                    let after = a.int(1 + k, "after")?.unwrap_or(0).max(0) as usize;
                    let found = find_text(&all, &what, from + after, a.flag(2 + k, "matchcase")?.unwrap_or(false), a.flag(3 + k, "wholewords")?.unwrap_or(false)).filter(|i| i + what.chars().count() <= to);
                    let Some(i) = found else { return v(Value::Object(None)) };
                    let end = i + what.chars().count();
                    if k == 0 {
                        return p(Part::Text(i, end));
                    }
                    let with = a.text(1, "replacewhat")?.unwrap_or_default();
                    if let Some(b) = &mut el.text {
                        set_text(b, i, end, &with);
                    }
                    p(Part::Text(i, i + with.chars().count()))
                }
                _ => Err(RtError::no_member("TextRange", name)),
            }
        }
        Part::Font(from, to) => {
            let b = body(el)?;
            let runs = runs_in(b, *from, (*to).min(text_len(b)));
            let flag = |f: fn(&TextRun) -> bool| v(Value::Long(same(runs.iter().map(|r| f(r))).map_or(-2, |b| -(b as i32))));
            match name {
                "name" | "nameascii" | "" => v(Value::str(&same(runs.iter().map(|r| r.font.clone())).unwrap_or_default())),
                "namefareast" => v(Value::str(&same(runs.iter().map(|r| if r.font_ea.is_empty() { r.font.clone() } else { r.font_ea.clone() })).unwrap_or_default())),
                "size" => v(Value::Single(same(runs.iter().map(|r| r.size)).unwrap_or(-2.0) as f32)),
                "bold" => flag(|r| r.bold),
                "italic" => flag(|r| r.italic),
                "underline" | "underlinestyle" => flag(|r| r.underline),
                "strikethrough" | "strike" => flag(|r| r.strike),
                "allcaps" => flag(|r| r.caps),
                "subscript" => flag(|r| r.baseline < 0.0),
                "superscript" => flag(|r| r.baseline > 0.0),
                "baselineoffset" => v(Value::Single(runs.first().map_or(0.0, |r| r.baseline) as f32)),
                "spacing" => v(Value::Single(runs.first().map_or(0.0, |r| r.spacing) as f32)),
                // A sheet's font has plain numbers, a slide's a colour object; both read as a number.
                "color" | "fill" => p(Part::FontColor(*from, *to)),
                "colorindex" => v(Value::int(runs.first().map_or(1, |r| palette_index(&r.color)))),
                _ => Err(RtError::no_member("Font", name)),
            }
        }
        Part::FontColor(from, to) => {
            let b = body(el)?;
            let runs = runs_in(b, *from, (*to).min(text_len(b)));
            let Some(r) = runs.first() else { return v(Value::Long(0)) };
            match name {
                "forecolor" => p(part.clone()),
                "visible" => Ok(tri(true)),
                _ => color_get(&r.color, r.color_scheme.as_deref(), name),
            }
        }
        Part::Para(from, to) => {
            let b = body(el)?;
            let ps = &b.paragraphs[paras_in(b, *from, *to)];
            let first = ps.first().cloned().unwrap_or_default();
            match name {
                "alignment" => v(Value::Long(match same(ps.iter().map(|p| p.align.clone())).as_deref() {
                    Some("center") => 2,
                    Some("right") => 3,
                    Some("justify") => 4,
                    Some("distribute") => 5,
                    Some(_) => 1,
                    None => -2,
                })),
                "bullet" => p(Part::Bullet(*from, *to)),
                "spacewithin" => v(Value::Single(first.line_spacing as f32)),
                "spacebefore" => v(Value::Single(first.space_before as f32)),
                "spaceafter" => v(Value::Single(first.space_after as f32)),
                "firstlineindent" => v(Value::Single(first.indent as f32)),
                "leftindent" => v(Value::Single(first.margin_left as f32)),
                "indentlevel" => v(Value::Long(first.level as i32 + 1)),
                "linerulewithin" | "linerulebefore" | "lineruleafter" => Ok(tri(name == "linerulewithin")),
                _ => Err(RtError::no_member("ParagraphFormat", name)),
            }
        }
        Part::Bullet(from, to) => {
            let b = body(el)?;
            let first = b.paragraphs.get(paras_in(b, *from, *to).start).and_then(|p| p.bullet.clone());
            match name {
                "visible" => Ok(tri(first.is_some())),
                "type" => v(Value::Long(first.map_or(0, |b| if b.kind == "number" { 2 } else { 1 }))),
                "character" => v(Value::Long(first.and_then(|b| b.char.chars().next()).map_or(0, |c| c as i32))),
                "startvalue" => v(Value::Long(first.map_or(1, |b| b.start_at as i32))),
                "relativesize" => v(Value::Single(first.map_or(1.0, |b| b.size) as f32)),
                _ => Err(RtError::no_member("BulletFormat", name)),
            }
        }
        Part::Link(from, to) => {
            let url = match &el.text {
                Some(b) if *from != usize::MAX => runs_in(b, *from, (*to).min(text_len(b))).first().and_then(|r| r.link.clone()),
                _ => el.link.clone(),
            };
            match name {
                "" | "item" | "hyperlink" => p(part.clone()),
                "address" => v(Value::str(url.as_deref().unwrap_or(""))),
                "subaddress" | "screentip" => v(Value::str("")),
                "delete" => {
                    set_link(el, *from, *to, None);
                    v(Value::Empty)
                }
                _ => Err(RtError::no_member("ActionSetting", name)),
            }
        }
    }
}

fn set_link(el: &mut El, from: usize, to: usize, url: Option<String>) {
    // (A link from `usize::MAX` on is the shape's own.)
    if from == usize::MAX {
        el.link = url;
        return;
    }
    match &mut el.text {
        Some(b) => format_text(b, from, to.min(text_len(b)), &mut |r| r.link = url.clone()),
        None => el.link = url,
    }
}

fn color_get(hex: &str, scheme: Option<&str>, name: &str) -> Run<Got> {
    Ok(Got::Value(match name {
        "rgb" | "" => Value::int(rgb_number(hex)),
        "objectthemecolor" => Value::int(scheme.map_or(0, scheme_number)),
        "schemecolor" => Value::int(palette_index(hex)),
        "type" => Value::Long(if scheme.is_some() { 2 } else { 1 }),
        "tintandshade" | "brightness" => Value::Single(0.0),
        _ => return Err(RtError::no_member("ColorFormat", name)),
    }))
}

/// The colour a colour member is given: (#rrggbb, scheme name).
fn color_put(name: &str, v: &Value, theme: &Theme) -> Run<Option<(String, Option<String>)>> {
    Ok(match name {
        "rgb" | "" => Some((hex_color(v.to_whole(i64::MIN, i64::MAX)?), None)),
        "objectthemecolor" => {
            let s = scheme_of(v.to_i32()? as i64).ok_or_else(|| RtError::new(380))?;
            Some((theme_hex(theme, s), Some(s.to_string())))
        }
        "schemecolor" => Some((palette_hex((v.to_i32()? as i64 - 1).rem_euclid(56) + 1)?, None)),
        "tintandshade" | "brightness" => None,
        _ => return Err(RtError::no_member("ColorFormat", name)),
    })
}

fn put_own(el: &mut El, part: &Part, name: &str, v: &Value, theme: &Theme) -> Run<bool> {
    let num = || v.to_f64();
    let on = |v: &Value| v.to_bool();
    match part {
        Part::Shape => match name {
            "left" => el.x = num()?,
            "top" => el.y = num()?,
            "width" => el.w = num()?.max(0.0),
            "height" => el.h = num()?.max(0.0),
            "rotation" => el.rot = num()?.rem_euclid(360.0),
            "name" => el.name = v.to_text()?.to_string(),
            "alternativetext" => el.alt = v.to_text()?.to_string(),
            "visible" => el.invisible = !on(v)?,
            "title" | "lockaspectratio" => {}
            "autoshapetype" => {
                el.shape = Some(shape_name(v.to_i32()? as i64)?.into());
                el.adj = None;
            }
            _ => return Ok(false),
        },
        Part::Adjust(i) => {
            let (k, _, one) = adjusts(el).get(i.max(&1) - 1).cloned().ok_or_else(|| RtError::new(9))?;
            el.adj.get_or_insert_default().insert(k, (num()? * one).round());
        }
        Part::Picture => match name {
            "cropleft" | "cropright" | "croptop" | "cropbottom" => crop(el, name, num()?),
            "brightness" => el.bright = (num()? * 2.0 - 1.0).clamp(-1.0, 1.0),
            "contrast" => el.contrast = (num()? * 2.0 - 1.0).clamp(-1.0, 1.0),
            "colortype" => {
                el.effects.get_or_insert_default().recolor = match v.to_i32()? {
                    2 => "gray",
                    3 => "bw:0.5",
                    _ => "",
                }
                .into()
            }
            "transparentbackground" | "transparencycolor" => {}
            _ => return Err(RtError::no_member("PictureFormat", name)),
        },
        Part::Glow => {
            let e = el.effects.get_or_insert_default();
            if name == "radius" && num()? <= 0.0 {
                e.glow = None;
                return Ok(true);
            }
            let g = e.glow.get_or_insert_default();
            match name {
                "radius" => g.radius = num()?,
                "transparency" => g.alpha = 1.0 - num()?.clamp(0.0, 1.0),
                _ => return Err(RtError::no_member("GlowFormat", name)),
            }
        }
        Part::GlowColor => {
            if let Some((hex, _)) = color_put(name, v, theme)? {
                el.effects.get_or_insert_default().glow.get_or_insert_default().color = hex;
            }
        }
        Part::Art => {
            let end = text_len(body(el)?);
            match name {
                "text" => return put_own(el, &Part::Text(0, end), "text", v, theme),
                "fontname" | "fontsize" | "fontbold" | "fontitalic" => return put_own(el, &Part::Font(0, end), &name[4..], v, theme),
                _ => {}
            }
        }
        Part::Soft => {
            el.effects.get_or_insert_default().soft = match name {
                "radius" => num()?.max(0.0),
                // The presets.
                "type" => [0.0, 1.0, 2.5, 5.0, 10.0, 25.0, 50.0][v.to_whole(0, 6)? as usize],
                _ => return Err(RtError::no_member("SoftEdgeFormat", name)),
            }
        }
        Part::Mirror => {
            let e = el.effects.get_or_insert_default();
            if name == "type" {
                let n = v.to_i32()?;
                e.reflection = (n > 0).then(|| slidecore::model::Reflection { size: [0.35, 0.55, 0.9][((n - 1) % 3).clamp(0, 2) as usize], gap: [0.0, 4.0, 8.0][((n - 1) / 3).clamp(0, 2) as usize], ..Default::default() });
                return Ok(true);
            }
            let m = e.reflection.get_or_insert_default();
            match name {
                "size" => m.size = num()?.clamp(0.0, 100.0) / 100.0,
                "transparency" => m.alpha = 1.0 - num()?.clamp(0.0, 1.0),
                "offset" => m.gap = num()?,
                "blur" => m.blur = num()?,
                _ => return Err(RtError::no_member("ReflectionFormat", name)),
            }
        }
        Part::Fill => match name {
            "visible" => {
                if !on(v)? {
                    el.fill = Some(Fill::None);
                } else if el.fill.as_ref().is_none_or(|f| f.is_none()) {
                    el.fill = Some(Fill::solid("#ffffff"));
                }
            }
            "transparency" => {
                let t = 1.0 - num()?.clamp(0.0, 1.0);
                match &mut el.fill {
                    Some(Fill::Solid { alpha, .. }) => *alpha = t,
                    Some(Fill::Gradient { stops, .. }) => stops.iter_mut().for_each(|s| s.alpha = t),
                    _ => {}
                }
            }
            "gradientangle" => {
                let a = num()?.rem_euclid(360.0);
                let Some(Fill::Gradient { angle, .. }) = &mut el.fill else { return Err(RtError::new(5)) };
                *angle = a;
            }
            "rotatewithobject" => {}
            _ => return Err(RtError::no_member("FillFormat", name)),
        },
        Part::Back => {
            let Some((hex, _)) = color_put(name, v, theme)? else { return Ok(true) };
            match &mut el.fill {
                Some(Fill::Gradient { stops, .. }) if !stops.is_empty() => {
                    let n = stops.len() - 1;
                    (stops[n].color, stops[n].scheme) = (hex, None);
                }
                Some(Fill::Pattern { back, .. }) => *back = hex,
                // A plain fill shows its first colour only: the second waits for a gradient or a pattern.
                _ => BACK.with(|b| *b.borrow_mut() = Some((el.id.clone(), hex))),
            }
        }
        Part::StopColor(i) => {
            let Some((hex, scheme)) = color_put(name, v, theme)? else { return Ok(true) };
            let Some(Fill::Gradient { stops, .. }) = &mut el.fill else { return Err(RtError::new(5)) };
            let s = stops.get_mut(i - 1).ok_or_else(|| RtError::new(9))?;
            (s.color, s.scheme) = (hex, scheme);
        }
        Part::Stops(i) => {
            let Some(Fill::Gradient { stops, .. }) = &mut el.fill else { return Err(RtError::new(5)) };
            let s = i.checked_sub(1).and_then(|i| stops.get_mut(i)).ok_or_else(|| RtError::new(9))?;
            match name {
                "position" => s.pos = num()?.clamp(0.0, 1.0),
                "transparency" => s.alpha = 1.0 - num()?.clamp(0.0, 1.0),
                _ => return Err(RtError::no_member("GradientStop", name)),
            }
        }
        Part::Line => {
            let line = || Line { width: 0.75, ..Default::default() };
            match name {
                "visible" => {
                    if !on(v)? {
                        el.line = None;
                    } else if el.line.is_none() {
                        el.line = Some(line());
                    }
                }
                "weight" => el.line.get_or_insert_with(line).width = num()?,
                "dashstyle" => {
                    let n = v.to_i32()? as i64;
                    el.line.get_or_insert_with(line).dash = DASHES.iter().find(|d| d.0 == n).ok_or_else(|| RtError::new(380))?.1.into();
                }
                "style" => {}
                "transparency" => el.line.get_or_insert_with(line).alpha = 1.0 - num()?.clamp(0.0, 1.0),
                "endarrowheadstyle" | "beginarrowheadstyle" => {
                    let k = match v.to_i32()? {
                        2 => "triangle",
                        3 => "arrow",
                        4 => "stealth",
                        5 => "diamond",
                        6 => "oval",
                        _ => "none",
                    };
                    let a = el.arrow.get_or_insert_with(Arrow::default);
                    if name.starts_with("end") {
                        a.head = k.into();
                    } else {
                        a.tail = k.into();
                    }
                }
                "forecolor" => return put(el, &Part::Color(true), "", v, theme),
                _ => return Err(RtError::no_member("LineFormat", name)),
            }
        }
        Part::Color(line) => {
            let Some((hex, scheme)) = color_put(name, v, theme)? else { return Ok(true) };
            if *line {
                let l = el.line.get_or_insert_with(|| Line { width: 0.75, ..Default::default() });
                l.color = hex;
                l.scheme = scheme;
            } else {
                let alpha = if let Some(Fill::Solid { alpha, .. }) = &el.fill { *alpha } else { 1.0 };
                match &mut el.fill {
                    Some(Fill::Gradient { stops, .. }) if !stops.is_empty() => (stops[0].color, stops[0].scheme) = (hex, scheme),
                    Some(Fill::Pattern { color, .. }) => *color = hex,
                    _ => el.fill = Some(Fill::Solid { color: hex, alpha, scheme }),
                }
            }
        }
        Part::Shadow => {
            if name == "visible" {
                el.shadow = if on(v)? { Some(el.shadow.clone().unwrap_or_default()) } else { None };
                return Ok(true);
            }
            let s = el.shadow.get_or_insert_with(Shadow::default);
            match name {
                "blur" => s.blur = num()?,
                "offsetx" => s.dx = num()?,
                "offsety" => s.dy = num()?,
                "transparency" => s.alpha = 1.0 - num()?.clamp(0.0, 1.0),
                _ => return Err(RtError::no_member("ShadowFormat", name)),
            }
        }
        Part::Frame => {
            let t = el.text.get_or_insert_with(TextBody::default);
            match name {
                "marginleft" => t.insets[0] = num()?,
                "margintop" => t.insets[1] = num()?,
                "marginright" => t.insets[2] = num()?,
                "marginbottom" => t.insets[3] = num()?,
                "wordwrap" => t.wrap = on(v)?,
                "autosize" => {
                    t.autofit = match v.to_i32()? {
                        1 | -1 => "shape",
                        2 => "shrink",
                        _ => "none",
                    }
                    .into()
                }
                "verticalanchor" => {
                    t.v_align = match v.to_i32()? {
                        3 => "middle",
                        4 | 5 => "bottom",
                        _ => "top",
                    }
                    .into()
                }
                "verticalalignment" => {
                    t.v_align = match v.to_i32()? {
                        -4108 => "middle",
                        -4107 => "bottom",
                        _ => "top",
                    }
                    .into()
                }
                "horizontalalignment" => {
                    let a = match v.to_i32()? {
                        -4108 => "center",
                        -4152 => "right",
                        -4130 => "justify",
                        _ => "left",
                    };
                    t.paragraphs.iter_mut().for_each(|p| p.align = a.into());
                }
                "orientation" => t.vertical = v.to_i32()? != 1,
                _ => return Err(RtError::no_member("TextFrame", name)),
            }
        }
        Part::Text(from, to) | Part::Texts(from, to, _) => {
            let b = el.text.get_or_insert_with(TextBody::default);
            match name {
                "text" | "caption" | "" => {
                    // Replacing paragraph 2 keeps its end mark.
                    let mut end = (*to).min(text_len(b));
                    let t = v.to_text()?;
                    if end > *from && text_of(b, end - 1, end) == "\r" && !t.ends_with(['\r', '\n']) {
                        end -= 1;
                    }
                    set_text(b, *from, end, &t);
                }
                "indentlevel" => {
                    let n = v.to_whole(1, 9)? as u32 - 1;
                    for i in paras_in(b, *from, (*to).min(text_len(b))) {
                        let p = &mut b.paragraphs[i];
                        p.margin_left = (p.margin_left + 36.0 * (n as f64 - p.level as f64)).max(0.0);
                        p.level = n;
                    }
                }
                _ => return Err(RtError::no_member("TextRange", name)),
            }
        }
        Part::Font(from, to) => {
            if matches!(name, "color" | "fill") {
                return put(el, &Part::FontColor(*from, *to), "", v, theme);
            }
            let b = el.text.get_or_insert_with(TextBody::default);
            if b.paragraphs.is_empty() {
                b.paragraphs.push(Para { runs: vec![TextRun::default()], ..Default::default() });
            }
            let z = (*to).min(text_len(b));
            let x = if matches!(name, "name" | "nameascii" | "namefareast" | "size" | "spacing" | "baselineoffset" | "colorindex") { false } else { v.to_f64()? != 0.0 && v.to_f64()? != -4142.0 };
            let words = if name.starts_with("name") { v.to_text()?.to_string() } else { String::new() };
            let n = if matches!(name, "size" | "spacing" | "baselineoffset" | "colorindex") { num()? } else { 0.0 };
            let set: Box<dyn Fn(&mut TextRun)> = match name {
                "name" | "nameascii" => Box::new(move |r| {
                    r.font = words.clone();
                    r.font_ea.clear();
                }),
                "namefareast" => Box::new(move |r| r.font_ea = words.clone()),
                "size" => Box::new(move |r| r.size = n),
                "bold" => Box::new(move |r| r.bold = x),
                "italic" => Box::new(move |r| r.italic = x),
                "underline" | "underlinestyle" => Box::new(move |r| r.underline = x),
                "strikethrough" | "strike" => Box::new(move |r| r.strike = x),
                "allcaps" => Box::new(move |r| r.caps = x),
                "subscript" => Box::new(move |r| r.baseline = if x { -0.25 } else { 0.0 }),
                "superscript" => Box::new(move |r| r.baseline = if x { 0.3 } else { 0.0 }),
                "baselineoffset" => Box::new(move |r| r.baseline = n),
                "spacing" => Box::new(move |r| r.spacing = n),
                "colorindex" => {
                    let c = palette_hex(n as i64)?;
                    Box::new(move |r| {
                        r.color = c.clone();
                        r.color_scheme = None;
                    })
                }
                _ => return Err(RtError::no_member("Font", name)),
            };
            format_text(b, *from, z, &mut |r| set(r));
        }
        Part::FontColor(from, to) => {
            let name = if name == "forecolor" { "" } else { name };
            if matches!(name, "visible" | "transparency") {
                return Ok(true);
            }
            let Some((hex, scheme)) = color_put(name, v, theme)? else { return Ok(true) };
            if let Some(b) = &mut el.text {
                let z = (*to).min(text_len(b));
                format_text(b, *from, z, &mut |r| {
                    r.color = hex.clone();
                    r.color_scheme = scheme.clone();
                });
            }
        }
        Part::Para(from, to) => {
            let Some(b) = &mut el.text else { return Ok(true) };
            let list = paras_in(b, *from, (*to).min(text_len(b)));
            for p in &mut b.paragraphs[list] {
                match name {
                    "alignment" => {
                        p.align = match v.to_i32()? {
                            2 => "center",
                            3 => "right",
                            4 => "justify",
                            5 => "distribute",
                            _ => "left",
                        }
                        .into()
                    }
                    "spacewithin" => p.line_spacing = num()?,
                    "spacebefore" => p.space_before = num()?,
                    "spaceafter" => p.space_after = num()?,
                    "firstlineindent" => p.indent = num()?,
                    "leftindent" => p.margin_left = num()?,
                    "indentlevel" => p.level = v.to_whole(1, 9)? as u32 - 1,
                    "linerulewithin" | "linerulebefore" | "lineruleafter" => {}
                    _ => return Err(RtError::no_member("ParagraphFormat", name)),
                }
            }
        }
        Part::Bullet(from, to) => {
            let Some(b) = &mut el.text else { return Ok(true) };
            let list = paras_in(b, *from, (*to).min(text_len(b)));
            for p in &mut b.paragraphs[list] {
                let had = p.bullet.is_some();
                match name {
                    "visible" => p.bullet = if on(v)? { Some(p.bullet.take().unwrap_or_default()) } else { None },
                    "type" => {
                        p.bullet = match v.to_i32()? {
                            0 => None,
                            2 => Some(Bullet::number("arabicPeriod")),
                            _ => Some(Bullet::default()),
                        }
                    }
                    "character" => p.bullet = Some(Bullet::char(&char::from_u32(v.to_i32()? as u32).ok_or_else(|| RtError::new(380))?.to_string())),
                    "startvalue" => p.bullet.get_or_insert_with(|| Bullet::number("arabicPeriod")).start_at = v.to_whole(1, 32767)? as u32,
                    "relativesize" => p.bullet.get_or_insert_with(Bullet::default).size = num()?,
                    "style" => {
                        let s = match v.to_i32()? {
                            0 => "alphaLcPeriod",
                            1 => "alphaUcPeriod",
                            2 => "arabicParenR",
                            6 => "romanLcPeriod",
                            7 => "romanUcPeriod",
                            18 => "circleNumDbPlain",
                            _ => "arabicPeriod",
                        };
                        p.bullet = Some(Bullet::number(s));
                    }
                    _ => return Err(RtError::no_member("BulletFormat", name)),
                }
                // A new bullet hangs before its text.
                if !had && p.bullet.is_some() && p.indent == 0.0 {
                    p.indent = -18.0;
                    p.margin_left += 18.0;
                }
            }
        }
        Part::Link(from, to) => match name {
            "address" => {
                let t = v.to_text()?.to_string();
                set_link(el, *from, *to, (!t.is_empty()).then_some(t));
            }
            "action" | "subaddress" | "screentip" => {}
            _ => return Err(RtError::no_member("ActionSetting", name)),
        },
    }
    Ok(true)
}
