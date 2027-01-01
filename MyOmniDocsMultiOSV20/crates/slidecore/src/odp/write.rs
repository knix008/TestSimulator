//! odp output: pages with text frames, custom shapes (enhanced geometry with the preset's type
//! and its outline), pictures, tables, charts (embedded chart objects), lines, groups, page
//! backgrounds, notes and basic transitions.

use super::NS;
use crate::geom;
use crate::model::*;
use crate::themes;
use crate::util::{self, cm, esc, fmt, Result, ZipOut};
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write;

#[derive(Default)]
struct Styles {
    /// Automatic styles of content.xml.
    auto: String,
    names: HashMap<String, String>,
    counters: HashMap<&'static str, usize>,
    /// Named styles for styles.xml (gradients, fill images, markers, dashes).
    named: BTreeMap<String, String>,
    pictures: Vec<(String, Vec<u8>)>,
    picture_by_src: HashMap<String, String>,
    /// Embedded objects: (media type, content.xml).
    objects: Vec<(&'static str, String)>,
    /// Sound and video clips (Media/…).
    clips: Vec<(String, String, Vec<u8>)>,
    /// Automatic style names start with this (the master page's styles live in styles.xml).
    tag: &'static str,
    /// Slide ids → page names (links to slides).
    pages: HashMap<String, String>,
    /// Our own properties of objects ODF has no form for, by their xml:id.
    extras: BTreeMap<String, serde_json::Value>,
    /// Objects the file already has from elsewhere (numbering goes on from there).
    object_base: usize,
    /// Shapes connectors are glued to: they get a draw:id.
    glued: std::collections::HashSet<String>,
}

impl Styles {
    /// A style by its properties: the same properties give the same name.
    fn style(&mut self, prefix: &'static str, family: &str, body: &str) -> String {
        let key = format!("{prefix}|{family}|{body}");
        if let Some(n) = self.names.get(&key) {
            return n.clone();
        }
        let c = self.counters.entry(prefix).or_insert(0);
        *c += 1;
        let name = format!("{}{prefix}{c}", self.tag);
        let _ = write!(self.auto, r#"<style:style style:name="{name}" style:family="{family}">{body}</style:style>"#);
        self.names.insert(key, name.clone());
        name
    }

    fn picture(&mut self, src: &str) -> Option<String> {
        if let Some(p) = self.picture_by_src.get(src) {
            return Some(p.clone());
        }
        let (mime, bytes) = util::picture_file(src)?;
        let mime = if mime == "application/octet-stream" { util::image_mime(&bytes, "").to_string() } else { mime };
        let name = format!("Pictures/image{}.{}", self.pictures.len() + 1, util::extension_of_mime(&mime));
        self.pictures.push((name.clone(), bytes));
        self.picture_by_src.insert(src.to_string(), name.clone());
        Some(name)
    }

    fn gradient(&mut self, stops: &[Stop], angle: f64, radial: bool) -> String {
        let first = stops.first().map(|s| s.color.clone()).unwrap_or_else(|| "#ffffff".into());
        let last = stops.last().map(|s| s.color.clone()).unwrap_or_else(|| "#000000".into());
        let odf_angle = ((90.0 - angle).rem_euclid(360.0) * 10.0).round() as i64;
        let body = format!(
            r#"draw:style="{}" draw:cx="50%" draw:cy="50%" draw:start-color="{first}" draw:end-color="{last}" draw:start-intensity="100%" draw:end-intensity="100%" draw:angle="{odf_angle}" draw:border="0%""#,
            if radial { "radial" } else { "linear" }
        );
        let name = format!("Gradient_{}", self.named.keys().filter(|k| k.starts_with("Gradient_")).count() + 1);
        if let Some((k, _)) = self.named.iter().find(|(_, v)| v.contains(&body)) {
            return k.clone();
        }
        self.named.insert(name.clone(), format!(r#"<draw:gradient draw:name="{name}" {body}/>"#));
        name
    }

    fn fill_image(&mut self, src: &str) -> Option<String> {
        let path = self.picture(src)?;
        let name = format!("Image_{}", path.trim_start_matches("Pictures/image").split('.').next().unwrap_or("0"));
        self.named.entry(name.clone()).or_insert_with(|| format!(r#"<draw:fill-image draw:name="{name}" xlink:href="{path}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>"#));
        Some(name)
    }

    fn marker(&mut self, kind: &str) -> Option<&'static str> {
        let (name, view, d) = match kind {
            "triangle" => ("Triangle", "0 0 20 30", "M10 0l-10 30h20z"),
            "arrow" | "open" => ("Arrow", "0 0 20 30", "M10 0l-10 30 10-8 10 8z"),
            "stealth" => ("Stealth", "0 0 20 30", "M10 0l-10 30 10-12 10 12z"),
            "oval" | "circle" => ("Circle", "0 0 30 30", "M15 0c8.3 0 15 6.7 15 15s-6.7 15-15 15-15-6.7-15-15 6.7-15 15-15z"),
            "diamond" => ("Diamond", "0 0 20 20", "M10 0l10 10-10 10-10-10z"),
            _ => return None,
        };
        self.named.entry(format!("Marker_{name}")).or_insert_with(|| format!(r#"<draw:marker draw:name="{name}" svg:viewBox="{view}" svg:d="{d}"/>"#));
        Some(name)
    }

    fn dash(&mut self, dash: &str) -> Option<&'static str> {
        let (name, body) = match dash {
            "dash" => ("Dash", r#"draw:style="rect" draw:dots1="1" draw:dots1-length="300%" draw:distance="150%""#),
            "dot" => ("Dot", r#"draw:style="rect" draw:dots1="1" draw:dots1-length="100%" draw:distance="100%""#),
            "dashDot" => ("DashDot", r#"draw:style="rect" draw:dots1="1" draw:dots1-length="300%" draw:dots2="1" draw:dots2-length="100%" draw:distance="150%""#),
            "longDash" => ("LongDash", r#"draw:style="rect" draw:dots1="1" draw:dots1-length="600%" draw:distance="200%""#),
            "longDashDot" => ("LongDashDot", r#"draw:style="rect" draw:dots1="1" draw:dots1-length="600%" draw:dots2="1" draw:dots2-length="100%" draw:distance="200%""#),
            _ => return None,
        };
        self.named.entry(format!("Dash_{name}")).or_insert_with(|| format!(r#"<draw:stroke-dash draw:name="{name}" {body}/>"#));
        Some(name)
    }
}

fn pct(v: f64) -> String {
    format!("{}%", fmt((v * 100.0).clamp(0.0, 100.0)))
}

/// Fill attributes of graphic / drawing-page properties.
fn fill_attrs(st: &mut Styles, fill: Option<&Fill>) -> String {
    match fill {
        None | Some(Fill::None) | Some(Fill::Unknown) => r#" draw:fill="none""#.into(),
        Some(Fill::Solid { color, alpha, .. }) => {
            let mut s = format!(r#" draw:fill="solid" draw:fill-color="{}""#, util::norm_color(color));
            if *alpha < 0.999 {
                let _ = write!(s, r#" draw:opacity="{}""#, pct(*alpha));
            }
            s
        }
        Some(Fill::Gradient { stops, angle, radial }) => {
            let name = st.gradient(stops, *angle, *radial);
            format!(r#" draw:fill="gradient" draw:fill-gradient-name="{name}""#)
        }
        Some(Fill::Image { src, fit }) => match st.fill_image(src) {
            Some(name) => format!(r#" draw:fill="bitmap" draw:fill-image-name="{name}" style:repeat="{}""#, if fit.as_deref() == Some("tile") { "repeat" } else { "stretch" }),
            None => r#" draw:fill="none""#.into(),
        },
        Some(f @ Fill::Pattern { .. }) => fill_attrs(st, crate::patterns::as_picture(f).as_ref()),
    }
}

fn stroke_attrs(st: &mut Styles, line: Option<&Line>, arrow: Option<&Arrow>) -> String {
    let Some(l) = line else { return r#" draw:stroke="none""#.into() };
    let mut s = String::new();
    match st.dash(&l.dash) {
        Some(d) => {
            let _ = write!(s, r#" draw:stroke="dash" draw:stroke-dash="{d}""#);
        }
        None => s.push_str(r#" draw:stroke="solid""#),
    }
    let _ = write!(s, r#" svg:stroke-color="{}" svg:stroke-width="{}""#, util::norm_color(&l.color), cm(l.width));
    if l.alpha < 0.999 {
        let _ = write!(s, r#" svg:stroke-opacity="{}""#, pct(l.alpha));
    }
    if let Some(a) = arrow {
        let w = cm((l.width * 3.0).max(6.0));
        if let Some(m) = st.marker(&a.head) {
            let _ = write!(s, r#" draw:marker-end="{m}" draw:marker-end-width="{w}""#);
        }
        if let Some(m) = st.marker(&a.tail) {
            let _ = write!(s, r#" draw:marker-start="{m}" draw:marker-start-width="{w}""#);
        }
    }
    s
}

fn graphic_style(st: &mut Styles, el: &El) -> String {
    let mut g = String::from("<style:graphic-properties");
    g.push_str(&fill_attrs(st, el.fill.as_ref()));
    let arrow = if el.kind == "line" { el.arrow.as_ref() } else { None };
    g.push_str(&stroke_attrs(st, el.line.as_ref(), arrow));
    if let Some(t) = &el.text {
        let va = match t.v_align.as_str() {
            "middle" | "center" => "middle",
            "bottom" => "bottom",
            _ => "top",
        };
        let _ = write!(
            g,
            r#" draw:textarea-vertical-align="{va}" fo:padding-left="{}" fo:padding-top="{}" fo:padding-right="{}" fo:padding-bottom="{}" fo:wrap-option="{}" draw:auto-grow-height="{}" draw:auto-grow-width="false""#,
            cm(t.insets[0]),
            cm(t.insets[1]),
            cm(t.insets[2]),
            cm(t.insets[3]),
            if t.wrap { "wrap" } else { "no-wrap" },
            if t.autofit == "resize" { "true" } else { "false" }
        );
        if t.autofit == "shrink" {
            g.push_str(r#" draw:fit-to-size="false" style:shrink-to-fit="true""#);
        }
    }
    match &el.shadow {
        Some(sh) => {
            let _ = write!(g, r#" draw:shadow="visible" draw:shadow-offset-x="{}" draw:shadow-offset-y="{}" draw:shadow-color="{}" draw:shadow-opacity="{}""#, cm(sh.dx), cm(sh.dy), util::norm_color(&sh.color), pct(sh.alpha));
        }
        None => g.push_str(r#" draw:shadow="hidden""#),
    }
    if let Some(fx) = &el.effects {
        if let Some(l) = &fx.glow {
            let _ = write!(g, r#" loext:glow-radius="{}" loext:glow-color="{}" loext:glow-transparency="{}""#, cm(l.radius), util::norm_color(&l.color), pct(1.0 - l.alpha));
        }
        if fx.soft > 0.0 {
            let _ = write!(g, r#" loext:softedge-radius="{}""#, cm(fx.soft));
        }
        match fx.recolor.split(':').next() {
            Some("gray") => g.push_str(r#" draw:color-mode="greyscale""#),
            Some("bw") => g.push_str(r#" draw:color-mode="mono""#),
            _ => {}
        }
    }
    if el.kind == "image" {
        for (k, v) in [("draw:luminance", el.bright), ("draw:contrast", el.contrast)] {
            if v != 0.0 {
                let _ = write!(g, r#" {k}="{}%""#, fmt((v.clamp(-1.0, 1.0) * 100.0).round()));
            }
        }
        if el.opacity < 0.999 {
            let _ = write!(g, r#" draw:image-opacity="{}""#, pct(el.opacity));
        }
        if el.flip_h || el.flip_v {
            let _ = write!(g, r#" style:mirror="{}""#, [(el.flip_v, "vertical"), (el.flip_h, "horizontal")].iter().filter(|m| m.0).map(|m| m.1).collect::<Vec<_>>().join(" "));
        }
    }
    if let (Some(c), Some(src)) = (&el.crop, &el.src) {
        if let Some((_, bytes)) = util::parse_data_url(src) {
            if let Some((w, h)) = image_size(&bytes) {
                let (w, h) = (f64::from(w) * 0.75, f64::from(h) * 0.75);
                let _ = write!(g, r#" fo:clip="rect({}, {}, {}, {})""#, cm(c.t * h), cm(c.r * w), cm(c.b * h), cm(c.l * w));
            }
        }
    }
    match el.text.as_ref().filter(|t| t.columns > 1) {
        Some(t) => {
            let _ = write!(g, r#"><style:columns fo:column-count="{}" fo:column-gap="{}"/></style:graphic-properties>"#, t.columns, cm(t.column_gap));
        }
        None => g.push_str("/>"),
    }
    if let Some(t) = &el.text {
        if t.vertical {
            let _ = write!(g, r#"<style:paragraph-properties style:writing-mode="{}"/>"#, if t.turn == "270" { "bt-lr" } else { "tb-rl" });
        }
    }
    st.style("gr", "graphic", &g)
}

/// Pixel size of PNG, JPEG and GIF pictures.
pub fn image_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let be32 = |i: usize| bytes.get(i..i + 4).map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]));
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Some((be32(16)?, be32(20)?));
    }
    if bytes.starts_with(b"GIF8") {
        let le = |i: usize| bytes.get(i..i + 2).map(|b| u32::from(u16::from_le_bytes([b[0], b[1]])));
        return Some((le(6)?, le(8)?));
    }
    if bytes.starts_with(&[0xFF, 0xD8]) {
        let mut i = 2;
        while i + 9 < bytes.len() {
            if bytes[i] != 0xFF {
                i += 1;
                continue;
            }
            let marker = bytes[i + 1];
            let len = usize::from(u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]));
            if (0xC0..=0xCF).contains(&marker) && !matches!(marker, 0xC4 | 0xC8 | 0xCC) {
                let h = u32::from(u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]));
                let w = u32::from(u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]));
                return Some((w, h));
            }
            i += 2 + len;
        }
    }
    None
}

// ───────────────────────── text

fn text_style(st: &mut Styles, r: &Run) -> String {
    let mut t = String::from("<style:text-properties");
    let ea = if r.font_ea.is_empty() { &r.font } else { &r.font_ea };
    let _ = write!(t, r#" fo:font-family="{}" style:font-family-asian="{}" style:font-family-complex="{}""#, esc(&quote_font(&r.font)), esc(&quote_font(ea)), esc(&quote_font(ea)));
    let size = format!("{}pt", fmt(r.size));
    let _ = write!(t, r#" fo:font-size="{size}" style:font-size-asian="{size}" style:font-size-complex="{size}""#);
    if r.bold {
        t.push_str(r#" fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold""#);
    }
    if r.italic {
        t.push_str(r#" fo:font-style="italic" style:font-style-asian="italic" style:font-style-complex="italic""#);
    }
    if r.underline {
        let (style, width, ty) = match r.underline_kind.as_str() {
            "double" => ("solid", "auto", "double"),
            "heavy" => ("solid", "bold", "single"),
            "dotted" => ("dotted", "auto", "single"),
            "dash" => ("dash", "auto", "single"),
            "dotDash" => ("dot-dash", "auto", "single"),
            "wavy" => ("wave", "auto", "single"),
            _ => ("solid", "auto", "single"),
        };
        let color = util::norm_color(&r.underline_color);
        let _ = write!(t, r#" style:text-underline-style="{style}" style:text-underline-width="{width}" style:text-underline-type="{ty}" style:text-underline-color="{}""#, if color.is_empty() { "font-color" } else { &color });
        if r.underline_kind == "words" {
            t.push_str(r#" style:text-underline-mode="skip-white-space""#);
        }
    }
    if r.strike {
        let _ = write!(t, r#" style:text-line-through-style="solid" style:text-line-through-type="{}""#, if r.double_strike { "double" } else { "single" });
    }
    if !util::norm_color(&r.color).is_empty() {
        let _ = write!(t, r#" fo:color="{}""#, util::norm_color(&r.color));
    }
    if let Some(h) = r.highlight.as_deref().map(util::norm_color).filter(|h| !h.is_empty()) {
        let _ = write!(t, r#" fo:background-color="{h}""#);
    }
    if r.baseline > 0.0 {
        t.push_str(r#" style:text-position="super 58%""#);
    } else if r.baseline < 0.0 {
        t.push_str(r#" style:text-position="sub 58%""#);
    }
    if r.caps {
        t.push_str(r#" fo:text-transform="uppercase""#);
    }
    if r.small_caps {
        t.push_str(r#" fo:font-variant="small-caps""#);
    }
    if r.spacing != 0.0 {
        let _ = write!(t, r#" fo:letter-spacing="{}""#, cm(r.spacing));
    }
    if !r.effect.is_empty() {
        // What the format can say of it for other programs, and all of it in an attribute of our own.
        for (kind, _, v) in crate::pptx::effect_parts(&r.effect) {
            match kind.as_str() {
                "outline" => t.push_str(r#" style:text-outline="true""#),
                "shadow" => {
                    let _ = write!(t, r#" fo:text-shadow="{} {}""#, cm(v.first().copied().unwrap_or(1.0)), cm(v.get(1).copied().unwrap_or(1.0)));
                }
                _ => {}
            }
        }
        let _ = write!(t, r#" omni:effect="{}""#, esc(&r.effect));
    }
    t.push_str("/>");
    st.style("T", "text", &t)
}

fn quote_font(f: &str) -> String {
    if f.contains(' ') && !f.starts_with('\'') {
        format!("'{f}'")
    } else {
        f.to_string()
    }
}

fn para_style(st: &mut Styles, p: &Para, in_list: bool) -> String {
    let align = match p.align.as_str() {
        "center" => "center",
        "right" => "end",
        "justify" | "distributed" => "justify",
        _ => "start",
    };
    let mut s = format!(r#"<style:paragraph-properties fo:text-align="{align}" fo:margin-top="{}" fo:margin-bottom="{}" fo:line-height="{}""#, cm(p.space_before), cm(p.space_after), if p.line_exact > 0.0 { cm(p.line_exact) } else { pct_free(p.line_spacing) });
    if !in_list {
        let _ = write!(s, r#" fo:margin-left="{}" fo:text-indent="{}""#, cm(p.margin_left), cm(p.indent));
    }
    if p.align == "distributed" {
        s.push_str(r#" fo:text-align-last="justify""#);
    }
    if p.tabs.is_empty() {
        s.push_str("/>");
    } else {
        s.push_str("><style:tab-stops>");
        for t in &p.tabs {
            // OpenDocument counts from the paragraph's margin.
            let _ = write!(s, r#"<style:tab-stop style:position="{}" style:type="{}"/>"#, cm(t.pos - p.margin_left), match t.align.as_str() { "center" | "right" => &t.align, "decimal" => "char\" style:char=\".", _ => "left" });
        }
        s.push_str("</style:tab-stops></style:paragraph-properties>");
    }
    // The paragraph mark's size (empty paragraphs keep their height).
    if let Some(r) = p.runs.first() {
        let _ = write!(s, r#"<style:text-properties fo:font-size="{}pt" style:font-size-asian="{}pt"/>"#, fmt(r.size), fmt(r.size));
    }
    st.style("P", "paragraph", &s)
}

fn pct_free(v: f64) -> String {
    format!("{}%", fmt((v * 100.0).max(1.0)))
}

fn num_format(scheme: &str) -> (&'static str, &'static str, &'static str) {
    // (format, prefix, suffix)
    let fmt = if scheme.starts_with("alphaLc") {
        "a"
    } else if scheme.starts_with("alphaUc") {
        "A"
    } else if scheme.starts_with("romanLc") {
        "i"
    } else if scheme.starts_with("romanUc") {
        "I"
    } else if scheme.contains("ircle") {
        "①"
    } else if scheme.starts_with("ea1JpnKor") || scheme.starts_with("hangul") {
        "가"
    } else {
        "1"
    };
    let (prefix, suffix) = if scheme.ends_with("ParenBoth") {
        ("(", ")")
    } else if scheme.ends_with("ParenR") {
        ("", ")")
    } else if scheme.ends_with("Plain") || scheme.contains("ircle") {
        ("", "")
    } else {
        ("", ".")
    };
    (fmt, prefix, suffix)
}

fn list_style(st: &mut Styles, p: &Para, bullet: &Bullet) -> String {
    let level = p.level.min(8) + 1;
    let label = format!(
        r#"<style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" fo:text-indent="{}" fo:margin-left="{}"/></style:list-level-properties>"#,
        cm(p.indent),
        cm(p.margin_left)
    );
    let color = bullet.color.as_deref().map(util::norm_color).filter(|c| !c.is_empty()).map(|c| format!(r#" fo:color="{c}""#)).unwrap_or_else(|| r#" style:use-window-font-color="true""#.into());
    let size = if (bullet.size - 1.0).abs() > 1e-6 { format!(r#" fo:font-size="{}""#, pct(bullet.size)) } else { String::new() };
    let picture = if bullet.kind == "picture" { st.picture(&bullet.src) } else { None };
    let body = if let Some(path) = picture {
        let size = cm(p.runs.first().map_or(18.0, |r| r.size) * bullet.size);
        format!(
            r#"<text:list-level-style-image text:level="{level}" xlink:href="{path}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad">{}</text:list-level-style-image>"#,
            label.replacen("<style:list-level-properties", &format!(r#"<style:list-level-properties style:vertical-pos="middle" style:vertical-rel="line" fo:width="{size}" fo:height="{size}""#), 1)
        )
    } else if bullet.kind == "number" {
        let (f, pre, suf) = num_format(&bullet.scheme);
        format!(
            r#"<text:list-level-style-number text:level="{level}" style:num-format="{f}" style:num-prefix="{pre}" style:num-suffix="{suf}" text:start-value="{}">{label}<style:text-properties{color}{size}/></text:list-level-style-number>"#,
            bullet.start_at.max(1)
        )
    } else {
        let ch = if bullet.char.is_empty() { "•" } else { &bullet.char };
        let font = bullet.font.as_deref().map(|f| format!(r#" fo:font-family="{}""#, esc(&quote_font(f)))).unwrap_or_default();
        format!(r#"<text:list-level-style-bullet text:level="{level}" text:bullet-char="{}">{label}<style:text-properties{font}{color}{size}/></text:list-level-style-bullet>"#, esc(ch))
    };
    let key = format!("list|{body}");
    if let Some(n) = st.names.get(&key) {
        return n.clone();
    }
    let c = st.counters.entry("L").or_insert(0);
    *c += 1;
    let name = format!("L{c}");
    let _ = write!(st.auto, r#"<text:list-style style:name="{name}">{body}</text:list-style>"#);
    st.names.insert(key, name.clone());
    name
}

fn spans(st: &mut Styles, p: &Para) -> String {
    let mut s = String::new();
    for r in &p.runs {
        let t = text_style(st, r);
        let mut inner = String::new();
        if let Some(f) = &r.field {
            match f.as_str() {
                "slidenum" | "slideNumber" => {
                    let _ = write!(inner, "<text:page-number>{}</text:page-number>", esc(&r.text));
                }
                _ => {
                    let _ = write!(inner, "<text:date>{}</text:date>", esc(&r.text));
                }
            }
        } else {
            inner = text_content(&r.text);
        }
        if inner.is_empty() {
            continue;
        }
        let span = format!(r#"<text:span text:style-name="{t}">{inner}</text:span>"#);
        match r.link.as_deref().filter(|l| !l.is_empty()) {
            Some(l) => {
                let _ = write!(s, r#"<text:a xlink:type="simple" xlink:href="{}">{span}</text:a>"#, esc(l));
            }
            None => s.push_str(&span),
        }
    }
    s
}

/// Text with ODF's spaces, tabs and line breaks.
fn text_content(text: &str) -> String {
    let mut s = String::new();
    let mut spaces = 0;
    let flush = |s: &mut String, spaces: &mut usize| {
        if *spaces > 0 {
            s.push(' ');
            if *spaces > 1 {
                let _ = write!(s, r#"<text:s text:c="{}"/>"#, *spaces - 1);
            }
            *spaces = 0;
        }
    };
    for (i, c) in text.chars().enumerate() {
        match c {
            ' ' => {
                if i == 0 {
                    s.push_str("<text:s/>");
                } else {
                    spaces += 1;
                }
            }
            '\t' => {
                flush(&mut s, &mut spaces);
                s.push_str("<text:tab/>");
            }
            '\n' => {
                flush(&mut s, &mut spaces);
                s.push_str("<text:line-break/>");
            }
            _ => {
                flush(&mut s, &mut spaces);
                s.push_str(&esc(&c.to_string()));
            }
        }
    }
    flush(&mut s, &mut spaces);
    s
}

fn paragraphs(st: &mut Styles, body: &TextBody) -> String {
    let mut s = String::new();
    let mut numbered_before = false;
    for p in &body.paragraphs {
        let bullet = p.bullet.as_ref().filter(|b| b.kind != "none");
        let pstyle = para_style(st, p, bullet.is_some());
        let inner = format!(r#"<text:p text:style-name="{pstyle}">{}</text:p>"#, spans(st, p));
        match bullet {
            Some(b) => {
                let ls = list_style(st, p, b);
                let cont = if b.kind == "number" && numbered_before { r#" text:continue-numbering="true""# } else { "" };
                numbered_before = b.kind == "number";
                let _ = write!(s, r#"<text:list text:style-name="{ls}"{cont}>"#);
                for _ in 0..p.level.min(8) {
                    s.push_str("<text:list-item><text:list>");
                }
                let _ = write!(s, "<text:list-item>{inner}</text:list-item>");
                for _ in 0..p.level.min(8) {
                    s.push_str("</text:list></text:list-item>");
                }
                s.push_str("</text:list>");
            }
            None => {
                numbered_before = false;
                s.push_str(&inner);
            }
        }
    }
    s
}

// ───────────────────────── shapes

fn frame_geometry(el: &El) -> String {
    if el.rot.abs() < 1e-6 {
        return format!(r#" svg:x="{}" svg:y="{}" svg:width="{}" svg:height="{}""#, cm(el.x), cm(el.y), cm(el.w.max(0.0)), cm(el.h.max(0.0)));
    }
    let t = el.rot.to_radians();
    let (cx, cy) = (el.x + el.w / 2.0, el.y + el.h / 2.0);
    let tx = cx - (el.w / 2.0 * t.cos() - el.h / 2.0 * t.sin());
    let ty = cy - (el.w / 2.0 * t.sin() + el.h / 2.0 * t.cos());
    format!(r#" svg:width="{}" svg:height="{}" draw:transform="rotate ({}) translate ({} {})""#, cm(el.w.max(0.0)), cm(el.h.max(0.0)), fmt(-t), cm(tx), cm(ty))
}

fn desc(el: &El) -> String {
    let mut s = String::new();
    if !el.alt.is_empty() {
        let _ = write!(s, "<svg:desc>{}</svg:desc>", esc(&el.alt));
    }
    s
}

fn events(st: &Styles, el: &El) -> String {
    let link = el.zoom.as_ref().map(|z| format!("#slide={z}")).or_else(|| el.link.clone());
    let action = |a: &str| format!(r#"<office:event-listeners><presentation:event-listener script:event-name="dom:click" presentation:action="{a}"/></office:event-listeners>"#);
    match link.as_deref().filter(|l| !l.is_empty()) {
        Some("#next") => action("next-page"),
        Some("#prev") => action("previous-page"),
        Some("#first") => action("first-page"),
        Some("#last") => action("last-page"),
        Some("#end") => action("stop"),
        Some(l) if l.starts_with("#slide=") => match st.pages.get(&l["#slide=".len()..]) {
            Some(page) => format!(r##"<office:event-listeners><presentation:event-listener script:event-name="dom:click" presentation:action="show" xlink:href="#{}" xlink:type="simple"/></office:event-listeners>"##, esc(page)),
            None => String::new(),
        },
        Some(l) => format!(r#"<office:event-listeners><presentation:event-listener script:event-name="dom:click" presentation:action="show" xlink:href="{}" xlink:type="simple"/></office:event-listeners>"#, esc(l)),
        None => String::new(),
    }
}

fn presentation_class(el: &El) -> String {
    let class = match el.placeholder.as_deref() {
        Some("title") => "title",
        Some("subtitle") => "subtitle",
        Some("body") => "outline",
        Some("picture") => "graphic",
        Some("footer") => "footer",
        Some("slideNumber") => "page-number",
        Some("date") => "date-time",
        _ => return String::new(),
    };
    format!(r#" presentation:class="{class}" presentation:user-transformed="true""#)
}

fn name_attr(el: &El) -> String {
    let mut s = String::new();
    if !el.name.is_empty() {
        let _ = write!(s, r#" draw:name="{}""#, esc(&el.name));
    }
    if el.invisible {
        s.push_str(r#" xmlns:drawooo="http://openoffice.org/2010/draw" drawooo:display="none""#);
    }
    if el.decorative {
        s.push_str(r#" loext:decorative="true""#);
    }
    s
}

/// The enhanced geometry of a preset (or custom outline) at the element's size.
fn enhanced_geometry(el: &El) -> String {
    let (w, h) = (el.w.max(0.01), el.h.max(0.01));
    let mirror = format!("{}{}", if el.flip_h { r#" draw:mirror-horizontal="true""# } else { "" }, if el.flip_v { r#" draw:mirror-vertical="true""# } else { "" });
    if let Some(c) = el.custom.as_ref().filter(|c| c.w > 0.0 && c.h > 0.0 && !c.path.is_empty()) {
        return format!(r#"<draw:enhanced-geometry svg:viewBox="0 0 {} {}" draw:type="non-primitive" draw:enhanced-path="{} N"{mirror}/>"#, fmt(c.w * 100.0), fmt(c.h * 100.0), odf_path(&c.path, 100.0));
    }
    let prst = el.shape.as_deref().filter(|s| geom::exists(s)).unwrap_or("rect");
    let adj = el.adj.clone().unwrap_or_default();
    let g = geom::preset_or_rect(prst, w, h, &adj);
    // Pieces drawn without fill or without line keep that (F: no fill, S: no stroke).
    let path = g
        .paths
        .iter()
        .map(|p| {
            let mut d = odf_path(&p.d, 100.0);
            if p.fill == "none" {
                d = format!("F {d}");
            }
            if !p.stroke {
                d = format!("S {d}");
            }
            format!("{d} N")
        })
        .collect::<Vec<_>>()
        .join(" ");
    let tr = g.text_rect;
    // Adjusted shapes go by their OOXML name with the adjust values as modifiers; the others by
    // the ODF type name (whose own modifiers have other units).
    let defaults = geom::adjust_defaults(prst);
    let adjusted = defaults.iter().any(|(n, d)| adj.get(n).is_some_and(|v| (v - d).abs() > 0.5));
    let (draw_type, modifiers) = if adjusted {
        let m = defaults.iter().map(|(n, d)| fmt(*adj.get(n).unwrap_or(d))).collect::<Vec<_>>().join(" ");
        (format!("ooxml-{prst}"), format!(r#" draw:modifiers="{m}""#))
    } else {
        (super::odf_type(prst), String::new())
    };
    format!(
        r#"<draw:enhanced-geometry svg:viewBox="0 0 {} {}" draw:text-areas="{} {} {} {}" draw:type="{}"{modifiers} draw:enhanced-path="{path}"{mirror}/>"#,
        fmt((w * 100.0).round()),
        fmt((h * 100.0).round()),
        fmt((tr[0] * 100.0).round()),
        fmt((tr[1] * 100.0).round()),
        fmt(((tr[0] + tr[2]) * 100.0).round()),
        fmt(((tr[1] + tr[3]) * 100.0).round()),
        draw_type
    )
}

/// An SVG path (M/L/C/Q/Z) as an enhanced path, scaled.
fn odf_path(d: &str, k: f64) -> String {
    let mut out = Vec::new();
    for (c, v) in geom::parse_svg_path(d) {
        let nums = v.iter().map(|n| fmt((n * k).round())).collect::<Vec<_>>().join(" ");
        match c.to_ascii_uppercase() {
            'M' => out.push(format!("M {nums}")),
            'L' => out.push(format!("L {nums}")),
            'C' => out.push(format!("C {nums}")),
            'Q' => out.push(format!("Q {nums}")),
            'Z' => out.push("Z".into()),
            _ => {}
        }
    }
    out.join(" ")
}

fn text_frame(st: &mut Styles, el: &El) -> String {
    let gs = graphic_style(st, el);
    let body = el.text.clone().unwrap_or_default();
    format!(
        r#"<draw:frame draw:style-name="{gs}"{}{}{}><draw:text-box>{}</draw:text-box>{}{}</draw:frame>"#,
        name_attr(el),
        frame_geometry(el),
        presentation_class(el),
        paragraphs(st, &body),
        events(st, el),
        desc(el)
    )
}

fn custom_shape(st: &mut Styles, el: &El) -> String {
    let gs = graphic_style(st, el);
    let text = el.text.as_ref().map(|t| paragraphs(st, t)).unwrap_or_default();
    format!(r#"<draw:custom-shape draw:style-name="{gs}"{}{}{}>{}{}{text}{}</draw:custom-shape>"#, name_attr(el), frame_geometry(el), presentation_class(el), events(st, el), desc(el), enhanced_geometry(el))
}

fn picture(st: &mut Styles, el: &El) -> String {
    let Some(path) = el.src.as_deref().and_then(|s| st.picture(s)) else { return custom_shape(st, &El { kind: "shape".into(), ..el.clone() }) };
    let gs = graphic_style(st, el);
    format!(
        r#"<draw:frame draw:style-name="{gs}"{}{}{}><draw:image xlink:href="{path}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"><text:p/></draw:image>{}{}</draw:frame>"#,
        name_attr(el),
        frame_geometry(el),
        presentation_class(el),
        events(st, el),
        desc(el)
    )
}

fn line(st: &mut Styles, el: &El) -> String {
    let gs = graphic_style(st, el);
    let (x1, x2) = if el.flip_h { (el.x + el.w, el.x) } else { (el.x, el.x + el.w) };
    let (y1, y2) = if el.flip_v { (el.y + el.h, el.y) } else { (el.y, el.y + el.h) };
    let shape = el.shape.as_deref().unwrap_or("line");
    let mut coords = format!(r#" svg:x1="{}" svg:y1="{}" svg:x2="{}" svg:y2="{}""#, cm(x1), cm(y1), cm(x2), cm(y2));
    let bent = shape.starts_with("bentConnector") || shape.starts_with("curvedConnector");
    if bent || el.conn.is_some() {
        let kind = if !bent { "line" } else if shape.starts_with("bent") { "standard" } else { "curve" };
        if let Some(c) = &el.conn {
            for (end, g) in [("start", &c.start), ("end", &c.end)] {
                if let Some(g) = g {
                    let _ = write!(coords, r#" draw:{end}-shape="{}" draw:{end}-glue-point="{}""#, esc(&g.id), [0, 3, 2, 1][g.site.min(3) as usize]);
                }
            }
        }
        return format!(r#"<draw:connector draw:style-name="{gs}"{} draw:type="{kind}"{coords}>{}<text:p/></draw:connector>"#, name_attr(el), desc(el));
    }
    format!(r#"<draw:line draw:style-name="{gs}"{}{coords}>{}<text:p/></draw:line>"#, name_attr(el), desc(el))
}

/// Table cell fills a table style gives (row, column) → colour (a see-through fill as it shows on the slide's light paper).
pub(crate) fn style_fill(t: &Table, theme: &Theme, ri: usize, ci: usize, rows: usize, cols: usize) -> Option<String> {
    let look = crate::tablestyles::cell_look(t, theme, ri, ci, ri, ci, rows, cols);
    let paper = themes::resolve(theme, "bg1").map(|c| c.0).unwrap_or_else(|| theme.colors.lt1.clone());
    look.fill.map(|(c, a)| if a >= 0.999 { c } else { util::mix(&paper, &c, a) })
}

/// A cell's text with what the table style gives it: bold in the header parts, the style's colour for text of the usual colour.
pub(crate) fn styled_text(t: &Table, theme: &Theme, cell: &Cell, ri: usize, ci: usize, rows: usize, cols: usize) -> TextBody {
    let look = crate::tablestyles::cell_look(t, theme, ri, ci, ri + cell.row_span.max(1) as usize - 1, ci + cell.grid_span.max(1) as usize - 1, rows, cols);
    let mut text = cell.text.clone();
    let usual = themes::resolve(theme, "tx1").map(|c| c.0).unwrap_or_else(|| theme.colors.dk1.clone());
    for r in text.paragraphs.iter_mut().flat_map(|p| p.runs.iter_mut()) {
        if look.bold {
            r.bold = true;
        }
        if let Some(c) = &look.text {
            if cell.fill.is_none() && (r.color.is_empty() || r.color.eq_ignore_ascii_case(&usual) || r.color.eq_ignore_ascii_case(&theme.colors.dk1)) {
                r.color = c.clone();
            }
        }
    }
    text
}

fn table(st: &mut Styles, el: &El, theme: &Theme) -> String {
    let t = el.table.clone().unwrap_or_default();
    let cols = t.rows.iter().map(|r| r.len()).max().unwrap_or(1).max(1);
    let mut s = format!(
        r#"<draw:frame draw:style-name="{}"{}{}><table:table table:template-name="{}"{}{}>"#,
        st.style("gr", "graphic", r#"<style:graphic-properties draw:fill="none" draw:stroke="none"/>"#),
        name_attr(el),
        frame_geometry(&El { rot: 0.0, ..el.clone() }),
        esc(&t.style),
        if t.first_row { r#" table:use-first-row-styles="true""# } else { "" },
        if t.band_rows { r#" table:use-banding-rows-styles="true""# } else { "" }
    );
    for ci in 0..cols {
        let w = t.col_widths.get(ci).copied().unwrap_or(el.w / cols as f64);
        let cs = st.style("co", "table-column", &format!(r#"<style:table-column-properties style:column-width="{}"/>"#, cm(w)));
        let _ = write!(s, r#"<table:table-column table:style-name="{cs}"/>"#);
    }
    let rows = t.rows.len();
    for (ri, row) in t.rows.iter().enumerate() {
        let h = t.row_heights.get(ri).copied().unwrap_or(el.h / rows.max(1) as f64);
        let rs = st.style("ro", "table-row", &format!(r#"<style:table-row-properties style:row-height="{}"/>"#, cm(h)));
        let _ = write!(s, r#"<table:table-row table:style-name="{rs}">"#);
        for ci in 0..cols {
            let Some(cell) = row.get(ci) else {
                s.push_str("<table:table-cell/>");
                continue;
            };
            if cell.h_merge || cell.v_merge {
                s.push_str("<table:covered-table-cell/>");
                continue;
            }
            let fill = match &cell.fill {
                Some(Fill::Solid { color, .. }) => Some(util::norm_color(color)),
                Some(_) => None,
                None => style_fill(&t, theme, ri, ci, rows, cols),
            };
            let mut props = String::from("<style:graphic-properties");
            match &fill {
                Some(c) => {
                    let _ = write!(props, r#" draw:fill="solid" draw:fill-color="{c}""#);
                }
                None => props.push_str(r#" draw:fill="none""#),
            }
            let va = match cell.text.v_align.as_str() {
                "middle" | "center" => "middle",
                "bottom" => "bottom",
                _ => "top",
            };
            let ins = cell.text.insets;
            let _ = write!(props, r#" draw:textarea-vertical-align="{va}" fo:padding-left="{}" fo:padding-top="{}" fo:padding-right="{}" fo:padding-bottom="{}"/>"#, cm(ins[0]), cm(ins[1]), cm(ins[2]), cm(ins[3]));
            let mut cp = String::from("<style:table-cell-properties");
            if let Some(c) = &fill {
                let _ = write!(cp, r#" fo:background-color="{c}""#);
            }
            let border = |l: &Option<Line>| match l {
                Some(l) => format!("{} solid {}", cm(l.width), util::norm_color(&l.color)),
                None => "none".into(),
            };
            match &cell.borders {
                Some(b) => {
                    let _ = write!(cp, r#" fo:border-left="{}" fo:border-top="{}" fo:border-right="{}" fo:border-bottom="{}""#, border(&b.l), border(&b.t), border(&b.r), border(&b.b));
                    for (k, l) in [("tl-br", &b.down), ("bl-tr", &b.up)] {
                        if l.is_some() {
                            let _ = write!(cp, r#" style:diagonal-{k}="{}""#, border(l));
                        }
                    }
                }
                None => {
                    // The style's sides.
                    let look = crate::tablestyles::cell_look(&t, theme, ri, ci, ri, ci, rows, cols);
                    let side = |b: &Option<(String, f64)>| b.as_ref().map_or("none".to_string(), |(c, w)| format!("{} solid {}", cm(*w), c));
                    if look.borders.iter().any(Option::is_some) {
                        let [l, tp, r, bt] = &look.borders;
                        let _ = write!(cp, r#" fo:border-left="{}" fo:border-top="{}" fo:border-right="{}" fo:border-bottom="{}""#, side(l), side(tp), side(r), side(bt));
                    }
                }
            }
            let _ = write!(cp, r#" style:vertical-align="{va}" fo:padding-left="{}" fo:padding-top="{}" fo:padding-right="{}" fo:padding-bottom="{}"/>"#, cm(ins[0]), cm(ins[1]), cm(ins[2]), cm(ins[3]));
            let ce = st.style("ce", "table-cell", &format!("{props}{cp}"));
            let mut attrs = String::new();
            if cell.grid_span > 1 {
                let _ = write!(attrs, r#" table:number-columns-spanned="{}""#, cell.grid_span);
            }
            if cell.row_span > 1 {
                let _ = write!(attrs, r#" table:number-rows-spanned="{}""#, cell.row_span);
            }
            let text = styled_text(&t, theme, cell, ri, ci, rows, cols);
            let _ = write!(s, r#"<table:table-cell table:style-name="{ce}"{attrs}>{}</table:table-cell>"#, paragraphs(st, &text));
        }
        s.push_str("</table:table-row>");
    }
    let _ = write!(s, "</table:table>{}</draw:frame>", desc(el));
    s
}

fn axis_title(text: &str) -> String {
    if text.is_empty() {
        String::new()
    } else {
        format!(r#"<chart:title chart:style-name="chText"><text:p>{}</text:p></chart:title>"#, esc(text))
    }
}

/// A chart as the content.xml of an OpenDocument chart object (`w` × `h` pt).
pub fn chart_object(c: &Chart, theme: &Theme, w: f64, h: f64) -> String {
    let c = &crate::pptx::parts::plain_chart(c);
    let class = match c.kind.as_str() {
        "line" => "chart:line",
        "area" => "chart:area",
        "pie" | "pieExploded" => "chart:circle",
        "doughnut" => "chart:ring",
        "scatter" | "bubble" => "chart:scatter",
        "radar" => "chart:radar",
        "radarFilled" => "chart:filled-radar",
        _ => "chart:bar",
    };
    let pie = matches!(c.kind.as_str(), "pie" | "pieExploded" | "doughnut");
    let opt = |i: usize| c.more.get("seriesOptions").and_then(|a| a.get(i));
    let said = |o: Option<&serde_json::Value>, k: &str| o.and_then(|o| o.get(k)).and_then(serde_json::Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
    let flag = |o: Option<&serde_json::Value>, k: &str| o.and_then(|o| o.get(k)).and_then(serde_json::Value::as_bool);
    let number = |o: Option<&serde_json::Value>, k: &str| o.and_then(|o| o.get(k)).and_then(serde_json::Value::as_f64);
    let axis = |k: &str| c.more.get("axes").and_then(|a| a.get(k));
    let col = |i: usize| {
        let mut n = i;
        let mut s = String::new();
        loop {
            s.insert(0, (b'A' + (n % 26) as u8) as char);
            if n < 26 {
                break;
            }
            n = n / 26 - 1;
        }
        s
    };
    let n = c.categories.len().max(c.series.iter().map(|s| s.values.len()).max().unwrap_or(0));
    let scatter = matches!(c.kind.as_str(), "scatter" | "bubble");
    let markers = scatter || flag(Some(&serde_json::Value::Object(c.more.clone())), "markers") == Some(true);
    let second = !pie && !scatter && (0..c.series.len()).any(|i| flag(opt(i), "secondary") == Some(true));
    let mut styles = String::new();
    let mut series = String::new();
    let text = themes::text_color(theme);
    let scale = |o: Option<&serde_json::Value>, min: Option<f64>, max: Option<f64>| {
        let mut s: String = [("minimum", min), ("maximum", max), ("interval-major", number(o, "major"))].iter().filter_map(|(k, v)| v.map(|v| format!(r#" chart:{k}="{v}""#))).collect();
        if number(o, "log").is_some_and(|v| v >= 2.0) || flag(o, "log") == Some(true) {
            s.push_str(r#" chart:logarithmic="true""#);
        }
        if flag(o, "reverse") == Some(true) {
            s.push_str(r#" chart:reverse-direction="true""#);
        }
        s
    };
    let limits = scale(axis("value"), c.y_min, c.y_max);
    let _ = write!(
        styles,
        r#"<style:style style:name="chPlot" style:family="chart"><style:chart-properties chart:vertical="{}" chart:stacked="{}" chart:percentage="{}" chart:data-label-number="{}" chart:lines="{}"/></style:style><style:style style:name="chValue" style:family="chart"><style:chart-properties chart:display-label="true"{limits}/><style:text-properties fo:color="{text}" fo:font-size="12pt"/></style:style><style:style style:name="chText" style:family="chart"><style:text-properties fo:color="{text}" fo:font-size="12pt"/></style:style>"#,
        c.kind == "bar",
        c.stacked && !c.percent,
        c.percent,
        if c.data_labels { "value" } else { "none" },
        c.kind == "line"
    );
    for (name, o) in [("chCat", axis("category")), ("chSecond", axis("secondary"))] {
        let _ = write!(styles, r#"<style:style style:name="{name}" style:family="chart"><style:chart-properties chart:display-label="true"{}/><style:text-properties fo:color="{text}" fo:font-size="12pt"/></style:style>"#, scale(o, number(o, "min"), number(o, "max")));
    }
    // Columns: categories (or the first series' x values), then each series (scatter: x, y pairs).
    let mut columns: Vec<(String, Vec<String>, bool)> = Vec::new();
    columns.push((String::new(), (0..n).map(|i| c.categories.get(i).cloned().unwrap_or_default()).collect(), false));
    for (si, s) in c.series.iter().enumerate() {
        let color = s.color.clone().unwrap_or_else(|| theme.colors.slot(&format!("accent{}", si % 6 + 1)).unwrap_or("#4472c4").to_string());
        let color = said(opt(si), "color").unwrap_or(color);
        let st = format!("chS{si}");
        let o = opt(si);
        let drawn = match said(o, "type").as_deref().filter(|_| !pie && !scatter && c.kind != "bar") {
            Some("line") => "chart:line",
            Some("area") => "chart:area",
            Some("column") => "chart:bar",
            _ if c.kind == "combo" && si > 0 => "chart:line",
            _ => class,
        };
        let mut props = String::new();
        if matches!(drawn, "chart:line" | "chart:scatter") {
            let _ = write!(props, r#" chart:symbol-type="{}""#, if flag(o, "marker").unwrap_or(markers) { "automatic" } else { "none" });
        }
        if flag(o, "smooth") == Some(true) {
            props.push_str(r#" chart:interpolation="cubic-spline""#);
        }
        if c.kind == "pieExploded" {
            props.push_str(r#" chart:pie-offset="12""#);
        }
        let no_line = drawn == "chart:scatter" && flag(o, "line") != Some(true) && flag(o, "smooth") != Some(true);
        let _ = write!(
            styles,
            r#"<style:style style:name="{st}" style:family="chart"><style:chart-properties{props}/><style:graphic-properties draw:fill="solid" draw:fill-color="{color}"{} svg:stroke-color="{color}" svg:stroke-width="0.07cm"/></style:style>"#,
            if no_line { r#" draw:stroke="none""# } else { "" }
        );
        let mut beside = String::new();
        if let Some(t) = o.and_then(|o| o.get("trendline")).filter(|t| t.get("type").is_some() && !pie) {
            let t = Some(t);
            let ty = match said(t, "type").as_deref() {
                Some("exponential") => "exponential",
                Some("logarithmic") => "logarithmic",
                Some("polynomial") => "polynomial",
                Some("power") => "power",
                Some("movingAverage") => "moving-average",
                _ => "linear",
            };
            let _ = write!(
                styles,
                r#"<style:style style:name="chR{si}" style:family="chart"><style:chart-properties chart:regression-type="{ty}" loext:regression-max-degree="{}" loext:regression-period="{}" loext:regression-extrapolate-forward="{}" loext:regression-extrapolate-backward="{}"/><style:graphic-properties svg:stroke-color="{color}" svg:stroke-width="0.05cm"/></style:style>"#,
                number(t, "order").unwrap_or(2.0),
                number(t, "period").unwrap_or(2.0),
                number(t, "forward").unwrap_or(0.0),
                number(t, "backward").unwrap_or(0.0)
            );
            let _ = write!(beside, r#"<chart:regression-curve chart:style-name="chR{si}"><chart:equation chart:display-equation="{}" chart:display-r-square="{}"/></chart:regression-curve>"#, flag(t, "showEquation") == Some(true), flag(t, "showR2") == Some(true));
        }
        if let Some(e) = o.and_then(|o| o.get("errorBars")).filter(|e| e.get("type").is_some() && !pie) {
            let e = Some(e);
            let v = number(e, "value");
            let what = match said(e, "type").as_deref() {
                Some("percent") => Some(format!(r#"chart:error-category="percentage" chart:error-percentage="{}""#, v.unwrap_or(5.0))),
                Some("stdDev") => Some(format!(r#"chart:error-category="standard-deviation" chart:error-margin="{}""#, v.unwrap_or(1.0))),
                Some("stdErr") => Some(r#"chart:error-category="standard-error""#.to_string()),
                // Amounts of their own for each point need cells of their own: only in our copy of the chart.
                Some("custom") => None,
                _ => Some(format!(r#"chart:error-category="constant" chart:error-upper-limit="{0}" chart:error-lower-limit="{0}""#, v.unwrap_or(1.0))),
            };
            if let Some(what) = what {
                let way = said(e, "direction").unwrap_or_default();
                let _ = write!(styles, r#"<style:style style:name="chE{si}" style:family="chart"><style:chart-properties {what} chart:error-upper-indicator="{}" chart:error-lower-indicator="{}"/></style:style>"#, way != "minus", way != "plus");
                let _ = write!(beside, r#"<chart:error-indicator chart:style-name="chE{si}" chart:dimension="y"/>"#);
            }
        }
        let side = if second { format!(r#" chart:attached-axis="{}-y""#, if flag(o, "secondary") == Some(true) { "secondary" } else { "primary" }) } else { String::new() };
        let mut domain = String::new();
        if scatter {
            let xs: Vec<String> = (0..n).map(|i| s.x_values.get(i).map_or_else(|| (i + 1).to_string(), |v| fmt(*v))).collect();
            columns.push((format!("{} X", s.name), xs, true));
            let xc = col(columns.len() - 1);
            domain = format!(r#"<chart:domain table:cell-range-address="local-table.${xc}$2:.${xc}${}"/>"#, n + 1);
        }
        columns.push((s.name.clone(), (0..n).map(|i| s.values.get(i).map_or_else(String::new, |v| fmt(*v))).collect(), true));
        let vc = col(columns.len() - 1);
        let points = if pie {
            (0..n)
                .map(|i| {
                    let own = c.more.get("pointColors").and_then(|a| a.get(i)).and_then(serde_json::Value::as_str).filter(|s| !s.is_empty());
                    let pc = own.or_else(|| theme.colors.slot(&format!("accent{}", i % 6 + 1))).unwrap_or("#4472c4").to_string();
                    let ps = format!("chP{si}_{i}");
                    let _ = write!(styles, r#"<style:style style:name="{ps}" style:family="chart"><style:graphic-properties draw:fill="solid" draw:fill-color="{pc}"/></style:style>"#);
                    format!(r#"<chart:data-point chart:style-name="{ps}"/>"#)
                })
                .collect::<String>()
        } else {
            format!(r#"<chart:data-point chart:repeated="{}"/>"#, n.max(1))
        };
        let _ = write!(
            series,
            r#"<chart:series chart:style-name="{st}" chart:class="{drawn}" chart:values-cell-range-address="local-table.${vc}$2:.${vc}${}" chart:label-cell-address="local-table.${vc}$1"{side}>{domain}{beside}{points}</chart:series>"#,
            n + 1
        );
    }
    let mut table = String::from(r#"<table:table table:name="local-table"><table:table-header-columns><table:table-column/></table:table-header-columns><table:table-columns>"#);
    let _ = write!(table, r#"<table:table-column table:number-columns-repeated="{}"/></table:table-columns><table:table-header-rows><table:table-row>"#, (columns.len() - 1).max(1));
    for (name, _, _) in &columns {
        let _ = write!(table, r#"<table:table-cell office:value-type="string"><text:p>{}</text:p></table:table-cell>"#, esc(name));
    }
    table.push_str("</table:table-row></table:table-header-rows><table:table-rows>");
    for i in 0..n {
        table.push_str("<table:table-row>");
        for (_, vals, numeric) in &columns {
            let v = vals.get(i).cloned().unwrap_or_default();
            if *numeric && !v.is_empty() {
                let _ = write!(table, r#"<table:table-cell office:value-type="float" office:value="{v}"><text:p>{v}</text:p></table:table-cell>"#);
            } else {
                let _ = write!(table, r#"<table:table-cell office:value-type="string"><text:p>{}</text:p></table:table-cell>"#, esc(&v));
            }
        }
        table.push_str("</table:table-row>");
    }
    table.push_str("</table:table-rows></table:table>");
    let mut body = format!(r#"<chart:chart svg:width="{}" svg:height="{}" chart:class="{class}" chart:style-name="chText">"#, cm(w), cm(h));
    if !c.title.is_empty() {
        let _ = write!(body, r#"<chart:title chart:style-name="chText"><text:p>{}</text:p></chart:title>"#, esc(&c.title));
    }
    if c.legend != "none" {
        let pos = match c.legend.as_str() {
            "right" => "end",
            "left" => "start",
            "top" => "top",
            _ => "bottom",
        };
        let _ = write!(body, r#"<chart:legend chart:legend-position="{pos}" chart:style-name="chText"/>"#);
    }
    let last = col(columns.len() - 1);
    let _ = write!(body, r#"<chart:plot-area chart:style-name="chPlot" table:cell-range-address="local-table.$A$1:.${last}${}" chart:data-source-has-labels="both">"#, n + 1);
    if !pie {
        let _ = write!(
            body,
            r#"<chart:axis chart:dimension="x" chart:name="primary-x" chart:style-name="chCat">{}{}</chart:axis><chart:axis chart:dimension="y" chart:name="primary-y" chart:style-name="chValue">{}{}</chart:axis>"#,
            axis_title(&c.x_title),
            if scatter { String::new() } else { format!(r#"<chart:categories table:cell-range-address="local-table.$A$2:.$A${}"/>"#, n + 1) },
            axis_title(&c.y_title),
            if c.no_grid { "" } else { r#"<chart:grid chart:class="major"/>"# }
        );
        if second {
            let _ = write!(body, r#"<chart:axis chart:dimension="y" chart:name="secondary-y" chart:style-name="chSecond">{}</chart:axis>"#, axis_title(&said(axis("secondary"), "title").unwrap_or_default()));
        }
    }
    body.push_str(&series);
    body.push_str("</chart:plot-area>");
    body.push_str(&table);
    body.push_str("</chart:chart>");
    format!(r#"<?xml version="1.0" encoding="UTF-8"?><office:document-content {NS} office:version="1.3"><office:automatic-styles>{styles}</office:automatic-styles><office:body><office:chart>{body}</office:chart></office:body></office:document-content>"#)
}

fn chart(st: &mut Styles, el: &El, theme: &Theme) -> String {
    let c = el.chart.clone().unwrap_or_default();
    st.objects.push(("application/vnd.oasis.opendocument.chart", chart_object(&c, theme, el.w, el.h)));
    let n = st.object_base + st.objects.len();
    format!(
        r#"<draw:frame draw:style-name="{}"{}{}><draw:object xlink:href="./Object {n}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>{}</draw:frame>"#,
        st.style("gr", "graphic", r#"<style:graphic-properties draw:fill="none" draw:stroke="none"/>"#),
        name_attr(el),
        frame_geometry(&El { rot: 0.0, ..el.clone() }),
        desc(el)
    )
}

/// Marks an element with an xml:id and keeps our properties of it (read back by this program).
fn extra(st: &mut Styles, value: serde_json::Value) -> String {
    let id = format!("mo{}", st.extras.len() + 1);
    st.extras.insert(id.clone(), value);
    format!(r#" xml:id="{id}""#)
}

fn first_tag_with(xml: String, attrs: &str) -> String {
    match xml.find(|c: char| c == ' ' || c == '>') {
        Some(i) if xml.starts_with('<') => format!("{}{attrs}{}", &xml[..i], &xml[i..]),
        _ => xml,
    }
}

/// Sound or video: a plug-in frame with the clip, and its poster picture.
fn media(st: &mut Styles, el: &El) -> String {
    let info = el.media.clone().unwrap_or_default();
    if let Some(url) = el.src.as_deref().filter(|s| s.starts_with("https://") || s.starts_with("http://")) {
        let gs = st.style("gr", "graphic", r#"<style:graphic-properties draw:fill="none" draw:stroke="none"/>"#);
        let poster = info.poster.as_deref().and_then(|p| st.picture(p)).map(|p| format!(r#"<draw:image xlink:href="{p}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"><text:p/></draw:image>"#)).unwrap_or_default();
        return format!(r#"<draw:frame draw:style-name="{gs}"{}{}><draw:plugin xlink:href="{}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad" draw:mime-type="application/vnd.sun.star.media"/>{poster}{}</draw:frame>"#, name_attr(el), frame_geometry(el), esc(url), desc(el));
    }
    let Some((mime, bytes)) = el.src.as_deref().and_then(util::parse_data_url) else { return custom_shape(st, &El { kind: "shape".into(), src: None, ..el.clone() }) };
    let mime = if info.mime.is_empty() { mime } else { info.mime.clone() };
    let ext = mime.rsplit('/').next().unwrap_or("bin").replace("mpeg", "mp3").replace("x-", "");
    let path = format!("Media/clip{}.{ext}", st.clips.len() + 1);
    st.clips.push((path.clone(), mime.clone(), bytes));
    let gs = st.style("gr", "graphic", r#"<style:graphic-properties draw:fill="none" draw:stroke="none"/>"#);
    let poster = info.poster.as_deref().and_then(|p| st.picture(p)).map(|p| format!(r#"<draw:image xlink:href="{p}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"><text:p/></draw:image>"#)).unwrap_or_default();
    let x = extra(st, serde_json::json!({ "media": { "kind": info.kind, "autoplay": info.autoplay, "loop": info.looping, "trimStart": info.trim_start, "trimEnd": info.trim_end, "duration": info.duration, "captions": info.captions, "volume": info.volume, "fadeIn": info.fade_in, "fadeOut": info.fade_out, "across": info.across, "hide": info.hide, "rewind": info.rewind, "fullScreen": info.full_screen, "narration": info.narration, "bookmarks": info.bookmarks } }));
    format!(
        r#"<draw:frame draw:style-name="{gs}"{}{}{x}><draw:plugin xlink:href="{path}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad" draw:mime-type="{}"><draw:param draw:name="Loop" draw:value="{}"/><draw:param draw:name="MediaMimeType" draw:value="{}"/></draw:plugin>{poster}{}</draw:frame>"#,
        name_attr(el),
        frame_geometry(el),
        esc(&mime),
        info.looping,
        esc(&mime),
        desc(el)
    )
}

/// A file put on the slide: a package object with its icon.
fn object(st: &mut Styles, el: &El) -> String {
    let icon = el.media.as_ref().and_then(|m| m.poster.clone());
    let packed = el.src.as_deref().and_then(util::parse_data_url).and_then(|(_, b)| crate::pptx::ole::wrap(if el.file.is_empty() { "file" } else { &el.file }, &b).ok());
    let Some(bytes) = packed else { return picture(st, &El { kind: "image".into(), src: icon, ..el.clone() }) };
    let path = format!("Package {}", st.clips.len() + 1);
    st.clips.push((path.clone(), "application/vnd.sun.star.oleobject".into(), bytes));
    let gs = st.style("gr", "graphic", r#"<style:graphic-properties draw:fill="none" draw:stroke="none"/>"#);
    let image = icon.and_then(|p| st.picture(&p)).map(|p| format!(r#"<draw:image xlink:href="{p}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>"#)).unwrap_or_default();
    format!(r#"<draw:frame draw:style-name="{gs}"{}{}><draw:object-ole xlink:href="./{path}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>{image}{}</draw:frame>"#, name_attr(el), frame_geometry(el), desc(el))
}

/// Bent decorative text: a custom shape whose letters take its fill and line.
fn bent(st: &mut Styles, el: &El) -> String {
    let art = el.art.clone().unwrap_or_default();
    let mut e = plain_art(el);
    let part = |k: &str| art.get(k).filter(|o| o.is_object()).cloned().unwrap_or_default();
    let s = |v: &serde_json::Value, k: &str| v.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let fill = part("fill");
    let stops: Vec<Stop> = fill.get("stops").and_then(|v| v.as_array()).into_iter().flatten().map(|v| Stop::new(v.get("pos").or(v.get("at")).and_then(|p| p.as_f64()).unwrap_or(0.0), &s(v, "color"))).collect();
    let run_color = e.text.as_ref().and_then(|t| t.paragraphs.first()).and_then(|p| p.runs.first()).map_or("#2f5496".into(), |r| r.color.clone());
    e.fill = Some(if stops.len() > 1 { Fill::Gradient { stops, angle: fill.get("angle").and_then(|v| v.as_f64()).unwrap_or(90.0), radial: false } } else { Fill::solid(&run_color) });
    let outline = part("outline");
    if outline.is_object() {
        e.line = Some(Line::new(&s(&outline, "color"), outline.get("width").and_then(|v| v.as_f64()).unwrap_or(1.0)));
    }
    let Some(geo) = super::fontwork::geometry(&art, e.w, e.h) else { return text_frame(st, &e) };
    let gs = graphic_style(st, &e);
    let text = e.text.as_ref().map(|t| paragraphs(st, t)).unwrap_or_default();
    format!(r#"<draw:custom-shape draw:style-name="{gs}"{}{}>{}{}{text}{geo}</draw:custom-shape>"#, name_attr(&e), frame_geometry(&e), events(st, &e), desc(&e))
}

/// An equation: an embedded formula object.
fn math(st: &mut Styles, el: &El) -> String {
    let m = el.math.clone().unwrap_or_default();
    let size = if m.size > 0.0 { m.size } else { 28.0 };
    let mathml = docscore::math::to_odf_mathml(&m.latex, true, size as f32);
    st.objects.push(("application/vnd.oasis.opendocument.formula", format!(r#"<?xml version="1.0" encoding="UTF-8"?>{mathml}"#)));
    let n = st.object_base + st.objects.len();
    let gs = st.style("gr", "graphic", r#"<style:graphic-properties draw:fill="none" draw:stroke="none"/>"#);
    let x = extra(st, serde_json::json!({ "math": { "size": size, "color": m.color } }));
    format!(
        r#"<draw:frame draw:style-name="{gs}"{}{}{x}><draw:object xlink:href="./Object {n}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>{}</draw:frame>"#,
        name_attr(el),
        frame_geometry(&El { rot: 0.0, ..el.clone() }),
        desc(el)
    )
}

/// The element, with the properties ODF has no form for kept beside it.
fn element(st: &mut Styles, el: &El, theme: &Theme) -> String {
    let xml = element_inner(st, el, theme);
    if xml.is_empty() {
        return xml;
    }
    let mut own = serde_json::Map::new();
    if el.locked {
        own.insert("locked".into(), true.into());
    }
    if let Some(a) = &el.art {
        own.insert("art".into(), a.clone());
    }
    if let Some(v) = el.ink.as_ref().and_then(|i| serde_json::to_value(i).ok()) {
        own.insert("ink".into(), v);
        own.insert("box".into(), serde_json::json!([el.x, el.y, el.w, el.h]));
    }
    let mut attrs = if st.glued.contains(&el.id) { format!(r#" draw:id="{}""#, esc(&el.id)) } else { String::new() };
    if !own.is_empty() {
        let head = &xml[..xml.find('>').unwrap_or(0)];
        match head.find(r#" xml:id=""#).and_then(|i| head[i + 9..].split('"').next()).and_then(|id| st.extras.get_mut(id)).and_then(|v| v.as_object_mut()) {
            Some(there) => there.extend(own),
            None => attrs.push_str(&extra(st, serde_json::Value::Object(own))),
        }
    }
    let xml = first_tag_with(xml, &attrs);
    if !el.anim.iter().any(|a| a.by_paragraph || a.paras.is_some()) {
        return xml;
    }
    // Effects name the paragraphs they bring.
    let mut out = String::with_capacity(xml.len() + 256);
    for (i, part) in xml.split("<text:p ").enumerate() {
        if i > 0 {
            let _ = write!(out, r#"<text:p xml:id="{}p{}" "#, esc(&el.id), i - 1);
        }
        out.push_str(part);
    }
    out
}

/// The shapes connectors of these elements hold on to.
fn glued(els: &[El], out: &mut std::collections::HashSet<String>) {
    for e in els {
        e.walk(&mut |e| {
            if let Some(c) = &e.conn {
                out.extend([&c.start, &c.end].into_iter().flatten().map(|g| g.id.clone()));
            }
            if !e.anim.is_empty() {
                out.insert(e.id.clone());
                out.extend(e.anim.iter().filter(|a| !a.on_click.is_empty()).map(|a| a.on_click.clone()));
            }
        });
    }
}

/// Decorative text as ordinary text with its main look.
pub(crate) fn plain_art(el: &El) -> El {
    let art = el.art.clone().unwrap_or_default();
    let s = |v: &serde_json::Value, k: &str| v.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let n = |v: &serde_json::Value, k: &str, d: f64| v.get(k).and_then(|v| v.as_f64()).unwrap_or(d);
    let mut fx = Vec::new();
    if let Some(o) = art.get("outline").filter(|o| o.is_object()) {
        fx.push(format!("outline:{}:{}", s(o, "color"), n(o, "width", 1.0)));
    }
    if let Some(o) = art.get("shadow").filter(|o| o.is_object()) {
        fx.push(format!("shadow:{}:{}:{}:{}", s(o, "color"), n(o, "dx", 2.0), n(o, "dy", 2.0), n(o, "blur", 3.0)));
    }
    let fill = art.get("fill").cloned().unwrap_or_default();
    let run = Run {
        font: s(&art, "font"),
        size: n(&art, "size", 40.0),
        bold: art.get("bold").and_then(|b| b.as_bool()).unwrap_or(true),
        italic: art.get("italic").and_then(|b| b.as_bool()).unwrap_or(false),
        color: Some(util::norm_color(&s(&fill, "color"))).filter(|c| !c.is_empty()).unwrap_or_else(|| "#2f5496".into()),
        spacing: n(&art, "spacing", 0.0),
        effect: fx.join(";"),
        ..Default::default()
    };
    let align = s(&art, "align");
    let paragraphs = s(&art, "text").split('\n').map(|l| Para { align: if align.is_empty() { "center".into() } else { align.clone() }, runs: vec![Run { text: l.into(), ..run.clone() }], ..Default::default() }).collect();
    El { kind: "text".into(), fill: None, line: None, art: None, text: Some(TextBody { paragraphs, v_align: "middle".into(), insets: [0.0; 4], wrap: false, ..Default::default() }), ..el.clone() }
}

/// Writes elements for the sheets of an OpenDocument spreadsheet.
pub struct DrawingWriter {
    st: Styles,
}

/// What goes into the spreadsheet's files with the shapes.
pub struct DrawingParts {
    /// Automatic styles (content.xml) and named fills, markers and dashes (styles.xml).
    pub auto: String,
    pub named: String,
    /// Pictures/… and their bytes.
    pub pictures: Vec<(String, Vec<u8>)>,
    /// Embedded objects ("Object N"): number, media type, content.xml.
    pub objects: Vec<(usize, &'static str, String)>,
    /// Files put on sheets: path, media type, bytes.
    pub files: Vec<(String, String, Vec<u8>)>,
}

impl DrawingWriter {
    /// `objects`: how many embedded objects the file already has.
    pub fn new(objects: usize) -> DrawingWriter {
        DrawingWriter { st: Styles { tag: "Sh", object_base: objects, ..Default::default() } }
    }
    /// Tells the writer the elements connectors are glued to.
    pub fn connectors(&mut self, els: &[El]) {
        glued(els, &mut self.st.glued);
    }
    pub fn element(&mut self, el: &El, theme: &Theme) -> String {
        element(&mut self.st, el, theme)
    }
    /// A picture's path in the file.
    pub fn picture(&mut self, src: &str) -> Option<String> {
        self.st.picture(src)
    }
    pub fn finish(self) -> DrawingParts {
        let base = self.st.object_base;
        DrawingParts { files: self.st.clips, auto: self.st.auto, named: self.st.named.into_values().collect(), pictures: self.st.pictures, objects: self.st.objects.into_iter().enumerate().map(|(i, (k, x))| (base + i + 1, k, x)).collect() }
    }
}

fn element_inner(st: &mut Styles, el: &El, theme: &Theme) -> String {
    match el.kind.as_str() {
        "object" => object(st, el),
        "wordart" if el.art.as_ref().is_some_and(super::fontwork::is_bent) => bent(st, el),
        "wordart" => text_frame(st, &plain_art(el)),
        "model3d" => {
            // A 3D model: its picture, with the model file in the package and its turn among our properties.
            let m = el.model3d.clone().unwrap_or_default();
            let pic = El { kind: "image".into(), src: m.poster.clone(), model3d: None, ..el.clone() };
            let mut value = serde_json::json!({ "model3d": { "format": m.format, "rx": m.rx, "ry": m.ry, "rz": m.rz, "zoom": m.zoom, "view": m.view } });
            if let Some((mime, bytes)) = el.src.as_deref().and_then(util::parse_data_url) {
                let path = format!("Models/model{}.glb", st.clips.len() + 1);
                value["file"] = path.clone().into();
                st.clips.push((path, mime, bytes));
            }
            let x = extra(st, value);
            first_tag_with(picture(st, &pic), &x)
        }
        "ink" => element_inner(st, &El { kind: "group".into(), children: crate::ink::shapes(el), ink: None, ..el.clone() }, theme),
        "media" => media(st, el),
        "math" => math(st, el),
        "zoom" => {
            let mut z = el.clone();
            z.kind = "shape".into();
            z.shape = Some("rect".into());
            if z.fill.is_none() {
                z.fill = Some(Fill::solid(&theme.colors.lt2));
            }
            if z.line.is_none() {
                z.line = Some(Line { color: theme.colors.accent1.clone(), width: 1.5, ..Default::default() });
            }
            let x = extra(st, serde_json::json!({ "zoom": true }));
            first_tag_with(custom_shape(st, &z), &x)
        }
        "diagram" => {
            if el.children.is_empty() {
                return String::new();
            }
            let inner: String = el.children.iter().map(|c| element(st, c, theme)).collect();
            let x = match &el.diagram {
                Some(d) => extra(st, serde_json::json!({ "diagram": d })),
                None => String::new(),
            };
            format!("<draw:g{}{x}>{inner}</draw:g>", name_attr(el))
        }
        "image" => picture(st, el),
        "table" => table(st, el, theme),
        "chart" => chart(st, el, theme),
        "line" => line(st, el),
        "group" => {
            if el.children.is_empty() {
                return String::new();
            }
            let inner: String = el.children.iter().map(|c| element(st, c, theme)).collect();
            format!("<draw:g{}>{inner}</draw:g>", name_attr(el))
        }
        "text" if el.custom.is_none() && el.shape.as_deref().is_none_or(|s| s == "rect") => text_frame(st, el),
        _ => custom_shape(st, el),
    }
}

fn transition_attrs(t: &Transition) -> String {
    let mut s = String::new();
    let auto = t.advance_after.is_some();
    let _ = write!(s, r#" presentation:transition-type="{}""#, if auto && !t.advance_on_click { "automatic" } else if auto { "semi-automatic" } else { "manual" });
    if let Some(a) = t.advance_after {
        let _ = write!(s, r#" presentation:duration="PT{}S""#, fmt(a.max(0.0)));
    }
    let speed = if t.duration <= 0.5 {
        "fast"
    } else if t.duration <= 0.9 {
        "medium"
    } else {
        "slow"
    };
    if matches!(t.kind.as_str(), "none" | "" | "cut") {
        return s;
    }
    let (ty, sub, reverse) = super::smil::to_smil(t);
    let _ = write!(s, r#" presentation:transition-speed="{speed}" smil:type="{ty}" smil:subtype="{sub}""#);
    if reverse {
        s.push_str(r#" smil:direction="reverse""#);
    }
    s
}

/// The page's own entry in the animation tree: its transition with its exact time, and the sound.
fn page_start(st: &mut Styles, slide: &Slide) -> String {
    let Some(t) = slide.transition.as_ref().filter(|t| !matches!(t.kind.as_str(), "none" | "" | "cut") || t.sound.is_some()) else { return String::new() };
    let mut s = format!(r#"<anim:par smil:begin="{}.begin">"#, esc(&slide.id));
    if !matches!(t.kind.as_str(), "none" | "" | "cut") {
        let (ty, sub, back) = super::smil::to_smil(t);
        let _ = write!(s, r#"<anim:transitionFilter smil:dur="{}s" smil:type="{ty}""#, fmt(t.duration.max(0.01)));
        if !sub.is_empty() {
            let _ = write!(s, r#" smil:subtype="{sub}""#);
        }
        if back {
            s.push_str(r#" smil:direction="reverse""#);
        }
        if sub == "fadeOverColor" {
            s.push_str(r##" smil:fadeColor="#000000""##);
        }
        s.push_str("/>");
    }
    if let Some(snd) = &t.sound {
        if snd.stop {
            s.push_str(r#"<anim:command anim:command="stop-audio"/>"#);
        } else if let Some((mime, bytes)) = util::parse_data_url(&snd.src) {
            let path = format!("Media/sound{}.{}", st.clips.len() + 1, if mime.contains("wav") { "wav" } else if mime.contains("ogg") { "ogg" } else { "mp3" });
            st.clips.push((path.clone(), mime, bytes));
            let _ = write!(s, r#"<anim:audio xlink:href="{path}" omni:name="{}"{}/>"#, esc(&snd.name), if snd.looping { r#" smil:repeatCount="indefinite""# } else { "" });
        }
    }
    s + "</anim:par>"
}

fn page_style(st: &mut Styles, slide: &Slide) -> String {
    let mut p = format!(r#"<style:drawing-page-properties presentation:background-visible="true" presentation:background-objects-visible="{}""#, !slide.hide_master);
    if let Some(bg) = &slide.background {
        p.push_str(r#" draw:background-size="full""#);
        p.push_str(&fill_attrs(st, Some(bg)));
    }
    if slide.hidden {
        p.push_str(r#" presentation:visibility="hidden""#);
    }
    if let Some(t) = &slide.transition {
        p.push_str(&transition_attrs(t));
    }
    p.push_str("/>");
    st.style("dp", "drawing-page", &p)
}

fn notes(st: &mut Styles, pres: &Pres, index: usize, text: &str) -> String {
    let theme = &pres.theme;
    let paras: Vec<Para> = text.split('\n').map(|l| crate::layouts::plain_para(theme, l.trim_end_matches('\r'), 12.0, false, "left")).collect();
    let mut light = paras.clone();
    for p in &mut light {
        for r in &mut p.runs {
            r.color = "#000000".into();
        }
    }
    let body = TextBody { paragraphs: light, ..Default::default() };
    let gs = st.style("gr", "graphic", r#"<style:graphic-properties draw:fill="none" draw:stroke="none" draw:auto-grow-height="false"/>"#);
    format!(
        r#"<presentation:notes><draw:page-thumbnail presentation:class="page" svg:x="2cm" svg:y="2.5cm" svg:width="17cm" svg:height="{}" draw:page-number="{}"/><draw:frame draw:style-name="{gs}" presentation:class="notes" presentation:user-transformed="true" svg:x="2cm" svg:y="13cm" svg:width="17cm" svg:height="13cm"><draw:text-box>{}</draw:text-box></draw:frame></presentation:notes>"#,
        cm(17.0 / 2.54 * 72.0 * pres.height / pres.width.max(1.0)),
        index + 1,
        paragraphs(st, &body)
    )
}

fn page_layouts(pres: &Pres) -> String {
    let mut s = String::new();
    for l in crate::layouts::LAYOUTS {
        let _ = write!(s, r#"<style:presentation-page-layout style:name="{l}">"#);
        for e in crate::layouts::placeholders(l, pres.width, pres.height, &pres.theme, "en", false) {
            let object = match e.placeholder.as_deref() {
                Some("title") => "title",
                Some("subtitle") => "subtitle",
                Some("picture") => "graphic",
                _ => "outline",
            };
            let _ = write!(s, r#"<presentation:placeholder presentation:object="{object}" svg:x="{}" svg:y="{}" svg:width="{}" svg:height="{}"/>"#, cm(e.x), cm(e.y), cm(e.w), cm(e.h));
        }
        s.push_str("</style:presentation-page-layout>");
    }
    s
}

fn meta_xml(pres: &Pres, extras: &BTreeMap<String, serde_json::Value>) -> String {
    let m = &pres.meta;
    let mut s = format!(r#"<?xml version="1.0" encoding="UTF-8"?><office:document-meta {NS} office:version="1.3"><office:meta><meta:generator>MyOmniDocs</meta:generator>"#);
    if !m.title.is_empty() {
        let _ = write!(s, "<dc:title>{}</dc:title>", esc(&m.title));
    }
    if !m.subject.is_empty() {
        let _ = write!(s, "<dc:subject>{}</dc:subject>", esc(&m.subject));
    }
    if !m.author.is_empty() {
        let _ = write!(s, "<meta:initial-creator>{}</meta:initial-creator><dc:creator>{}</dc:creator>", esc(&m.author), esc(&m.author));
    }
    if !m.keywords.is_empty() {
        let _ = write!(s, "<meta:keyword>{}</meta:keyword>", esc(&m.keywords));
    }
    if !m.created.is_empty() {
        let _ = write!(s, "<meta:creation-date>{}</meta:creation-date>", esc(&m.created));
    }
    if !m.modified.is_empty() {
        let _ = write!(s, "<dc:date>{}</dc:date>", esc(&m.modified));
    }
    if !m.comments.is_empty() {
        let _ = write!(s, "<dc:description>{}</dc:description>", esc(&m.comments));
    }
    for (name, v) in [("Category", &m.category), ("Status", &m.status), ("Company", &m.company), ("Manager", &m.manager)] {
        if !v.is_empty() {
            let _ = write!(s, r#"<meta:user-defined meta:name="{name}">{}</meta:user-defined>"#, esc(v));
        }
    }
    for p in &m.custom {
        let kind = match p.kind.as_str() {
            "number" => r#" meta:value-type="float""#,
            "date" => r#" meta:value-type="date""#,
            "yes" => r#" meta:value-type="boolean""#,
            _ => "",
        };
        let _ = write!(s, r#"<meta:user-defined meta:name="{}"{kind}>{}</meta:user-defined>"#, esc(&p.name), esc(&p.value));
    }
    // The theme and sections have no ODF form: kept as user fields.
    if let Ok(theme) = serde_json::to_string(&pres.theme) {
        let _ = write!(s, r#"<meta:user-defined meta:name="MyOmniDocs.theme">{}</meta:user-defined>"#, esc(&theme));
    }
    if !pres.sections.is_empty() {
        if let Ok(sec) = serde_json::to_string(&pres.sections) {
            let _ = write!(s, r#"<meta:user-defined meta:name="MyOmniDocs.sections">{}</meta:user-defined>"#, esc(&sec));
        }
    }
    // Our own properties: objects (by xml:id), guides, morph transitions.
    let morph: Vec<usize> = pres.slides.iter().enumerate().filter(|(_, s)| s.transition.as_ref().is_some_and(|t| t.kind == "morph")).map(|(i, _)| i).collect();
    if !extras.is_empty() || !pres.guides.is_empty() || !morph.is_empty() {
        let v = serde_json::json!({ "objects": extras, "guides": pres.guides, "morph": morph });
        let _ = write!(s, r#"<meta:user-defined meta:name="MyOmniDocs.extras">{}</meta:user-defined>"#, esc(&v.to_string()));
    }
    s.push_str("</office:meta></office:document-meta>");
    s
}

/// The files of a written presentation.
struct Package {
    content: String,
    styles: String,
    meta: String,
    manifest: String,
    st: Styles,
}

pub fn write(pres: &Pres) -> Result<Vec<u8>> {
    package(pres).zip("application/vnd.oasis.opendocument.presentation")
}

/// A template (.otp).
pub fn write_template(pres: &Pres) -> Result<Vec<u8>> {
    package(pres).zip("application/vnd.oasis.opendocument.presentation-template")
}

/// The presentation as one XML document (.fodp). Clips have no place in it but in what is kept beside.
pub fn write_flat(pres: &Pres) -> Result<Vec<u8>> {
    let p = package(pres);
    let files: Vec<(String, String, Vec<u8>)> = p.st.pictures.into_iter().map(|(path, bytes)| (path, "image/png".to_string(), bytes)).collect();
    Ok(super::flat::pack(&p.content, &p.styles, &p.meta, &files, &p.st.objects).into_bytes())
}

fn package(pres: &Pres) -> Package {
    let pres = &crate::deck::flatten(pres);
    let mut st = Styles::default();
    let theme = &pres.theme;
    let page_name = |i: usize, s: &Slide| if s.name.is_empty() { format!("page{}", i + 1) } else { s.name.clone() };
    st.pages = pres.slides.iter().enumerate().map(|(i, s)| (s.id.clone(), page_name(i, s))).collect();
    for s in &pres.slides {
        glued(&s.elements, &mut st.glued);
    }
    let mut pages = String::new();
    for (i, slide) in pres.slides.iter().enumerate() {
        let dp = page_style(&mut st, slide);
        let name = page_name(i, slide);
        let _ = write!(pages, r#"<draw:page draw:id="{}" draw:name="{}" draw:style-name="{dp}" draw:master-page-name="Default" presentation:presentation-page-layout-name="{}">"#, esc(&slide.id), esc(&name), esc(&slide.layout));
        for el in &slide.elements {
            pages.push_str(&element(&mut st, el, theme));
        }
        let start = page_start(&mut st, slide);
        let moves = super::anim::write(slide, (pres.width, pres.height));
        if !start.is_empty() || !moves.is_empty() {
            let root = r#"<anim:par presentation:node-type="timing-root">"#;
            let _ = write!(pages, "{root}{start}{}", moves.strip_prefix(root).unwrap_or("</anim:par>"));
        }
        for (c, reply) in slide.comments.iter().flat_map(|c| std::iter::once((c, false)).chain(c.replies.iter().map(|r| (r, true)))) {
            let _ = write!(
                pages,
                r#"<officeooo:annotation{}{} svg:x="{}" svg:y="{}" svg:width="0.4cm" svg:height="0.4cm"><dc:creator>{}</dc:creator><dc:date>{}</dc:date>{}</officeooo:annotation>"#,
                if reply { r#" omni:reply="true""# } else { "" },
                if c.resolved { r#" loext:resolved="true""# } else { "" },
                cm(c.x),
                cm(c.y),
                esc(&c.author),
                esc(&c.date),
                c.text.split('\n').map(|l| format!("<text:p>{}</text:p>", esc(l))).collect::<String>()
            );
        }
        if !slide.notes.trim().is_empty() {
            pages.push_str(&notes(&mut st, pres, i, &slide.notes));
        }
        pages.push_str("</draw:page>");
    }
    let named: HashMap<&str, String> = pres.slides.iter().enumerate().map(|(i, s)| (s.id.as_str(), page_name(i, s))).collect();
    let shows: String = pres
        .custom_shows
        .iter()
        .map(|c| format!(r#"<presentation:show presentation:name="{}" presentation:pages="{}"/>"#, esc(&c.name), esc(&c.slides.iter().filter_map(|s| named.get(s.as_str())).cloned().collect::<Vec<_>>().join(","))))
        .collect();
    let settings = if pres.show.is_some() || !shows.is_empty() {
        let show = pres.show.clone().unwrap_or_default();
        let mut a = format!(r#" presentation:endless="{}" presentation:pause="PT0S""#, show.looping || show.kind == "kiosk");
        if !show.use_timings {
            a.push_str(r#" presentation:force-manual="true""#);
        }
        if show.kind == "window" {
            a.push_str(r#" presentation:full-screen="false""#);
        }
        if show.no_animation {
            a.push_str(r#" presentation:animations="disabled""#);
        }
        if !show.custom.is_empty() {
            let _ = write!(a, r#" presentation:show="{}""#, esc(&show.custom));
        } else if let Some(s) = (show.from as usize).checked_sub(1).and_then(|i| pres.slides.get(i)) {
            let _ = write!(a, r#" presentation:start-page="{}""#, esc(&named[s.id.as_str()]));
        }
        format!("<presentation:settings{a}>{shows}</presentation:settings>")
    } else {
        String::new()
    };
    // The master page's own drawing: its styles go to styles.xml (named apart from the content's).
    let mut ms = Styles { tag: "M", pictures: std::mem::take(&mut st.pictures), picture_by_src: std::mem::take(&mut st.picture_by_src), named: std::mem::take(&mut st.named), pages: st.pages.clone(), ..Default::default() };
    ms.objects = std::mem::take(&mut st.objects);
    ms.clips = std::mem::take(&mut st.clips);
    ms.extras = std::mem::take(&mut st.extras);
    let master_items: String = pres.master.iter().flat_map(|m| m.elements.iter()).map(|e| element(&mut ms, e, theme)).collect();
    st.pictures = std::mem::take(&mut ms.pictures);
    st.picture_by_src = std::mem::take(&mut ms.picture_by_src);
    st.named = std::mem::take(&mut ms.named);
    st.objects = std::mem::take(&mut ms.objects);
    st.clips = std::mem::take(&mut ms.clips);
    st.extras = std::mem::take(&mut ms.extras);
    let content = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document-content {NS} xmlns:script="urn:oasis:names:tc:opendocument:xmlns:script:1.0" xmlns:officeooo="http://openoffice.org/2009/office" xmlns:math="http://www.w3.org/1998/Math/MathML" office:version="1.3"><office:automatic-styles>{}</office:automatic-styles><office:body><office:presentation>{pages}{settings}</office:presentation></office:body></office:document-content>"#,
        st.auto
    );
    // styles.xml: defaults, named styles, page layout, master page with the theme's background.
    let mut master_fill_styles = Styles::default();
    let master_bg = fill_attrs(&mut master_fill_styles, Some(&theme.background));
    for (k, v) in master_fill_styles.named {
        st.named.entry(k).or_insert(v);
    }
    for (path, bytes) in master_fill_styles.pictures {
        if !st.pictures.iter().any(|p| p.0 == path) {
            st.pictures.push((path, bytes));
        }
    }
    let text = themes::text_color(theme);
    let styles = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document-styles {NS} office:version="1.3"><office:styles><style:default-style style:family="graphic"><style:graphic-properties svg:stroke-color="{}" draw:fill-color="{}"/><style:text-properties fo:font-family="{}" style:font-family-asian="{}" fo:font-size="18pt" style:font-size-asian="18pt" fo:color="{text}" fo:language="en" fo:country="US" style:language-asian="ko" style:country-asian="KR"/></style:default-style>{}{}</office:styles><office:automatic-styles><style:page-layout style:name="PM1"><style:page-layout-properties fo:margin-top="0cm" fo:margin-bottom="0cm" fo:margin-left="0cm" fo:margin-right="0cm" fo:page-width="{}" fo:page-height="{}" style:print-orientation="{}"/></style:page-layout><style:style style:name="Mdp1" style:family="drawing-page"><style:drawing-page-properties draw:background-size="full"{master_bg}/></style:style>{}</office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="PM1" draw:style-name="Mdp1">{master_items}</style:master-page></office:master-styles></office:document-styles>"#,
        util::norm_color(&theme.colors.accent1),
        util::norm_color(&theme.colors.accent1),
        esc(&quote_font(&theme.fonts.minor_latin)),
        esc(&quote_font(&theme.fonts.minor)),
        st.named.values().cloned().collect::<String>(),
        page_layouts(pres),
        cm(pres.width),
        cm(pres.height),
        if pres.width >= pres.height { "landscape" } else { "portrait" },
        ms.auto
    );
    // Fonts kept in the package (beside styles.xml's faces).
    let mut faces = String::new();
    if !pres.embed_fonts.is_empty() {
        let mut families: Vec<(&str, String)> = Vec::new();
        for (i, f) in pres.fonts.iter().filter(|f| !f.packed).enumerate() {
            let Ok(data) = util::b64_decode(&f.data) else { continue };
            if !crate::fonts::is_font(&data) || !crate::fonts::may_embed(&data) {
                continue;
            }
            let (ext, format) = if data.starts_with(b"OTTO") { ("otf", "opentype") } else { ("ttf", "truetype") };
            let path = format!("Fonts/font{}.{ext}", i + 1);
            let uri = format!(r#"<svg:font-face-uri xlink:href="{path}" xlink:type="simple"><svg:font-face-format svg:string="{format}"/></svg:font-face-uri>"#);
            match families.iter_mut().find(|x| x.0 == f.name) {
                Some(x) => x.1.push_str(&uri),
                None => families.push((&f.name, uri)),
            }
            st.clips.push((path, format!("application/x-font-{ext}"), data));
        }
        for (name, uris) in &families {
            let _ = write!(faces, r#"<style:font-face style:name="{}" svg:font-family="{}"><svg:font-face-src>{uris}</svg:font-face-src></style:font-face>"#, esc(name), esc(&quote_font(name)));
        }
    }
    let styles = if faces.is_empty() { styles } else { styles.replacen("<office:styles>", &format!("<office:font-face-decls>{faces}</office:font-face-decls><office:styles>"), 1) };
    let mut manifest = String::from(r#"<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="application/vnd.oasis.opendocument.presentation"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>"#);
    for (path, bytes) in &st.pictures {
        let _ = write!(manifest, r#"<manifest:file-entry manifest:full-path="{path}" manifest:media-type="{}"/>"#, util::image_mime(bytes, path));
    }
    for (i, (kind, _)) in st.objects.iter().enumerate() {
        let _ = write!(manifest, r#"<manifest:file-entry manifest:full-path="Object {n}/" manifest:version="1.3" manifest:media-type="{kind}"/><manifest:file-entry manifest:full-path="Object {n}/content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="Object {n}/styles.xml" manifest:media-type="text/xml"/>"#, n = i + 1);
    }
    for (path, mime, _) in &st.clips {
        let _ = write!(manifest, r#"<manifest:file-entry manifest:full-path="{path}" manifest:media-type="{}"/>"#, esc(mime));
    }
    // The deck beside it (see `keep`).
    let _ = write!(manifest, r#"<manifest:file-entry manifest:full-path="{}" manifest:media-type="application/json"/></manifest:manifest>"#, crate::keep::ENTRY);
    let meta = meta_xml(pres, &st.extras);
    Package { content, styles, meta, manifest, st }
}

impl Package {
    fn zip(self, mime: &str) -> Result<Vec<u8>> {
        let Package { content, styles, meta, manifest, st } = self;
        let manifest = manifest.replacen("application/vnd.oasis.opendocument.presentation", mime, 1);
        let mut zip = ZipOut::new();
        zip.add("mimetype", mime.as_bytes(), true)?;
        zip.text("content.xml", &content)?;
        zip.text("styles.xml", &styles)?;
        zip.text("meta.xml", &meta)?;
        for (path, _, bytes) in &st.clips {
            zip.add(path, bytes, true)?;
        }
        for (i, (_, obj)) in st.objects.iter().enumerate() {
            zip.text(&format!("Object {}/content.xml", i + 1), obj)?;
            zip.text(&format!("Object {}/styles.xml", i + 1), &format!(r#"<?xml version="1.0" encoding="UTF-8"?><office:document-styles {NS} office:version="1.3"><office:styles/></office:document-styles>"#))?;
        }
        for (path, bytes) in &st.pictures {
            zip.add(path, bytes, true)?;
        }
        zip.text("META-INF/manifest.xml", &manifest)?;
        zip.finish()
    }
}
