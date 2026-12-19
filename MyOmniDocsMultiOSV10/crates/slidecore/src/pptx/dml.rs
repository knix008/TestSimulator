//! DrawingML output: colours, fills, lines, effects and text bodies.

use crate::model::*;
use crate::util::{self, esc, ooxml_color, pt_to_emu};
use std::collections::HashMap;
use std::fmt::Write;

/// A part's relationships while it is written.
#[derive(Default)]
pub struct Rels {
    pub items: Vec<(String, String, String, bool)>, // id, type, target, external
    by_key: HashMap<String, String>,
    /// Ids are "rId" + this + a number (parts written into another program part's relationships).
    pub prefix: &'static str,
}

impl Rels {
    /// Relationships whose ids have a name of their own.
    pub fn named(prefix: &'static str) -> Rels {
        Rels { prefix, ..Default::default() }
    }

    pub fn add(&mut self, kind: &str, target: &str, external: bool) -> String {
        let key = format!("{kind}|{target}|{external}");
        if let Some(id) = self.by_key.get(&key) {
            return id.clone();
        }
        let id = format!("rId{}{}", self.prefix, self.items.len() + 1);
        self.items.push((id.clone(), kind.to_string(), target.to_string(), external));
        self.by_key.insert(key, id.clone());
        id
    }

    pub fn xml(&self) -> String {
        let mut s = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="{}">"#, super::PKG_REL);
        for (id, kind, target, external) in &self.items {
            let mode = if *external { r#" TargetMode="External""# } else { "" };
            // A kind is a name in the standard set, or a whole relationship type URI.
            let t = if kind.contains("://") { kind.clone() } else { format!("{}/{kind}", super::REL) };
            let _ = write!(s, r#"<Relationship Id="{id}" Type="{t}" Target="{}"{mode}/>"#, esc(target));
        }
        s.push_str("</Relationships>");
        s
    }
}

/// Pictures shared by the package (ppt/media).
#[derive(Default)]
pub struct Media {
    pub files: Vec<(String, Vec<u8>)>,
    by_src: HashMap<String, String>,
    /// Between "image" and the number in the names.
    pub prefix: String,
}

impl Media {
    pub fn named(prefix: &str) -> Media {
        Media { prefix: prefix.to_string(), ..Default::default() }
    }

    /// The part name (ppt/media/imageN.ext) of a data URL; None when it is not one.
    pub fn add(&mut self, src: &str) -> Option<String> {
        if let Some(name) = self.by_src.get(src) {
            return Some(name.clone());
        }
        let (mime, bytes) = util::picture_file(src)?;
        let mime = if mime == "application/octet-stream" { util::image_mime(&bytes, "").to_string() } else { mime };
        let name = format!("ppt/media/image{}{}.{}", self.prefix, self.files.len() + 1, util::extension_of_mime(&mime));
        self.files.push((name.clone(), bytes));
        self.by_src.insert(src.to_string(), name.clone());
        Some(name)
    }
}

/// A colour element: a scheme reference when one is kept, else the RGB value.
pub fn color(color: &str, scheme: Option<&str>, alpha: f64) -> String {
    let alpha_xml = if alpha < 0.999 { format!(r#"<a:alpha val="{}"/>"#, (alpha.clamp(0.0, 1.0) * 100_000.0).round() as i64) } else { String::new() };
    if let Some(s) = scheme {
        let (slot, mods) = util::parse_scheme(s);
        if crate::model::ThemeColors::default().slot(&slot).is_some() || matches!(slot.as_str(), "phClr") {
            let mut m = String::new();
            for (n, v) in &mods {
                let _ = write!(m, r#"<a:{n} val="{}"/>"#, *v as i64);
            }
            return format!(r#"<a:schemeClr val="{slot}">{m}{alpha_xml}</a:schemeClr>"#);
        }
    }
    if alpha_xml.is_empty() {
        format!(r#"<a:srgbClr val="{}"/>"#, ooxml_color(color))
    } else {
        format!(r#"<a:srgbClr val="{}">{alpha_xml}</a:srgbClr>"#, ooxml_color(color))
    }
}

pub fn solid(c: &str, scheme: Option<&str>, alpha: f64) -> String {
    format!("<a:solidFill>{}</a:solidFill>", color(c, scheme, alpha))
}

pub fn gradient(stops: &[Stop], angle: f64, radial: bool) -> String {
    let mut s = String::from(r#"<a:gradFill rotWithShape="1"><a:gsLst>"#);
    let mut stops = stops.to_vec();
    if stops.is_empty() {
        stops = vec![Stop::new(0.0, "#ffffff"), Stop::new(1.0, "#000000")];
    }
    for st in &stops {
        let _ = write!(s, r#"<a:gs pos="{}">{}</a:gs>"#, (st.pos.clamp(0.0, 1.0) * 100_000.0).round() as i64, color(&st.color, st.scheme.as_deref(), st.alpha));
    }
    s.push_str("</a:gsLst>");
    if radial {
        s.push_str(r#"<a:path path="circle"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path>"#);
    } else {
        let _ = write!(s, r#"<a:lin ang="{}" scaled="0"/>"#, (angle.rem_euclid(360.0) * 60000.0).round() as i64);
    }
    s.push_str("</a:gradFill>");
    s
}

/// A fill element (`blip`: the relationship id for an image fill).
pub fn fill(f: &Fill, blip: Option<&str>) -> String {
    match f {
        Fill::None | Fill::Unknown => "<a:noFill/>".into(),
        Fill::Solid { color: c, alpha, scheme } => solid(c, scheme.as_deref(), *alpha),
        Fill::Gradient { stops, angle, radial } => gradient(stops, *angle, *radial),
        Fill::Image { fit, .. } => match blip {
            Some(id) => {
                let mode = if fit.as_deref() == Some("tile") { r#"<a:tile tx="0" ty="0" sx="100000" sy="100000" flip="none" algn="tl"/>"# } else { "<a:stretch><a:fillRect/></a:stretch>" };
                format!(r#"<a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="{id}"/><a:srcRect/>{mode}</a:blipFill>"#)
            }
            None => "<a:noFill/>".into(),
        },
        Fill::Pattern { pattern, color: c, back } => format!(r#"<a:pattFill prst="{}"><a:fgClr>{}</a:fgClr><a:bgClr>{}</a:bgClr></a:pattFill>"#, esc(if pattern.is_empty() { "pct50" } else { pattern }), color(c, None, 1.0), color(if back.is_empty() { "#ffffff" } else { back }, None, 1.0)),
    }
}

/// Image fills need a relationship; this registers it.
pub fn fill_with_rels(f: &Fill, rels: &mut Rels, media: &mut Media) -> String {
    if let Fill::Image { src, .. } = f {
        if let Some(part) = media.add(src) {
            let id = rels.add("image", &format!("../media/{}", part.rsplit('/').next().unwrap_or("")), false);
            return fill(f, Some(&id));
        }
    }
    fill(f, None)
}

pub fn dash(d: &str) -> &'static str {
    match d {
        "dash" => "dash",
        "dot" => "sysDot",
        "dashDot" => "dashDot",
        "longDash" => "lgDash",
        "longDashDot" => "lgDashDot",
        _ => "solid",
    }
}

fn end_type(kind: &str) -> &'static str {
    match kind {
        "arrow" | "open" => "arrow",
        "triangle" => "triangle",
        "stealth" => "stealth",
        "oval" | "circle" => "oval",
        "diamond" => "diamond",
        _ => "none",
    }
}

/// `<a:ln>`; `arrow`: heads for lines (our head = the end point = OOXML tailEnd).
pub fn line(l: Option<&Line>, arrow: Option<&Arrow>) -> String {
    let Some(l) = l else { return "<a:ln><a:noFill/></a:ln>".into() };
    let mut s = format!(r#"<a:ln w="{}">"#, pt_to_emu(l.width.max(0.0)));
    s.push_str(&solid(&l.color, l.scheme.as_deref(), l.alpha));
    let _ = write!(s, r#"<a:prstDash val="{}"/>"#, dash(&l.dash));
    s.push_str("<a:round/>");
    if let Some(a) = arrow {
        let _ = write!(s, r#"<a:headEnd type="{}"/><a:tailEnd type="{}"/>"#, end_type(&a.tail), end_type(&a.head));
    }
    s.push_str("</a:ln>");
    s
}

pub fn shadow(sh: &Shadow) -> String {
    let dist = (sh.dx * sh.dx + sh.dy * sh.dy).sqrt();
    let dir = sh.dy.atan2(sh.dx).to_degrees().rem_euclid(360.0);
    format!(
        r#"<a:effectLst><a:outerShdw blurRad="{}" dist="{}" dir="{}" algn="tl" rotWithShape="0">{}</a:outerShdw></a:effectLst>"#,
        pt_to_emu(sh.blur.max(0.0)),
        pt_to_emu(dist),
        (dir * 60000.0).round() as i64,
        color(&sh.color, None, sh.alpha)
    )
}

// ───────────────────────── text

fn lang_of(text: &str) -> &'static str {
    if util::has_hangul(text) {
        "ko-KR"
    } else {
        "en-US"
    }
}

/// The parts of a run's effect: (kind, colour, numbers); see `Run::effect`.
pub fn effect_parts(effect: &str) -> Vec<(String, String, Vec<f64>)> {
    effect
        .split(';')
        .filter_map(|p| {
            let mut it = p.split(':');
            let (kind, c) = (it.next()?, util::norm_color(it.next()?));
            let v: Vec<f64> = it.filter_map(|n| n.parse().ok()).collect();
            (matches!(kind, "outline" | "shadow" | "glow") && !c.is_empty()).then(|| (kind.to_string(), c, v))
        })
        .collect()
}

/// The effect list of letters: glow, then shadow (the order of the schema).
fn text_effects(fx: &[(String, String, Vec<f64>)]) -> String {
    let mut s = String::new();
    let get = |k: &str| fx.iter().find(|f| f.0 == k);
    if let Some((_, c, v)) = get("glow") {
        let _ = write!(s, r#"<a:glow rad="{}">{}</a:glow>"#, pt_to_emu(v.first().copied().unwrap_or(4.0)), color(c, None, 0.6));
    }
    if let Some((_, c, v)) = get("shadow") {
        let n = |i: usize, d: f64| v.get(i).copied().unwrap_or(d);
        let full = shadow(&Shadow { color: c.clone(), dx: n(0, 1.0), dy: n(1, 1.0), blur: n(2, 2.0), alpha: 1.0 });
        s.push_str(full.trim_start_matches("<a:effectLst>").trim_end_matches("</a:effectLst>"));
    }
    if s.is_empty() {
        s
    } else {
        format!("<a:effectLst>{s}</a:effectLst>")
    }
}

pub struct TextCtx<'a> {
    pub rels: &'a mut Rels,
    pub field_n: &'a mut u32,
    /// Pictures (picture bullets) and slide ids in order (links to slides), where there are any.
    pub media: Option<&'a mut Media>,
    pub slides: &'a [String],
}

const UNDERLINES: [(&str, &str); 7] = [("double", "dbl"), ("heavy", "heavy"), ("dotted", "dotted"), ("dash", "dash"), ("dotDash", "dotDash"), ("wavy", "wavy"), ("words", "words")];

pub fn underline_from(u: &str) -> &'static str {
    match u {
        "none" | "sng" => "",
        "dottedHeavy" => "dotted",
        "dashHeavy" | "dashLong" | "dashLongHeavy" => "dash",
        "dotDashHeavy" | "dotDotDash" | "dotDotDashHeavy" => "dotDash",
        "wavyHeavy" | "wavyDbl" => "wavy",
        v => UNDERLINES.iter().find(|k| k.1 == v).map_or("", |k| k.0),
    }
}

/// The show action of a link inside the presentation ("#next", "#slide=ID", …); `tag`: hlinkClick or hlinkHover.
pub fn jump_xml(tag: &str, link: &str, more: &str, rels: &mut Rels, slides: &[String]) -> Option<String> {
    let jump = |j: &str| Some(format!(r#"<a:{tag} r:id="" action="ppaction://hlinkshowjump?jump={j}"{more}"#));
    match link {
        "#next" => jump("nextslide"),
        "#prev" => jump("previousslide"),
        "#first" => jump("firstslide"),
        "#last" => jump("lastslide"),
        "#back" => jump("lastslideviewed"),
        "#end" => jump("endshow"),
        _ if link.starts_with("#macro=") => Some(format!(r#"<a:{tag} r:id="" action="ppaction://macro?name={}"{more}"#, esc(&link[7..]))),
        _ if link.starts_with("#show=") => Some(format!(r#"<a:{tag} r:id="" action="ppaction://customshow?id={}&amp;return=true"{more}"#, esc(&link[6..]))),
        _ => {
            let id = link.strip_prefix("#slide=")?;
            let n = slides.iter().position(|s| s == id)? + 1;
            let rid = rels.add("slide", &format!("../slides/slide{n}.xml"), false);
            Some(format!(r#"<a:{tag} r:id="{rid}" action="ppaction://hlinksldjump"{more}"#))
        }
    }
}

pub(super) fn run_props(tag: &str, r: &Run, ctx: &mut TextCtx) -> String {
    let mut a = format!(r#"<a:{tag} lang="{}" altLang="en-US" sz="{}""#, lang_of(&r.text), (r.size.max(1.0) * 100.0).round() as i64);
    if r.bold {
        a.push_str(r#" b="1""#);
    } else {
        a.push_str(r#" b="0""#);
    }
    if r.italic {
        a.push_str(r#" i="1""#);
    }
    if r.underline {
        let _ = write!(a, r#" u="{}""#, UNDERLINES.iter().find(|u| u.0 == r.underline_kind).map_or("sng", |u| u.1));
    }
    if r.double_strike {
        a.push_str(r#" strike="dblStrike""#);
    } else if r.strike {
        a.push_str(r#" strike="sngStrike""#);
    }
    if r.baseline != 0.0 {
        let _ = write!(a, r#" baseline="{}""#, (r.baseline * 1000.0).round() as i64);
    }
    if r.caps {
        a.push_str(r#" cap="all""#);
    } else if r.small_caps {
        a.push_str(r#" cap="small""#);
    }
    if r.spacing != 0.0 {
        let _ = write!(a, r#" spc="{}""#, (r.spacing * 100.0).round() as i64);
    }
    a.push_str(r#" dirty="0">"#);
    let fx = effect_parts(&r.effect);
    if let Some((c, v)) = fx.iter().find(|f| f.0 == "outline").map(|f| (&f.1, &f.2)) {
        let _ = write!(a, r#"<a:ln w="{}">{}</a:ln>"#, pt_to_emu(v.first().copied().unwrap_or(0.75)), solid(c, None, 1.0));
    }
    if !r.color.is_empty() {
        a.push_str(&solid(&r.color, r.color_scheme.as_deref(), 1.0));
    }
    a.push_str(&text_effects(&fx));
    if let Some(h) = &r.highlight {
        if !util::norm_color(h).is_empty() {
            let _ = write!(a, r#"<a:highlight><a:srgbClr val="{}"/></a:highlight>"#, ooxml_color(h));
        }
    }
    if !util::norm_color(&r.underline_color).is_empty() {
        let _ = write!(a, "<a:uFill>{}</a:uFill>", solid(&r.underline_color, None, 1.0));
    }
    if !r.font.is_empty() {
        let _ = write!(a, r#"<a:latin typeface="{}"/>"#, esc(&r.font));
    }
    let ea = if r.font_ea.is_empty() { &r.font } else { &r.font_ea };
    if !ea.is_empty() {
        let _ = write!(a, r#"<a:ea typeface="{}"/><a:cs typeface="{}"/>"#, esc(ea), esc(ea));
    }
    if let Some(link) = &r.link {
        if link.starts_with('#') {
            if let Some(x) = jump_xml("hlinkClick", link, "/>", ctx.rels, ctx.slides) {
                a.push_str(&x);
            }
        } else if !link.is_empty() {
            let id = ctx.rels.add("hyperlink", link, true);
            let _ = write!(a, r#"<a:hlinkClick r:id="{id}"/>"#);
        }
    }
    let _ = write!(a, "</a:{tag}>");
    a
}

pub fn bullet_xml(b: &Option<Bullet>) -> String {
    match b {
        None => "<a:buNone/>".into(),
        Some(b) if b.kind == "none" => "<a:buNone/>".into(),
        Some(b) => {
            let mut s = String::new();
            if let Some(c) = &b.color {
                if !util::norm_color(c).is_empty() {
                    let _ = write!(s, "<a:buClr>{}</a:buClr>", color(c, None, 1.0));
                }
            }
            if (b.size - 1.0).abs() > 1e-6 && b.size > 0.0 {
                let _ = write!(s, r#"<a:buSzPct val="{}"/>"#, (b.size * 100_000.0).round() as i64);
            }
            if b.kind == "number" {
                let scheme = if b.scheme.is_empty() { "arabicPeriod" } else { &b.scheme };
                let start = if b.start_at > 1 { format!(r#" startAt="{}""#, b.start_at) } else { String::new() };
                let _ = write!(s, r#"<a:buFont typeface="+mj-lt"/><a:buAutoNum type="{}"{start}/>"#, esc(scheme));
            } else {
                let font = b.font.clone().unwrap_or_else(|| "Arial".into());
                let ch = if b.char.is_empty() { "•" } else { &b.char };
                let _ = write!(s, r#"<a:buFont typeface="{}"/><a:buChar char="{}"/>"#, esc(&font), esc(ch));
            }
            s
        }
    }
}

fn align(a: &str) -> &'static str {
    match a {
        "center" => "ctr",
        "right" => "r",
        "justify" => "just",
        "distributed" => "dist",
        _ => "l",
    }
}

pub fn paragraph(p: &Para, ctx: &mut TextCtx) -> String {
    let mut s = String::from("<a:p>");
    let _ = write!(s, r#"<a:pPr marL="{}" indent="{}""#, pt_to_emu(p.margin_left.max(0.0)), pt_to_emu(p.indent));
    if p.level > 0 {
        let _ = write!(s, r#" lvl="{}""#, p.level.min(8));
    }
    let _ = write!(s, r#" algn="{}">"#, align(&p.align));
    if p.line_exact > 0.0 {
        let _ = write!(s, r#"<a:lnSpc><a:spcPts val="{}"/></a:lnSpc>"#, (p.line_exact * 100.0).round() as i64);
    } else if p.line_spacing > 0.0 {
        let _ = write!(s, r#"<a:lnSpc><a:spcPct val="{}"/></a:lnSpc>"#, (p.line_spacing * 100_000.0).round() as i64);
    }
    let _ = write!(s, r#"<a:spcBef><a:spcPts val="{}"/></a:spcBef>"#, (p.space_before.max(0.0) * 100.0).round() as i64);
    let _ = write!(s, r#"<a:spcAft><a:spcPts val="{}"/></a:spcAft>"#, (p.space_after.max(0.0) * 100.0).round() as i64);
    s.push_str(&bullets_and_tabs(p, ctx));
    s.push_str("</a:pPr>");
    for r in &p.runs {
        s.push_str(&run_xml(r, ctx));
    }
    // The paragraph's mark keeps the size of an empty paragraph.
    let end = p.runs.last().cloned().unwrap_or_default();
    s.push_str(&run_props("endParaRPr", &Run { link: None, ..end }, ctx));
    s.push_str("</a:p>");
    s
}

/// A paragraph's bullet (a picture one too) and its tab stops.
pub(super) fn bullets_and_tabs(p: &Para, ctx: &mut TextCtx) -> String {
    let mut s = String::new();
    let picture = p.bullet.as_ref().filter(|b| b.kind == "picture").and_then(|b| ctx.media.as_mut().and_then(|m| m.add(&b.src)).map(|part| (b, part)));
    match picture {
        Some((b, part)) => {
            let rid = ctx.rels.add("image", &format!("../media/{}", part.rsplit('/').next().unwrap_or("")), false);
            if (b.size - 1.0).abs() > 1e-6 && b.size > 0.0 {
                let _ = write!(s, r#"<a:buSzPct val="{}"/>"#, (b.size * 100_000.0).round() as i64);
            }
            let _ = write!(s, r#"<a:buBlip><a:blip r:embed="{rid}"/></a:buBlip>"#);
        }
        None => s.push_str(&bullet_xml(&p.bullet)),
    }
    if !p.tabs.is_empty() {
        s.push_str("<a:tabLst>");
        for t in &p.tabs {
            let al = match t.align.as_str() {
                "center" => "ctr",
                "right" => "r",
                "decimal" => "dec",
                _ => "l",
            };
            let _ = write!(s, r#"<a:tab pos="{}" algn="{al}"/>"#, pt_to_emu(t.pos));
        }
        s.push_str("</a:tabLst>");
    }
    s
}

/// A run: a field, or its text with line breaks.
pub(super) fn run_xml(r: &Run, ctx: &mut TextCtx) -> String {
    let mut s = String::new();
    if let Some(field) = &r.field {
        *ctx.field_n += 1;
        let kind = match field.as_str() {
            "slidenum" | "slideNumber" => "slidenum",
            "datetime" | "date" => "datetime1",
            other => other,
        };
        let _ = write!(
            s,
            r#"<a:fld id="{{B6F15528-21DE-4FAA-801E-634DDDAF{:04X}}}" type="{}">{}<a:t>{}</a:t></a:fld>"#,
            *ctx.field_n % 0xFFFF,
            esc(kind),
            run_props("rPr", r, ctx),
            esc(&r.text)
        );
        return s;
    }
    for (i, piece) in r.text.split('\n').enumerate() {
        if i > 0 {
            let _ = write!(s, "<a:br>{}</a:br>", run_props("rPr", r, ctx));
        }
        if piece.is_empty() {
            continue;
        }
        let _ = write!(s, "<a:r>{}<a:t>{}</a:t></a:r>", run_props("rPr", r, ctx), esc(piece));
    }
    s
}

pub fn body_pr(t: &TextBody) -> String {
    let anchor = match t.v_align.as_str() {
        "middle" | "center" => "ctr",
        "bottom" => "b",
        _ => "t",
    };
    let mut s = format!(
        r#"<a:bodyPr rot="0" spcFirstLastPara="0" vertOverflow="overflow" horzOverflow="overflow" wrap="{}" lIns="{}" tIns="{}" rIns="{}" bIns="{}" anchor="{anchor}" anchorCtr="0""#,
        if t.wrap { "square" } else { "none" },
        pt_to_emu(t.insets[0]),
        pt_to_emu(t.insets[1]),
        pt_to_emu(t.insets[2]),
        pt_to_emu(t.insets[3]),
    );
    if t.vertical {
        let _ = write!(
            s,
            r#" vert="{}""#,
            match t.turn.as_str() {
                "90" => "vert",
                "270" => "vert270",
                "stacked" => "wordArtVert",
                _ => "eaVert",
            }
        );
    }
    if t.columns > 1 {
        let _ = write!(s, r#" numCol="{}""#, t.columns);
        if t.column_gap > 0.0 {
            let _ = write!(s, r#" spcCol="{}""#, pt_to_emu(t.column_gap));
        }
    }
    s.push_str(" rtlCol=\"0\">");
    match t.autofit.as_str() {
        "shrink" => {
            if t.font_scale < 0.999 && t.font_scale > 0.0 {
                let _ = write!(s, r#"<a:normAutofit fontScale="{}"/>"#, (t.font_scale * 100_000.0).round() as i64);
            } else {
                s.push_str("<a:normAutofit/>");
            }
        }
        "resize" => s.push_str("<a:spAutoFit/>"),
        _ => s.push_str("<a:noAutofit/>"),
    }
    s.push_str("</a:bodyPr>");
    s
}

/// `<p:txBody>` / `<a:txBody>` (tag) with its paragraphs.
pub fn text_body(tag: &str, t: &TextBody, ctx: &mut TextCtx) -> String {
    let mut s = format!("<{tag}>{}<a:lstStyle/>", body_pr(t));
    if t.paragraphs.is_empty() {
        s.push_str("<a:p><a:endParaRPr lang=\"en-US\" dirty=\"0\"/></a:p>");
    }
    for p in &t.paragraphs {
        s.push_str(&paragraph(p, ctx));
    }
    let _ = write!(s, "</{tag}>");
    s
}

/// Preset geometry with adjust values, or a custom outline.
pub fn geometry(el: &El, default: &str) -> String {
    if let Some(c) = &el.custom {
        if let Some(g) = custom_geometry(c) {
            return g;
        }
    }
    let prst = el.shape.as_deref().filter(|s| crate::geom::exists(s)).unwrap_or(default);
    let mut s = format!(r#"<a:prstGeom prst="{prst}"><a:avLst>"#);
    if let Some(adj) = &el.adj {
        let known: Vec<String> = crate::geom::adjust_defaults(prst).into_iter().map(|(n, _)| n).collect();
        for (k, v) in adj {
            if known.iter().any(|n| n == k) {
                let _ = write!(s, r#"<a:gd name="{}" fmla="val {}"/>"#, esc(k), v.round() as i64);
            }
        }
    }
    s.push_str("</a:avLst></a:prstGeom>");
    s
}

fn custom_geometry(c: &CustomGeom) -> Option<String> {
    let cmds = crate::geom::parse_svg_path(&c.path);
    if cmds.is_empty() || c.w <= 0.0 || c.h <= 0.0 {
        return None;
    }
    // Integer coordinates: scale the box to about 100000 units.
    let k = 100_000.0 / c.w.max(c.h);
    let (pw, ph) = ((c.w * k).round() as i64, (c.h * k).round() as i64);
    let p = |v: f64| (v * k).round() as i64;
    let mut s = format!(r#"<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="l" t="t" r="r" b="b"/><a:pathLst><a:path w="{pw}" h="{ph}">"#);
    for (cmd, v) in cmds {
        match cmd.to_ascii_uppercase() {
            'M' if v.len() >= 2 => {
                let _ = write!(s, r#"<a:moveTo><a:pt x="{}" y="{}"/></a:moveTo>"#, p(v[0]), p(v[1]));
            }
            'L' => {
                for pair in v.chunks(2).filter(|c| c.len() == 2) {
                    let _ = write!(s, r#"<a:lnTo><a:pt x="{}" y="{}"/></a:lnTo>"#, p(pair[0]), p(pair[1]));
                }
            }
            'C' => {
                for six in v.chunks(6).filter(|c| c.len() == 6) {
                    let _ = write!(
                        s,
                        r#"<a:cubicBezTo><a:pt x="{}" y="{}"/><a:pt x="{}" y="{}"/><a:pt x="{}" y="{}"/></a:cubicBezTo>"#,
                        p(six[0]),
                        p(six[1]),
                        p(six[2]),
                        p(six[3]),
                        p(six[4]),
                        p(six[5])
                    );
                }
            }
            'Q' => {
                for four in v.chunks(4).filter(|c| c.len() == 4) {
                    let _ = write!(s, r#"<a:quadBezTo><a:pt x="{}" y="{}"/><a:pt x="{}" y="{}"/></a:quadBezTo>"#, p(four[0]), p(four[1]), p(four[2]), p(four[3]));
                }
            }
            'Z' => s.push_str("<a:close/>"),
            _ => {}
        }
    }
    s.push_str("</a:path></a:pathLst></a:custGeom>");
    Some(s)
}

pub fn xfrm(tag: &str, el: &El) -> String {
    let mut s = format!("<{tag}");
    if el.rot != 0.0 {
        let _ = write!(s, r#" rot="{}""#, (el.rot.rem_euclid(360.0) * 60000.0).round() as i64);
    }
    if el.flip_h {
        s.push_str(r#" flipH="1""#);
    }
    if el.flip_v {
        s.push_str(r#" flipV="1""#);
    }
    let _ = write!(s, r#"><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></{tag}>"#, pt_to_emu(el.x), pt_to_emu(el.y), pt_to_emu(el.w.max(0.0)), pt_to_emu(el.h.max(0.0)));
    s
}
