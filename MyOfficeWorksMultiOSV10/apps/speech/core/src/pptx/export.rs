//! Bundle → PPTX.

use super::chart::chart_xml;
use super::ext;
use super::geom::cust_geom;
use super::*;
use crate::bundle::Bundle;
use crate::json::*;
use crate::xml::esc;
use crate::zip::ZipWriter;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;

#[path = "tblexport.rs"]
mod tblexport; // package tables: native tables, table styles, embedded worksheets

mod masters; // package master: all slide masters + layouts, text styles, notes / handout masters

const XML_HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
const CT_PRES: &str = "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml";
const CT_PRES_SHOW: &str = "application/vnd.openxmlformats-officedocument.presentationml.slideshow.main+xml";
const CT_PRES_TEMPLATE: &str = "application/vnd.openxmlformats-officedocument.presentationml.template.main+xml";
// package macros: macro-enabled presentations (.pptm / .ppsm / .potm)
const CT_PRES_MACRO: &str = "application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml";
const CT_PRES_SHOW_MACRO: &str = "application/vnd.ms-powerpoint.slideshow.macroEnabled.main+xml";
const CT_PRES_TEMPLATE_MACRO: &str = "application/vnd.ms-powerpoint.template.macroEnabled.main+xml";
const CT_VBA_PROJECT: &str = "application/vnd.ms-office.vbaProject";
const CT_SLIDE: &str = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";
const CT_MASTER: &str = "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml";
const CT_LAYOUT: &str = "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml";
const CT_THEME: &str = "application/vnd.openxmlformats-officedocument.theme+xml";
const CT_NMASTER: &str = "application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml";
const CT_HMASTER: &str = "application/vnd.openxmlformats-officedocument.presentationml.handoutMaster+xml";
const CT_MODERN_COMMENTS: &str = "application/vnd.ms-powerpoint.comments+xml";
const CT_AUTHORS: &str = "application/vnd.ms-powerpoint.authors+xml";
const CT_COMMENTS: &str = "application/vnd.openxmlformats-officedocument.presentationml.comments+xml";
const CT_COMMENT_AUTHORS: &str = "application/vnd.openxmlformats-officedocument.presentationml.commentAuthors+xml";
const CT_NOTES: &str = "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml";
const CT_PRESPROPS: &str = "application/vnd.openxmlformats-officedocument.presentationml.presProps+xml";
const CT_VIEWPROPS: &str = "application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml";
const CT_TABLESTYLES: &str = "application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml";
const CT_CHART: &str = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
const CT_CORE: &str = "application/vnd.openxmlformats-package.core-properties+xml";
const CT_OLE: &str = "application/vnd.openxmlformats-officedocument.oleObject"; // package dnd
const CT_APP: &str = "application/vnd.openxmlformats-officedocument.extended-properties+xml";

/// Our slide layouts in the package (1-based index → (type, name)).
const LAYOUTS: [(&str, &str); 6] = [
    ("title", "Title Slide"),
    ("obj", "Title and Content"),
    ("twoObj", "Two Content"),
    ("titleOnly", "Title Only"),
    ("blank", "Blank"),
    ("secHead", "Section Header"),
];

fn layout_index(layout: &str) -> usize {
    match layout {
        "title" | "big-number" => 1,
        "title-content" | "agenda" | "picture-caption" => 2,
        "two-content" | "comparison" => 3,
        "title-only" | "photo-3" => 4,
        "section" => 6,
        _ => 5,
    }
}

/// `<p:ph>` for a placeholder role on a slide using our layout `li`.
fn ph_xml(role: &str, li: usize) -> Option<&'static str> {
    Some(match (role, li) {
        ("title", 1) => "<p:ph type=\"ctrTitle\"/>",
        ("title", 2 | 3 | 4 | 6) => "<p:ph type=\"title\"/>",
        ("subtitle", 1) => "<p:ph type=\"subTitle\" idx=\"1\"/>",
        ("subtitle", 6) => "<p:ph type=\"body\" idx=\"1\"/>",
        ("body", 2 | 3) => "<p:ph idx=\"1\"/>",
        ("body2", 3) => "<p:ph idx=\"2\"/>",
        ("date", _) => "<p:ph type=\"dt\" sz=\"half\" idx=\"10\"/>",
        ("footer", _) => "<p:ph type=\"ftr\" sz=\"quarter\" idx=\"11\"/>",
        ("number", _) => "<p:ph type=\"sldNum\" sz=\"quarter\" idx=\"12\"/>",
        _ => return None,
    })
}

/// OOXML guide name of the corner size for the rounded / snipped rectangles.
pub fn corner_adj_name(prst: &str) -> Option<&'static str> {
    match prst {
        "roundRect" | "snip1Rect" | "round1Rect" => Some("adj"),
        "snip2SameRect" | "round2SameRect" => Some("adj1"),
        _ => None,
    }
}

#[derive(Default)]
struct Rels {
    items: Vec<(String, String, bool)>,
}

impl Rels {
    fn add(&mut self, ty: &str, target: &str, external: bool) -> String {
        let full = if ty.starts_with("http") { ty.to_string() } else { format!("{RT}{ty}") };
        if let Some(i) = self.items.iter().position(|(t, g, e)| *t == full && g == target && *e == external) {
            return format!("rId{}", i + 1);
        }
        self.items.push((full, target.to_string(), external));
        format!("rId{}", self.items.len())
    }
    fn xml(&self) -> String {
        let mut s = format!("{XML_HEAD}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
        for (i, (t, g, e)) in self.items.iter().enumerate() {
            let _ = write!(s, "<Relationship Id=\"rId{}\" Type=\"{}\" Target=\"{}\"{}/>", i + 1, esc(t), esc(g), if *e { " TargetMode=\"External\"" } else { "" });
        }
        s.push_str("</Relationships>");
        s
    }
}

/// Per-part state (a slide, the master …).
struct Part {
    rels: Rels,
    next_id: u32,
    ids: HashMap<String, u32>,
    is_sp: HashMap<u32, bool>,
    layout: usize,
    /// relative prefix from the part to `ppt/` (e.g. "../")
    up: &'static str,
    /// package master: a master / layout part (placeholders carry their levels as `a:lstStyle`)
    tpl: bool,
}

impl Part {
    fn new(layout: usize) -> Self {
        Part { rels: Rels::default(), next_id: 2, ids: HashMap::new(), is_sp: HashMap::new(), layout, up: "../", tpl: false }
    }
    fn assign(&mut self, els: &[Value]) {
        for el in els {
            let id = self.next_id;
            self.next_id += 1;
            if let Some(eid) = s(el, "id") {
                self.ids.insert(eid.to_string(), id);
            }
            let t = sd(el, "type", "");
            self.is_sp.insert(id, matches!(t, "shape" | "text" | "freeform" | "icon"));
            if t == "group" {
                self.assign(arr(el, "children"));
            }
        }
    }
}

struct Ex<'a> {
    doc: &'a Value,
    bundle: &'a Bundle,
    files: Vec<(String, Vec<u8>)>,
    overrides: Vec<(String, &'static str)>,
    defaults: BTreeMap<String, String>,
    media_out: HashMap<String, String>,
    media_n: u32,
    chart_n: u32,
    sw: f64,
    sh: f64,
    slide_num: HashMap<String, usize>,
    theme_colors: HashMap<String, String>,
    main_ct: &'static str,
    diagram_n: u32,
    native_diagram: bool,
    legacy_comments: bool,
    native_hierarchy: bool,
    /// package dnd: OLE embeddings written (path relative to `ppt/`, attachment media id)
    ole_out: Vec<(String, String)>,
    /// package macros: .pptm / .ppsm / .potm (writes ppt/vbaProject.bin and keeps doc.macros)
    macro_enabled: bool,
}

pub fn export(b: &Bundle) -> Result<Vec<u8>, String> {
    export_as(b, "pptx")
}

/// `kind`: `pptx` (presentation), `ppsx` (opens as a slide show), `potx` (template).
pub fn export_as(b: &Bundle, kind: &str) -> Result<Vec<u8>, String> {
    let doc: Value = serde_json::from_str(&b.json).map_err(|e| format!("document JSON is invalid: {e}"))?;
    if !doc.is_object() {
        return Err("document JSON must be an object".into());
    }
    let size = doc.get("size").cloned().unwrap_or(Value::Null);
    let sw = fd(&size, "w", 1280.0).clamp(96.0, 5376.0);
    let sh = fd(&size, "h", 720.0).clamp(96.0, 5376.0);
    let mut theme_colors = HashMap::new();
    if let Some(c) = doc.get("theme").and_then(|t| t.get("colors")).and_then(|c| c.as_object()) {
        for (k, v) in c {
            if let Some(v) = v.as_str() {
                theme_colors.insert(k.clone(), v.to_string());
            }
        }
    }
    let slide_num = arr(&doc, "slides").iter().enumerate().filter_map(|(i, sl)| s(sl, "id").map(|id| (id.to_string(), i + 1))).collect();
    let ex = Ex {
        doc: &doc,
        bundle: b,
        files: Vec::new(),
        overrides: Vec::new(),
        defaults: BTreeMap::new(),
        media_out: HashMap::new(),
        media_n: 0,
        chart_n: 0,
        sw,
        sh,
        slide_num,
        theme_colors,
        main_ct: match kind {
            "ppsx" => CT_PRES_SHOW,
            "potx" => CT_PRES_TEMPLATE,
            "pptm" => CT_PRES_MACRO,
            "ppsm" => CT_PRES_SHOW_MACRO,
            "potm" => CT_PRES_TEMPLATE_MACRO,
            _ => CT_PRES,
        },
        diagram_n: 0,
        native_diagram: true,
        legacy_comments: false,
        native_hierarchy: true,
        ole_out: Vec::new(),
        macro_enabled: matches!(kind, "pptm" | "ppsm" | "potm"),
    };
    ex.run()
}

impl<'a> Ex<'a> {
    fn add(&mut self, path: &str, data: Vec<u8>, ct: Option<&'static str>) {
        if let Some(ct) = ct {
            self.overrides.push((format!("/{path}"), ct));
        }
        self.files.push((path.to_string(), data));
    }

    // ----------------------------------------------------------------------------- colors

    fn theme_hex(&self, name: &str, fallback: &str) -> String {
        self.theme_colors
            .get(name)
            .and_then(|c| parse_hex_color(c))
            .map(|(h, _)| h)
            .unwrap_or_else(|| fallback.to_string())
    }

    /// A DrawingML color element for a model color; `mul` multiplies its alpha.
    /// package fillline: '<base>;lumMod=…;lumOff=…;alpha=…' keeps the theme reference with its transforms.
    fn clr(&self, c: &str, mul: f64) -> String {
        let alpha_child = |a: f64| if a < 0.9995 { format!("<a:alpha val=\"{}\"/>", (a.max(0.0) * 100000.0).round() as i64) } else { String::new() };
        let (base, mods) = super::fillline::split_color(c);
        let (mx, ma) = super::fillline::mods_xml(&mods);
        let wrap = |tag: &str, val: &str, kids: String| if kids.is_empty() { format!("<a:{tag} val=\"{val}\"/>") } else { format!("<a:{tag} val=\"{val}\">{kids}</a:{tag}>") };
        if let Some(name) = base.strip_prefix("theme:") {
            if let Some(sc) = scheme_for_theme(name) {
                return wrap("schemeClr", sc, format!("{mx}{}", alpha_child(mul * ma)));
            }
            let hex = self.theme_hex(name, "000000");
            return wrap("srgbClr", &hex, format!("{mx}{}", alpha_child(mul * ma)));
        }
        let (hex, a) = parse_hex_color(base).unwrap_or(("000000".into(), 1.0));
        wrap("srgbClr", &hex, format!("{mx}{}", alpha_child(a * mul * ma)))
    }

    /// An opaque color element (alpha ignored), e.g. for highlights.
    fn clr_solid(&self, c: &str) -> String {
        let c = super::fillline::split_color(c).0;   // package fillline
        if let Some(sc) = c.strip_prefix("theme:").and_then(scheme_for_theme) {
            return format!("<a:schemeClr val=\"{sc}\"/>");
        }
        let hex = match c.strip_prefix("theme:") {
            Some(name) => self.theme_hex(name, "FFFF00"),
            None => parse_hex_color(c).map(|(h, _)| h).unwrap_or_else(|| "FFFF00".into()),
        };
        format!("<a:srgbClr val=\"{hex}\"/>")
    }

    // ----------------------------------------------------------------------------- media

    /// Writes a bundle media file once; returns its path relative to `ppt/`.
    fn media(&mut self, id: &str) -> Option<String> {
        if let Some(p) = self.media_out.get(id) {
            return Some(p.clone());
        }
        let m = self.bundle.media(id)?;
        let mut mime = m.mime.clone();
        if mime.is_empty() || mime == "application/octet-stream" {
            if let Some(mm) = self.doc.get("media").and_then(|x| x.get(id)).and_then(|x| x.get("mime")).and_then(|x| x.as_str()) {
                mime = mm.to_string();
            }
        }
        let ext = ext_for_mime(&mime);
        let ct = if ext == "bin" { "application/octet-stream".to_string() } else { mime_for_ext(ext).to_string() };
        self.defaults.entry(ext.to_string()).or_insert(ct);
        self.media_n += 1;
        let rel = format!("media/media{}.{ext}", self.media_n);
        self.files.push((format!("ppt/{rel}"), m.data.clone()));
        self.media_out.insert(id.to_string(), rel.clone());
        Some(rel)
    }

    fn media_mime(&self, id: &str) -> String {
        self.bundle.media(id).map(|m| m.mime.to_ascii_lowercase()).unwrap_or_default()
    }

    fn poster(&mut self, audio: bool) -> String {
        let key = if audio { "\u{0}poster-audio" } else { "\u{0}poster-video" };
        if let Some(p) = self.media_out.get(key) {
            return p.clone();
        }
        self.defaults.entry("png".into()).or_insert("image/png".into());
        self.media_n += 1;
        let rel = format!("media/media{}.png", self.media_n);
        self.files.push((format!("ppt/{rel}"), crate::png::poster(audio)));
        self.media_out.insert(key.to_string(), rel.clone());
        rel
    }

    // ----------------------------------------------------------------------------- fills & lines

    /// package fillline: every model fill → DrawingML (solid, gradient with any stops and
    /// lin / path circle·rect·shape + fillToRect + rotWithShape, pattern, picture / texture with
    /// tile or stretch offsets and transparency). Slide background fill is `useBgFill` on p:sp (empty here).
    fn fill(&mut self, p: &mut Part, fill: Option<&Value>, mul: f64) -> String {
        use super::fillline as fl;
        let Some(f) = fill.filter(|f| f.is_object()) else { return String::new() };
        match sd(f, "type", "none") {
            "solid" => match s(f, "color") {
                Some(c) if !c.is_empty() => format!("<a:solidFill>{}</a:solidFill>", self.clr(c, mul)),
                _ => "<a:noFill/>".into(),
            },
            "gradient" => self.grad_fill(f, mul),
            "pattern" => format!(
                "<a:pattFill prst=\"{}\"><a:fgClr>{}</a:fgClr><a:bgClr>{}</a:bgClr></a:pattFill>",
                fl::pattern_name(sd(f, "pattern", "pct50")),
                self.clr(sd(f, "fg", "theme:text"), mul),
                self.clr(sd(f, "bg", "theme:bg"), mul)
            ),
            "image" => {
                let Some(mid) = s(f, "media") else { return "<a:noFill/>".into() };
                let Some(rel) = self.media(mid) else { return "<a:noFill/>".into() };
                let rid = p.rels.add("image", &format!("{}{rel}", p.up), false);
                let mode = match sd(f, "mode", "cover") {
                    "tile" => fl::tile_xml(f.get("tile")),
                    "stretch" => fl::stretch_xml(f.get("stretch")),
                    _ => "<a:stretch><a:fillRect/></a:stretch>".to_string(),
                };
                let op = mul * (1.0 - fd(f, "transparency", 0.0).clamp(0.0, 1.0));
                let alpha = if op < 0.9995 { format!("<a:alphaModFix amt=\"{}\"/>", (op * 100000.0).round() as i64) } else { String::new() };
                let rot = if f.get("rotWithShape").and_then(|v| v.as_bool()) == Some(false) { "0" } else { "1" };
                format!("<a:blipFill dpi=\"0\" rotWithShape=\"{rot}\"><a:blip r:embed=\"{rid}\">{alpha}</a:blip><a:srcRect/>{mode}</a:blipFill>")
            }
            "slideBg" => String::new(),
            _ => "<a:noFill/>".into(),
        }
    }

    /// `a:gradFill` of a gradient (shape, background or line).
    fn grad_fill(&self, f: &Value, mul: f64) -> String {
        let mut stops: Vec<(f64, String)> = arr(f, "stops").iter().map(|st| (fd(st, "pos", 0.0).clamp(0.0, 1.0), sd(st, "color", "#000000").to_string())).collect();
        stops.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        if stops.is_empty() {
            stops.push((0.0, "#FFFFFF".into()));
        }
        if stops.len() == 1 {
            let c = stops[0].1.clone();
            stops = vec![(0.0, c.clone()), (1.0, c)];
        }
        let mut gs = String::new();
        for (pos, c) in &stops {
            let _ = write!(gs, "<a:gs pos=\"{}\">{}</a:gs>", (pos * 100000.0).round() as i64, self.clr(c, mul));
        }
        let focus = f.get("focus");
        let fx = focus.and_then(|v| v.get("x")).and_then(|v| v.as_f64()).unwrap_or(0.5);
        let fy = focus.and_then(|v| v.get("y")).and_then(|v| v.as_f64()).unwrap_or(0.5);
        let shade = super::fillline::grad_shade(sd(f, "kind", "linear"), fd(f, "angle", 90.0), fx, fy);
        let rot = if f.get("rotWithShape").and_then(|v| v.as_bool()) == Some(false) { "0" } else { "1" };
        format!("<a:gradFill rotWithShape=\"{rot}\"><a:gsLst>{gs}</a:gsLst>{shade}</a:gradFill>")
    }

    /// package fillline: `a:ln` with width, cap, compound type, alignment, solid / gradient fill,
    /// preset dash, join, head / tail type + size and the sketched-style extension.
    fn line(&self, line: Option<&Value>, mul: f64, default_visible: bool) -> String {
        use super::fillline as fl;
        let Some(l) = line.filter(|l| l.is_object()) else {
            return if default_visible { format!("<a:ln w=\"9525\"><a:solidFill>{}</a:solidFill></a:ln>", self.clr("theme:text", mul)) } else { String::new() };
        };
        let w = fd(l, "width", 0.0);
        if w <= 0.0 {
            return "<a:ln><a:noFill/></a:ln>".into();
        }
        let mut attrs = format!(" w=\"{}\"", emu(w).clamp(0, 20116800));
        if let Some(c) = s(l, "cap").and_then(fl::cap_to_ooxml) {
            let _ = write!(attrs, " cap=\"{c}\"");
        }
        let cmpd = fl::compound_to_ooxml(sd(l, "compound", "single"));
        if cmpd != "sng" {
            let _ = write!(attrs, " cmpd=\"{cmpd}\"");
        }
        if sd(l, "align", "ctr") == "in" {
            attrs.push_str(" algn=\"in\"");
        }
        let fill = match l.get("fill").filter(|f| sd(f, "type", "") == "gradient") {
            Some(g) => self.grad_fill(g, mul),
            None => format!("<a:solidFill>{}</a:solidFill>", self.clr(sd(l, "color", "theme:text"), mul)),
        };
        let dash = fl::dash_to_ooxml(sd(l, "dash", "solid"));
        let join = match sd(l, "join", "round") {
            "bevel" => "<a:bevel/>",
            "miter" => "<a:miter lim=\"800000\"/>",
            _ => "<a:round/>",
        };
        let end = |k: &str, wk: &str, lk: &str| -> String {
            let t = match sd(l, k, "none") {
                "arrow" => "arrow",
                "triangle" => "triangle",
                "stealth" => "stealth",
                "oval" | "circle" => "oval",
                "diamond" => "diamond",
                _ => return String::new(),
            };
            format!("<a:{}End type=\"{t}\" w=\"{}\" len=\"{}\"/>", k, fl::arrow_size(sd(l, wk, "med")), fl::arrow_size(sd(l, lk, "med")))
        };
        let sketch = match sd(l, "sketch", "none") {
            "none" => String::new(),
            k => {
                let seed = l.get("sketchSeed").and_then(|v| v.as_u64()).map(|v| v as u32).unwrap_or_else(|| fl::hash_seed(&l.to_string()));
                fl::sketch_ext(k, seed)
            }
        };
        format!("<a:ln{attrs}>{fill}<a:prstDash val=\"{dash}\"/>{join}{}{}{sketch}</a:ln>", end("head", "headW", "headLen"), end("tail", "tailW", "tailLen"))
    }

    fn effects(&self, el: &Value) -> String {
        let clr = |c: &str| self.clr(c, 1.0);
        let fx = ext::effect_lst(el, &clr);
        let d3 = ext::three_d(obj(el, "rot3d"), obj(el, "format3d"), &clr);
        if !fx.is_empty() || !d3.is_empty() {
            return format!("{fx}{d3}");
        }
        let mut s_ = String::new();
        if let Some(sh) = obj(el, "shadow") {
            let dx = fd(sh, "dx", 3.0);
            let dy = fd(sh, "dy", 3.0);
            let dist = (dx * dx + dy * dy).sqrt();
            let dir = (dy.atan2(dx).to_degrees().rem_euclid(360.0) * 60000.0).round() as i64 % 21600000;
            let _ = write!(
                s_,
                "<a:outerShdw blurRad=\"{}\" dist=\"{}\" dir=\"{dir}\" algn=\"ctr\" rotWithShape=\"0\">{}</a:outerShdw>",
                emu(fd(sh, "blur", 6.0).max(0.0)),
                emu(dist),
                self.clr(sd(sh, "color", "#00000066"), 1.0)
            );
        }
        if let Some(r) = obj(el, "reflection") {
            let op = fd(r, "opacity", 0.5).clamp(0.0, 1.0);
            let _ = write!(
                s_,
                "<a:reflection blurRad=\"6350\" stA=\"{}\" endA=\"300\" endPos=\"55000\" dist=\"{}\" dir=\"5400000\" sy=\"-100000\" algn=\"bl\" rotWithShape=\"0\"/>",
                (op * 100000.0).round() as i64,
                emu(fd(r, "gap", 0.0).max(0.0))
            );
        }
        if s_.is_empty() {
            s_
        } else {
            format!("<a:effectLst>{s_}</a:effectLst>")
        }
    }

    fn xfrm(&self, el: &Value, tag: &str) -> String {
        let rot = fd(el, "rot", 0.0).rem_euclid(360.0);
        let mut attrs = String::new();
        if rot.abs() > 1e-6 {
            let _ = write!(attrs, " rot=\"{}\"", ((rot * 60000.0).round() as i64) % 21600000);
        }
        if b(el, "flipH") {
            attrs.push_str(" flipH=\"1\"");
        }
        if b(el, "flipV") {
            attrs.push_str(" flipV=\"1\"");
        }
        format!(
            "<{tag}{attrs}><a:off x=\"{}\" y=\"{}\"/><a:ext cx=\"{}\" cy=\"{}\"/></{tag}>",
            emu(fd(el, "x", 0.0)),
            emu(fd(el, "y", 0.0)),
            emu(fd(el, "w", 0.0).max(0.0)),
            emu(fd(el, "h", 0.0).max(0.0))
        )
    }

    // ----------------------------------------------------------------------------- links

    fn hlink(&mut self, p: &mut Part, link: &Value) -> String {
        let (kind, url) = match link {
            Value::String(u) => ("url", u.clone()),
            Value::Object(_) => (sd(link, "kind", "url"), sd(link, "url", "").to_string()),
            _ => return String::new(),
        };
        // package extras: ScreenTip (tooltip), file links, custom shows
        let tip = s(link, "tip").filter(|t| !t.is_empty()).map(|t| format!(" tooltip=\"{}\"", esc(t))).unwrap_or_default();
        let action = |a: &str| format!("<a:hlinkClick r:id=\"\" action=\"ppaction://hlinkshowjump?jump={a}\"{tip}/>");
        match kind {
            "url" if !url.trim().is_empty() => {
                let rid = p.rels.add("hyperlink", url.trim(), true);
                format!("<a:hlinkClick r:id=\"{rid}\"{tip}/>")
            }
            "file" if s(link, "path").map(|x| !x.trim().is_empty()).unwrap_or(false) => {
                let path = sd(link, "path", "").trim().to_string();
                let target = if path.contains(":\\") || path.starts_with('/') || path.starts_with("\\\\") { file_uri(&path) } else { path.replace('\\', "/") };
                let rid = p.rels.add("hyperlink", &target, true);
                format!("<a:hlinkClick r:id=\"{rid}\"{tip}/>")
            }
            "customShow" => {
                let Some(i) = arr(self.doc, "customShows").iter().position(|c| s(c, "id") == s(link, "show")) else { return String::new() };
                let ret = if link.get("returnAfter").and_then(|v| v.as_bool()) == Some(false) { "" } else { "&amp;return=true" };
                format!("<a:hlinkClick r:id=\"\" action=\"ppaction://customshow?id={i}{ret}\"{tip}/>")
            }
            "slide" => {
                let Some(num) = s(link, "slide").and_then(|sid| self.slide_num.get(sid)).copied() else { return String::new() };
                let rid = p.rels.add("slide", &format!("slide{num}.xml"), false);
                format!("<a:hlinkClick r:id=\"{rid}\" action=\"ppaction://hlinksldjump\"{tip}/>")
            }
            "next" => action("nextslide"),
            "prev" => action("previousslide"),
            "first" => action("firstslide"),
            "last" => action("lastslide"),
            "end" => action("endshow"),
            _ => String::new(),
        }
    }

    // ----------------------------------------------------------------------------- text

    fn font_xml(font: &str) -> String {
        let f = font.trim();
        let (lt, ea, cs) = match f {
            "theme:heading" => ("+mj-lt".to_string(), "+mj-ea".to_string(), "+mj-cs".to_string()),
            "theme:body" => ("+mn-lt".to_string(), "+mn-ea".to_string(), "+mn-cs".to_string()),
            _ => {
                let first = f.split(',').next().unwrap_or("").trim().trim_matches(|c| c == '"' || c == '\'').to_string();
                if first.is_empty() {
                    return String::new();
                }
                (first.clone(), first.clone(), first)
            }
        };
        format!("<a:latin typeface=\"{}\"/><a:ea typeface=\"{}\"/><a:cs typeface=\"{}\"/>", esc(&lt), esc(&ea), esc(&cs))
    }

    fn rpr(&mut self, p: &mut Part, r: &Value, tag: &str, with_link: bool) -> String {
        let (xa, lang) = ext::run_attrs(r);
        let mut a = format!(" lang=\"{}\"", lang.as_deref().unwrap_or("en-US"));
        if let Some(sz) = f(r, "size").filter(|v| *v > 0.0) {
            let _ = write!(a, " sz=\"{}\"", ((sz * 100.0).round() as i64).clamp(100, 400000));
        }
        if b(r, "b") {
            a.push_str(" b=\"1\"");
        }
        if b(r, "i") {
            a.push_str(" i=\"1\"");
        }
        if let Some(u) = ext::underline(r) {
            let _ = write!(a, " u=\"{u}\"");
        }
        if let Some(st) = ext::strike(r) {
            let _ = write!(a, " strike=\"{st}\"");
        }
        a.push_str(&xa);
        if b(r, "caps") {
            a.push_str(" cap=\"all\"");
        }
        if let Some(sp) = f(r, "spacing").filter(|v| v.abs() > 1e-6) {
            let _ = write!(a, " spc=\"{}\"", (sp * 75.0).round() as i64);
        }
        match r.get("baseline") {
            Some(Value::String(x)) if x == "super" => a.push_str(" baseline=\"30000\""),
            Some(Value::String(x)) if x == "sub" => a.push_str(" baseline=\"-25000\""),
            Some(Value::Number(v)) if v.as_f64().unwrap_or(0.0) != 0.0 => {
                let _ = write!(a, " baseline=\"{}\"", (v.as_f64().unwrap_or(0.0) * 1000.0).round() as i64);
            }
            _ => {}
        }
        a.push_str(" dirty=\"0\"");
        let mut c = String::new();
        if let Some(o) = obj(r, "outline") {
            let _ = write!(c, "<a:ln w=\"{}\"><a:solidFill>{}</a:solidFill></a:ln>", emu(fd(o, "width", 1.0)), self.clr(sd(o, "color", "#000000"), 1.0));
        }
        let run_fill = obj(r, "fill").filter(|f| matches!(sd(f, "type", ""), "gradient"));
        if let Some(fl) = run_fill {
            let mut tmp = Part::new(p.layout);
            let x = self.fill(&mut tmp, Some(fl), 1.0);
            c.push_str(&x);
        } else if let Some(col) = s(r, "color").filter(|c| !c.is_empty()) {
            let _ = write!(c, "<a:solidFill>{}</a:solidFill>", self.clr(col, 1.0));
        }
        let mut rfx = String::new();
        if let Some(g) = obj(r, "glow") {
            let _ = write!(rfx, "<a:glow rad=\"{}\">{}</a:glow>", emu(fd(g, "size", 6.0).max(0.0)), self.clr(sd(g, "color", "#ffc00099"), 1.0));
        }
        match r.get("shadow") {
            Some(sh @ Value::Object(_)) => {
                let (dx, dy) = (fd(sh, "dx", 2.0), fd(sh, "dy", 2.0));
                let tag = if sd(sh, "kind", "outer") == "inner" { "innerShdw" } else { "outerShdw" };
                let _ = write!(rfx, "<a:{tag} blurRad=\"{}\" dist=\"{}\" dir=\"{}\">{}</a:{tag}>", emu(fd(sh, "blur", 3.0).max(0.0)), emu((dx * dx + dy * dy).sqrt()), ((dy.atan2(dx).to_degrees().rem_euclid(360.0)) * 60000.0).round() as i64 % 21600000, self.clr(sd(sh, "color", "#00000073"), 1.0));
            }
            Some(Value::Bool(true)) => rfx.push_str("<a:outerShdw blurRad=\"38100\" dist=\"19050\" dir=\"5400000\" algn=\"tl\" rotWithShape=\"0\"><a:srgbClr val=\"000000\"><a:alpha val=\"45000\"/></a:srgbClr></a:outerShdw>"),
            _ => {}
        }
        if !rfx.is_empty() {
            let _ = write!(c, "<a:effectLst>{rfx}</a:effectLst>");
        }
        if let Some(h) = s(r, "highlight").filter(|c| !c.is_empty()) {
            let _ = write!(c, "<a:highlight>{}</a:highlight>", self.clr_solid(h));
        }
        if let Some(uc) = s(r, "uColor").filter(|c| !c.is_empty()) {
            let _ = write!(c, "<a:uFill><a:solidFill>{}</a:solidFill></a:uFill>", self.clr(uc, 1.0));
        }
        if let Some(fnt) = s(r, "font") {
            c.push_str(&Self::font_xml(fnt));
        }
        if with_link {
            if let Some(l) = r.get("link").filter(|l| !l.is_null()) {
                let h = self.hlink(p, l);
                c.push_str(&h);
            }
        }
        if c.is_empty() {
            format!("<{tag}{a}/>")
        } else {
            format!("<{tag}{a}>{c}</{tag}>")
        }
    }

    fn paragraph(&mut self, p: &mut Part, para: &Value) -> String {
        let level = fd(para, "level", 0.0).clamp(0.0, 8.0) as i64;
        let bullet = obj(para, "bullet");
        let base = level * 457200;
        let (mar, ind) = if bullet.is_some() { (base + 342900, -342900) } else { (base, 0) };
        let mar = f(para, "marL").map(|v| emu(v.max(0.0))).unwrap_or(mar);
        let ind = f(para, "indent").map(emu).unwrap_or(ind);
        let algn = match sd(para, "align", "left") {
            "center" => "ctr",
            "right" => "r",
            "justify" => "just",
            _ => "l",
        };
        let mut pa = format!(" marL=\"{mar}\" indent=\"{ind}\"");
        if level > 0 {
            let _ = write!(pa, " lvl=\"{level}\"");
        }
        let _ = write!(pa, " algn=\"{algn}\"");
        let mut pc = String::new();
        if let Some(le) = f(para, "lineExact").filter(|v| *v > 0.0) {
            let _ = write!(pc, "<a:lnSpc><a:spcPts val=\"{}\"/></a:lnSpc>", (le * 100.0).round() as i64);
        } else if let Some(lh) = f(para, "lineHeight").filter(|v| *v > 0.0) {
            let _ = write!(pc, "<a:lnSpc><a:spcPct val=\"{}\"/></a:lnSpc>", ((lh / 1.2) * 100000.0).round() as i64);
        }
        let bu_extra = |bu: &Value, this: &Self| -> String {
            let mut x = String::new();
            if let Some(c) = s(bu, "color").or_else(|| s(para, "bulletColor")) {
                let _ = write!(x, "<a:buClr>{}</a:buClr>", this.clr(c, 1.0));
            }
            if let Some(sz) = f(bu, "size").filter(|v| *v > 0.0 && (*v - 100.0).abs() > 0.01) {
                let _ = write!(x, "<a:buSzPct val=\"{}\"/>", (sz * 1000.0).round().clamp(25000.0, 400000.0) as i64);
            }
            x
        };
        let _ = write!(pc, "<a:spcBef><a:spcPts val=\"{}\"/></a:spcBef>", ((fd(para, "spaceBefore", 0.0).max(0.0)) * 100.0).round() as i64);
        let _ = write!(pc, "<a:spcAft><a:spcPts val=\"{}\"/></a:spcAft>", ((fd(para, "spaceAfter", 0.0).max(0.0)) * 100.0).round() as i64);
        match bullet {
            Some(bu) if sd(bu, "type", "char") == "num" => {
                pc.push_str(&bu_extra(bu, self));
                let ty = match sd(bu, "style", "1.") {
                    "1)" => "arabicParenR",
                    "(1)" => "arabicParenBoth",
                    "a." => "alphaLcPeriod",
                    "A." => "alphaUcPeriod",
                    "i." => "romanLcPeriod",
                    "I." => "romanUcPeriod",
                    _ => "arabicPeriod",
                };
                let start = fd(bu, "start", 1.0).round().max(1.0) as i64;
                let sa = if start != 1 { format!(" startAt=\"{start}\"") } else { String::new() };
                let _ = write!(pc, "<a:buFont typeface=\"+mj-lt\"/><a:buAutoNum type=\"{ty}\"{sa}/>");
            }
            Some(bu) => {
                pc.push_str(&bu_extra(bu, self));
                let ch = s(bu, "char").filter(|c| !c.is_empty()).unwrap_or("•");
                let ch: String = ch.chars().take(1).collect();
                let _ = write!(pc, "<a:buFont typeface=\"Arial\"/><a:buChar char=\"{}\"/>", esc(&ch));
            }
            None => pc.push_str("<a:buNone/>"),
        }
        pc.push_str(&ext::tabs_xml(para));
        let mut s_ = format!("<a:p><a:pPr{pa}>{pc}</a:pPr>");
        let runs = arr(para, "runs");
        for r in runs {
            let text = sd(r, "text", "");
            if text.is_empty() {
                continue;
            }
            // package textmore: fields (date / slide number) and inline equations are one run each
            if let Some(x) = self.atom_run(p, r, text) {
                s_.push_str(&x);
                continue;
            }
            let rp = self.rpr(p, r, "a:rPr", true);
            let parts: Vec<&str> = text.split(|c| c == '\n' || c == '\u{000B}').collect();
            for (i, seg) in parts.iter().enumerate() {
                if i > 0 {
                    let br = self.rpr(p, r, "a:rPr", false);
                    let _ = write!(s_, "<a:br>{br}</a:br>");
                }
                if !seg.is_empty() {
                    let _ = write!(s_, "<a:r>{rp}<a:t>{}</a:t></a:r>", esc(seg));
                }
            }
        }
        let first = runs.first().cloned().unwrap_or(Value::Null);
        let end = self.rpr(p, &first, "a:endParaRPr", false);
        s_.push_str(&end);
        s_.push_str("</a:p>");
        s_
    }

    /// package textmore: a field run (`a:fld` datetime1…13 / slidenum) or an inline equation
    /// (`a14:m` in `mc:AlternateContent`, the linear text as the fallback run). None = an ordinary run.
    fn atom_run(&mut self, p: &mut Part, r: &Value, text: &str) -> Option<String> {
        if let Some(f) = obj(r, "field") {
            let ty = match sd(f, "kind", "") {
                "slidenum" => "slidenum".to_string(),
                "datetime" => {
                    let fm = sd(f, "format", "datetime1");
                    if fm.starts_with("datetime") && fm[8..].parse::<u32>().map(|n| (1..=13).contains(&n)).unwrap_or(false) { fm.to_string() } else { "datetime1".to_string() }
                }
                _ => return None,
            };
            let mut rr = r.clone();
            if let (Some(lang), Some(o)) = (s(f, "lang"), rr.as_object_mut()) {
                o.entry("lang").or_insert(Value::String(lang.to_string()));
            }
            let rp = self.rpr(p, &rr, "a:rPr", true);
            return Some(format!("<a:fld id=\"{}\" type=\"{ty}\">{rp}<a:t>{}</a:t></a:fld>", Self::guid(&format!("{ty}-{text}-{}", p.rels.xml().len())), esc(text)));
        }
        if let Some(m) = obj(r, "math") {
            let omml = s(m, "omml").filter(|o| o.contains("m:oMath"))?;
            // an inline equation is an m:oMath (not a paragraph-level m:oMathPara)
            let inner = match (omml.find("<m:oMath>"), omml.rfind("</m:oMath>")) {
                (Some(a), Some(b)) => format!("<m:oMath xmlns:m=\"http://schemas.openxmlformats.org/officeDocument/2006/math\">{}</m:oMath>", &omml[a + 9..b]),
                _ => omml.to_string(),
            };
            let rp = self.rpr(p, r, "a:rPr", false);
            return Some(format!(
                "<mc:AlternateContent xmlns:mc=\"{NS_MC}\"><mc:Choice xmlns:a14=\"http://schemas.microsoft.com/office/drawing/2010/main\" Requires=\"a14\"><a14:m>{inner}</a14:m></mc:Choice><mc:Fallback><a:r>{rp}<a:t>{}</a:t></a:r></mc:Fallback></mc:AlternateContent>",
                esc(text)
            ));
        }
        None
    }

    /// `kind`: 0 shape, 1 text box, 2 table cell.
    fn txbody(&mut self, p: &mut Part, tb: &Value, tag: &str, kind: u8) -> String {
        let mut paras = String::new();
        for para in arr(tb, "paragraphs") {
            let x = self.paragraph(p, para);
            paras.push_str(&x);
        }
        if paras.is_empty() {
            paras.push_str("<a:p><a:endParaRPr lang=\"en-US\" dirty=\"0\"/></a:p>");
        }
        let body_pr = if kind == 2 {
            "<a:bodyPr/>".to_string()
        } else {
            let ins = tb.get("inset").cloned().unwrap_or(Value::Null);
            let anchor = match sd(tb, "vAlign", if kind == 0 { "middle" } else { "top" }) {
                "middle" => "ctr",
                "bottom" => "b",
                _ => "t",
            };
            let wrap = if tb.get("wrap").and_then(|w| w.as_bool()) == Some(false) { "none" } else { "square" };
            let cols = fd(tb, "columns", 1.0).round().clamp(1.0, 16.0) as i64;
            let col_attr = if cols > 1 { format!(" numCol=\"{cols}\" spcCol=\"{}\"", emu(fd(tb, "colGap", 18.0).max(0.0))) } else { String::new() };
            let col_attr = match ext::body_vert(tb) {
                Some(v) => format!("{col_attr} vert=\"{v}\""),
                None => col_attr,
            };
            let clr = |c: &str| self.clr(c, 1.0);
            let warp = ext::warp_xml(tb);
            let d3 = ext::three_d(obj(tb, "rot3d"), obj(tb, "format3d"), &clr);
            let fit = match sd(tb, "autofit", "none") {
                "shrink" => "<a:normAutofit/>",
                "resize" => "<a:spAutoFit/>",
                _ => "<a:noAutofit/>",
            };
            format!(
                "<a:bodyPr wrap=\"{wrap}\" lIns=\"{}\" tIns=\"{}\" rIns=\"{}\" bIns=\"{}\"{col_attr} rtlCol=\"0\" anchor=\"{anchor}\">{warp}{fit}{d3}</a:bodyPr>",
                emu(fd(&ins, "l", 9.6).max(0.0)),
                emu(fd(&ins, "t", 4.8).max(0.0)),
                emu(fd(&ins, "r", 9.6).max(0.0)),
                emu(fd(&ins, "b", 4.8).max(0.0))
            )
        };
        format!("<{tag}>{body_pr}<a:lstStyle/>{paras}</{tag}>")
    }

    // ----------------------------------------------------------------------------- elements

    fn cnvpr(&mut self, p: &mut Part, el: &Value, id: u32, default_name: &str, descr: Option<&str>, extra: &str) -> String {
        let name = s(el, "name").filter(|x| !x.trim().is_empty()).map(|x| x.to_string()).unwrap_or_else(|| format!("{default_name} {}", id.saturating_sub(1)));
        let mut a = format!(" id=\"{id}\" name=\"{}\"", esc(&name));
        let alt = obj(el, "alt").and_then(|x| s(x, "text")).filter(|t| !t.is_empty());
        if let Some(d) = descr.or(alt) {
            let _ = write!(a, " descr=\"{}\"", esc(d));
        }
        if b(el, "hidden") {
            a.push_str(" hidden=\"1\"");
        }
        let mut c = String::from(extra);
        if c.is_empty() {
            if let Some(l) = el.get("link").filter(|l| !l.is_null()) {
                c = self.hlink(p, l);
            }
        }
        // a16:creationId (modern comments anchor to it) + decorative flag
        let mut ext = String::new();
        if let Some(eid) = s(el, "id") {
            ext.push_str(&format!("<a:ext uri=\"{{FF2B5EF4-FFF2-40B4-BE49-F238E27FC236}}\"><a16:creationId xmlns:a16=\"http://schemas.microsoft.com/office/drawing/2014/main\" id=\"{}\"/></a:ext>", Self::guid(&format!("cid:{eid}"))));
        }
        if obj(el, "alt").map(|x| b(x, "decorative")).unwrap_or(false) {
            ext.push_str("<a:ext uri=\"{C183D7F6-B498-43B3-948B-1728B52AA6E4}\"><adec:decorative xmlns:adec=\"http://schemas.microsoft.com/office/drawing/2017/decorative\" val=\"1\"/></a:ext>");
        }
        if !ext.is_empty() {
            c.push_str(&format!("<a:extLst>{ext}</a:extLst>"));
        }
        if c.is_empty() {
            format!("<p:cNvPr{a}/>")
        } else {
            format!("<p:cNvPr{a}>{c}</p:cNvPr>")
        }
    }

    fn element(&mut self, p: &mut Part, el: &Value, out: &mut String) {
        let start = out.len();
        self.element_inner(p, el, out);
        if out.len() == start {
            return;
        }
        // package designfile: the grayscale setting (`bwMode`, ST_BlackWhiteMode) on the shape properties
        if let Some(bw) = s(el, "bwMode").filter(|m| matches!(*m, "clr" | "gray" | "ltGray" | "invGray" | "grayWhite" | "blackGray" | "blackWhite" | "black" | "white" | "hidden")) {
            if let Some(i) = out[start..].find("<p:spPr>") {
                out.replace_range(start + i..start + i + 8, &format!("<p:spPr bwMode=\"{bw}\">"));
            }
        }
        // fidelity stash (ignored by other programs) in this element's own nvPr
        let st = ext::stash_xml(&ext::element_stash(el));
        let tail = &out[start..];
        let a = tail.find("<p:nvPr/>");
        let b_ = tail.find("</p:nvPr>");
        match (a, b_) {
            (Some(i), j) if j.map(|j| i < j).unwrap_or(true) => {
                out.replace_range(start + i..start + i + 9, &format!("<p:nvPr><p:extLst>{st}</p:extLst></p:nvPr>"));
            }
            (_, Some(j)) => {
                let before = &out[start..start + j];
                if before.ends_with("</p:extLst>") {
                    out.insert_str(start + j - "</p:extLst>".len(), &st);
                } else {
                    out.insert_str(start + j, &format!("<p:extLst>{st}</p:extLst>"));
                }
            }
            _ => {}
        }
    }

    fn element_inner(&mut self, p: &mut Part, el: &Value, out: &mut String) {
        let Some(id) = s(el, "id").and_then(|i| p.ids.get(i)).copied() else { return };
        let op = fd(el, "opacity", 1.0).clamp(0.0, 1.0);
        let locked = b(el, "locked");
        match sd(el, "type", "") {
            "equation" => self.equation(p, el, id, out),
            "icon" if el.get("_iconSvg").and_then(|v| v.as_str()).is_some() => self.icon_pic(p, el, id, out),
            "zoom" => self.zoom(p, el, id, out),
            "model3d" => self.model3d(p, el, id, out),
            "camera" | "video3d" => self.poster_pic(p, el, id, out),
            "attachment" => self.ole_attachment(p, el, id, out), // package dnd
            "ink" => self.ink(p, el, id, out),                   // package draw
            "shape" | "text" | "freeform" | "icon" => self.sp(p, el, id, op, locked, out),
            "line" => {
                let mut cx = String::new();
                if let Some(conn) = obj(el, "connector") {
                    for (k, tag) in [("from", "a:stCxn"), ("to", "a:endCxn")] {
                        if let Some(end) = obj(conn, k) {
                            if let Some(tid) = s(end, "id").and_then(|t| p.ids.get(t)) {
                                let site = match end.get("site") {
                                    Some(Value::Number(v)) => v.as_f64().unwrap_or(0.0).max(0.0) as i64,
                                    Some(Value::String(x)) => match x.as_str() {
                                        "top" | "t" => 0,
                                        "left" | "l" => 1,
                                        "bottom" | "b" => 2,
                                        "right" | "r" => 3,
                                        o => o.parse().unwrap_or(0),
                                    },
                                    _ => 0,
                                };
                                let _ = write!(cx, "<{tag} id=\"{tid}\" idx=\"{site}\"/>");
                            }
                        }
                    }
                }
                let prst = match obj(el, "connector").map(|c| sd(c, "kind", "straight")) {
                    Some("elbow") => "bentConnector3",
                    Some("curved") => "curvedConnector3",
                    _ => if obj(el, "connector").is_some() { "straightConnector1" } else { "line" },
                };
                let locks = if locked { "<a:cxnSpLocks noMove=\"1\" noResize=\"1\" noRot=\"1\"/>" } else { "" };
                let cnv = self.cnvpr(p, el, id, "Line", None, "");
                let ln = self.line(el.get("line"), op, true);
                let ln = if ln.is_empty() { "<a:ln><a:noFill/></a:ln>".to_string() } else { ln };
                let _ = write!(
                    out,
                    "<p:cxnSp><p:nvCxnSpPr>{cnv}<p:cNvCxnSpPr>{locks}{cx}</p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr>{}<a:prstGeom prst=\"{prst}\"><a:avLst/></a:prstGeom>{ln}{}</p:spPr></p:cxnSp>",
                    self.xfrm(el, "a:xfrm"),
                    self.effects(el)
                );
            }
            "image" => self.pic(p, el, id, op, locked, out),
            "media" => self.media_el(p, el, id, out),
            "onlineVideo" => self.online_video(p, el, id, out),   // package extras
            "table" => self.table(p, el, id, out),
            "worksheet" => self.worksheet_ole(p, el, id, out), // package tables
            "chart" => self.chart(p, el, id, out),
            "group" if self.diagram_kind(el).is_some() && self.native_diagram => self.diagram(p, el, id, out),
            "group" => {
                let sa = if s(el, "name").map(|n| n.starts_with("Diagram")).unwrap_or(false) || el.get("diagram").map(|v| v.is_object()).unwrap_or(false) { Some("myspeech:diagram") } else { None };
                let cnv = self.cnvpr(p, el, id, "Group", sa, "");
                let x = emu(fd(el, "x", 0.0));
                let y = emu(fd(el, "y", 0.0));
                let w = emu(fd(el, "w", 0.0).max(0.0));
                let h = emu(fd(el, "h", 0.0).max(0.0));
                let rot = fd(el, "rot", 0.0).rem_euclid(360.0);
                let mut attrs = String::new();
                if rot.abs() > 1e-6 {
                    let _ = write!(attrs, " rot=\"{}\"", ((rot * 60000.0).round() as i64) % 21600000);
                }
                if b(el, "flipH") {
                    attrs.push_str(" flipH=\"1\"");
                }
                if b(el, "flipV") {
                    attrs.push_str(" flipV=\"1\"");
                }
                let locks = if locked { "<a:grpSpLocks noMove=\"1\" noResize=\"1\" noRot=\"1\"/>" } else { "" };
                let _ = write!(
                    out,
                    "<p:grpSp><p:nvGrpSpPr>{cnv}<p:cNvGrpSpPr>{locks}</p:cNvGrpSpPr><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm{attrs}><a:off x=\"{x}\" y=\"{y}\"/><a:ext cx=\"{w}\" cy=\"{h}\"/><a:chOff x=\"{x}\" y=\"{y}\"/><a:chExt cx=\"{w}\" cy=\"{h}\"/></a:xfrm></p:grpSpPr>"
                );
                for c in arr(el, "children") {
                    self.element(p, c, out);
                }
                out.push_str("</p:grpSp>");
            }
            _ => self.poster_pic(p, el, id, out),
        }
    }

    /// diagram graphic kinds written as native diagrams (the others stay groups).
    fn diagram_kind(&self, el: &Value) -> Option<&'static str> {
        let k = el.get("diagram").and_then(|x| s(x, "kind")).map(|k| k.to_string()).or_else(|| s(el, "name").and_then(|n| n.strip_prefix("Diagram ")).map(|k| k.to_string()))?;
        Some(match k.as_str() {
            "list" => "list",
            "process" => "process",
            "cycle" => "cycle",
            "hierarchy" => "hierarchy",
            _ => return None,
        })
    }

    /// Native diagram graphics: data model, layout / style / colour parts and the drawing (the group's
    /// shapes, so readers show exactly what the app drew).
    fn diagram(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        // hierarchy: a reference reader rejected our hierarchy layout definition (it fell back to its own
        // list layout and hid the child nodes), so a hierarchy goes out as a flat list of all
        // boxes; the app's own structure comes back through the fidelity stash
        let kind = match self.diagram_kind(el).unwrap_or("list") {
            "hierarchy" if !self.native_hierarchy => "list",
            k => k,
        };
        // package limits: a hierarchy with assistants uses the Organization Chart layout (assistant branch)
        let has_asst = kind == "hierarchy" && el.pointer("/diagram/assist").and_then(|v| v.as_array()).map(|a| a.iter().any(|v| v.as_u64().map(|i| i > 0).unwrap_or(false))).unwrap_or(false);
        let layout_kind = if has_asst { "orgChart" } else { kind };
        let (lo, cat) = super::dgmdefs::layout_id(layout_kind);
        // texts: diagram.items, else the shapes' texts in order
        let mut items: Vec<String> = el.get("diagram").map(|x| arr(x, "items").iter().filter_map(|v| v.as_str().map(|t| t.to_string())).collect()).unwrap_or_default();
        if items.is_empty() {
            for c in arr(el, "children") {
                if let Some(tb) = c.get("text").filter(|t| t.is_object()) {
                    let t: String = arr(tb, "paragraphs").iter().map(|p| arr(p, "runs").iter().map(|r| sd(r, "text", "")).collect::<String>()).collect::<Vec<_>>().join("\n");
                    if !t.trim().is_empty() {
                        items.push(t);
                    }
                }
            }
        }
        if items.is_empty() {
            items.push(String::new());
        }
        self.diagram_n += 1;
        let n = self.diagram_n;
        let g = |k: &str| Self::guid(&format!("dgm{n}:{k}"));
        let doc = g("doc");
        let tx = |t: &str| {
            let ps: String = t.split('\n').map(|l| format!("<a:p><a:r><a:rPr lang=\"en-US\"/><a:t>{}</a:t></a:r></a:p>", esc(l))).collect();
            format!("<dgm:t><a:bodyPr/><a:lstStyle/>{ps}</dgm:t>")
        };
        let empty_t = "<dgm:t><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang=\"en-US\"/></a:p></dgm:t>";
        let mut pts = format!("<dgm:pt modelId=\"{doc}\" type=\"doc\"><dgm:prSet loTypeId=\"urn:microsoft.com/office/officeart/2005/8/layout/{lo}\" loCatId=\"{cat}\" qsTypeId=\"urn:microsoft.com/office/officeart/2005/8/quickstyle/simple1\" qsCatId=\"simple\" csTypeId=\"urn:microsoft.com/office/officeart/2005/8/colors/accent1_2\" csCatId=\"accent1\"/><dgm:spPr/>{empty_t}</dgm:pt>");
        let mut cxns = String::new();
        let mut node_ids: Vec<String> = Vec::new();
        // package extras: diagram.levels (one per item, 0 = top) give the data model's tree;
        // without them a hierarchy hangs every item under the first, other kinds are flat
        let levels: Vec<usize> = el.get("diagram").map(|x| arr(x, "levels").iter().map(|v| v.as_f64().unwrap_or(0.0).max(0.0) as usize).collect()).unwrap_or_default();
        let leveled = levels.len() == items.len() && levels.iter().any(|&l| l > 0);
        let mut stack: Vec<(usize, String)> = Vec::new();   // (level, model id) of the open parents
        let mut child_count: HashMap<String, usize> = HashMap::new();
        let mut drawn: Vec<usize> = Vec::new();   // items that have their own shape in the drawing (in order)
        for (i, t) in items.iter().enumerate() {
            let nid = g(&format!("n{i}"));
            let (cid, par, sib) = (g(&format!("c{i}")), g(&format!("p{i}")), g(&format!("s{i}")));
            // package limits: hierarchy assistants are `asst` points (readers place them beside the parent)
            let asst = if kind == "hierarchy" && i > 0 && el.pointer("/diagram/assist").and_then(|v| v.as_array()).map(|a| a.iter().any(|v| v.as_u64() == Some(i as u64))).unwrap_or(false) { " type=\"asst\"" } else { "" };
            let _ = write!(pts, "<dgm:pt modelId=\"{nid}\"{asst}><dgm:prSet phldrT=\"[Text]\"/><dgm:spPr/>{}</dgm:pt>", tx(t));
            let _ = write!(pts, "<dgm:pt modelId=\"{par}\" type=\"parTrans\" cxnId=\"{cid}\"><dgm:prSet/><dgm:spPr/>{empty_t}</dgm:pt><dgm:pt modelId=\"{sib}\" type=\"sibTrans\" cxnId=\"{cid}\"><dgm:prSet/><dgm:spPr/>{empty_t}</dgm:pt>");
            let src = if leveled {
                let lv = levels[i];
                while stack.last().map(|(l, _)| *l >= lv).unwrap_or(false) {
                    stack.pop();
                }
                let src = stack.last().map(|(_, id)| id.clone()).unwrap_or_else(|| doc.clone());
                stack.push((lv, nid.clone()));
                if lv == 0 || kind == "hierarchy" {
                    drawn.push(i);
                }
                src
            } else {
                drawn.push(i);
                // hierarchy: the first item is the root, the others its children
                if kind == "hierarchy" && i > 0 { node_ids[0].clone() } else { doc.clone() }
            };
            let ord = { let c = child_count.entry(src.clone()).or_insert(0); *c += 1; *c - 1 };
            let _ = write!(cxns, "<dgm:cxn modelId=\"{cid}\" srcId=\"{src}\" destId=\"{nid}\" srcOrd=\"{ord}\" destOrd=\"0\" parTransId=\"{par}\" sibTransId=\"{sib}\"/>");
            node_ids.push(nid);
        }
        let shape_ids: Vec<String> = drawn.iter().map(|&i| node_ids[i].clone()).collect();
        // drawing part: the group's shapes relative to the frame, in the dsp namespace
        let (fx, fy) = (fd(el, "x", 0.0), fd(el, "y", 0.0));
        let mut kids = String::new();
        let mut dp = Part::new(p.layout);
        dp.up = "../";
        let moved: Vec<Value> = arr(el, "children").iter().map(|c| {
            let mut c = c.clone();
            c["x"] = serde_json::json!(fd(&c, "x", 0.0) - fx);
            c["y"] = serde_json::json!(fd(&c, "y", 0.0) - fy);
            c
        }).collect();
        dp.assign(&moved);
        let mut shape_n = 0usize;
        for (i, c) in moved.iter().enumerate() {
            let mut x = String::new();
            self.element_inner(&mut dp, c, &mut x);
            if !x.starts_with("<p:sp>") {
                continue; // the drawing part holds shapes only (connectors stay in the layout)
            }
            let mid = if leveled { shape_ids.get(shape_n).cloned() } else { node_ids.get(i).cloned() }.unwrap_or_else(|| g(&format!("x{i}")));
            shape_n += 1;
            let x = x.replace("<p:sp>", &format!("<p:sp modelId=\"{mid}\">")).replace("<p:", "<dsp:").replace("</p:", "</dsp:").replace("<dsp:nvPr/>", "").replace("<dsp:nvPr></dsp:nvPr>", "");
            kids.push_str(&x);
        }
        let drawing = format!("{XML_HEAD}<dsp:drawing xmlns:dgm=\"http://schemas.openxmlformats.org/drawingml/2006/diagram\" xmlns:dsp=\"http://schemas.microsoft.com/office/drawing/2008/diagram\" xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\"><dsp:spTree><dsp:nvGrpSpPr><dsp:cNvPr id=\"0\" name=\"\"/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>{kids}</dsp:spTree></dsp:drawing>");
        let dr_name = format!("diagrams/drawing{n}.xml");
        self.add(&format!("ppt/{dr_name}"), drawing.into_bytes(), Some("application/vnd.ms-office.drawingml.diagramDrawing+xml"));
        if !dp.rels.items.is_empty() {
            self.add(&format!("ppt/diagrams/_rels/drawing{n}.xml.rels"), dp.rels.xml().into_bytes(), None);
        }
        let dr_rid = p.rels.add("http://schemas.microsoft.com/office/2007/relationships/diagramDrawing", &format!("../{dr_name}"), false);
        let data = format!("{XML_HEAD}<dgm:dataModel xmlns:dgm=\"http://schemas.openxmlformats.org/drawingml/2006/diagram\" xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\"><dgm:ptLst>{pts}</dgm:ptLst><dgm:cxnLst>{cxns}</dgm:cxnLst><dgm:bg/><dgm:whole/><dgm:extLst><a:ext uri=\"http://schemas.microsoft.com/office/drawing/2008/diagram\"><dsp:dataModelExt xmlns:dsp=\"http://schemas.microsoft.com/office/drawing/2008/diagram\" relId=\"{dr_rid}\" minVer=\"http://schemas.openxmlformats.org/drawingml/2006/diagram\"/></a:ext></dgm:extLst></dgm:dataModel>");
        let layout = super::dgmdefs::layout_def(layout_kind);
        let qs = super::dgmdefs::style_def();
        let cs = super::dgmdefs::colors_def();
        self.add(&format!("ppt/diagrams/data{n}.xml"), data.into_bytes(), Some("application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml"));
        self.add(&format!("ppt/diagrams/layout{n}.xml"), layout.into_bytes(), Some("application/vnd.openxmlformats-officedocument.drawingml.diagramLayout+xml"));
        self.add(&format!("ppt/diagrams/quickStyle{n}.xml"), qs.into_bytes(), Some("application/vnd.openxmlformats-officedocument.drawingml.diagramStyle+xml"));
        self.add(&format!("ppt/diagrams/colors{n}.xml"), cs.into_bytes(), Some("application/vnd.openxmlformats-officedocument.drawingml.diagramColors+xml"));
        let dm = p.rels.add("diagramData", &format!("../diagrams/data{n}.xml"), false);
        let lo_r = p.rels.add("diagramLayout", &format!("../diagrams/layout{n}.xml"), false);
        let qs_r = p.rels.add("diagramQuickStyle", &format!("../diagrams/quickStyle{n}.xml"), false);
        let cs_r = p.rels.add("diagramColors", &format!("../diagrams/colors{n}.xml"), false);
        let cnv = self.cnvpr(p, el, id, "Diagram", None, "");
        let _ = write!(
            out,
            "<p:graphicFrame><p:nvGraphicFramePr>{cnv}<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>{}<a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/diagram\"><dgm:relIds xmlns:dgm=\"http://schemas.openxmlformats.org/drawingml/2006/diagram\" r:dm=\"{dm}\" r:lo=\"{lo_r}\" r:qs=\"{qs_r}\" r:cs=\"{cs_r}\"/></a:graphicData></a:graphic></p:graphicFrame>",
            self.xfrm(el, "p:xfrm")
        );
    }

    /// An icon as PPTX files store icons: a picture with the SVG (`asvg:svgBlip`) and a PNG
    /// fallback (both made by the page, `formats.forExport`); descr keeps name and colour.
    fn icon_pic(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        let svg = sd(el, "_iconSvg", "").as_bytes().to_vec();
        let png = s(el, "_iconPng").map(crate::offcrypto::b64_decode).filter(|b| b.starts_with(&[0x89, b'P', b'N', b'G']));
        let mut add = |this: &mut Self, ext: &str, ct: &str, data: Vec<u8>| -> String {
            this.defaults.entry(ext.into()).or_insert(ct.into());
            this.media_n += 1;
            let rel = format!("media/media{}.{ext}", this.media_n);
            this.files.push((format!("ppt/{rel}"), data));
            p.rels.add("image", &format!("{}{rel}", p.up), false)
        };
        let svg_rid = add(self, "svg", "image/svg+xml", svg);
        let blip_rid = match png {
            Some(b) => add(self, "png", "image/png", b),
            None => svg_rid.clone(),
        };
        let descr = format!("myspeech:icon:{}:{}", sd(el, "icon", "star"), sd(el, "color", "theme:accent1"));
        let cnv = self.cnvpr(p, el, id, "Graphic", Some(&descr), "");
        let op = fd(el, "opacity", 1.0).clamp(0.0, 1.0);
        let alpha = if op < 0.9995 { format!("<a:alphaModFix amt=\"{}\"/>", (op * 100000.0).round() as i64) } else { String::new() };
        let _ = write!(
            out,
            "<p:pic><p:nvPicPr>{cnv}<p:cNvPicPr><a:picLocks noChangeAspect=\"1\"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed=\"{blip_rid}\">{alpha}<a:extLst><a:ext uri=\"{{96DAC541-7B7A-43D3-8B79-37D633B846F1}}\"><asvg:svgBlip xmlns:asvg=\"http://schemas.microsoft.com/office/drawing/2016/SVG/main\" r:embed=\"{svg_rid}\"/></a:ext></a:extLst></a:blip><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic>",
            self.xfrm(el, "a:xfrm")
        );
    }

    /// package draw: ink as PPTX files carry it — `p14:contentPart` (InkML part) in the Choice, a
    /// picture of the strokes in the Fallback (`_inkPng` from the page, else drawn here).
    fn ink(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        let theme = |c: &str| -> String {
            match c.strip_prefix("theme:") {
                Some(n) => format!("#{}", self.theme_hex(n, "000000")),
                None => parse_hex_color(c).map(|(h, _)| format!("#{h}")).unwrap_or_else(|| "#000000".into()),
            }
        };
        let strokes = super::ink::strokes_of(el, &theme);
        if strokes.is_empty() {
            return;
        }
        // Readers fit the bounds of the trace points (not of the drawn lines) into the content
        // part's frame: the frame is the points' bounds, kept where it is on the slide through the
        // element's rotation / flips. The Fallback picture shows the whole element box.
        let (x0, y0, x1, y1) = super::ink::point_box(&strokes);
        let (w, h) = (fd(el, "w", 1.0), fd(el, "h", 1.0));
        let (bw, bh) = (x1 - x0, y1 - y0);
        let (mut dx, mut dy) = (x0 + bw / 2.0 - w / 2.0, y0 + bh / 2.0 - h / 2.0);
        if b(el, "flipH") {
            dx = -dx;
        }
        if b(el, "flipV") {
            dy = -dy;
        }
        let a = fd(el, "rot", 0.0).to_radians();
        let (cx, cy) = (fd(el, "x", 0.0) + w / 2.0 + dx * a.cos() - dy * a.sin(), fd(el, "y", 0.0) + h / 2.0 + dx * a.sin() + dy * a.cos());
        let mut frame = el.clone();
        frame["x"] = serde_json::json!(cx - bw / 2.0);
        frame["y"] = serde_json::json!(cy - bh / 2.0);
        frame["w"] = serde_json::json!(bw);
        frame["h"] = serde_json::json!(bh);
        let n = self.files.iter().filter(|(f, _)| f.starts_with("ppt/ink/")).count() + 1;
        let part = format!("ink/ink{n}.xml");
        self.add(&format!("ppt/{part}"), format!("{XML_HEAD}{}", super::ink::inkml(&strokes, cx - bw / 2.0 - x0, cy - bh / 2.0 - y0)).into_bytes(), Some(super::ink::CT_INK));
        let ink_rid = p.rels.add(super::ink::RT_INK, &format!("{}{part}", p.up), false);
        let png = s(el, "_inkPng").map(crate::offcrypto::b64_decode).filter(|b| b.starts_with(&[0x89, b'P', b'N', b'G'])).unwrap_or_else(|| super::ink::raster_png(&strokes, 0.0, 0.0, w, h));
        self.defaults.entry("png".into()).or_insert("image/png".into());
        self.media_n += 1;
        let rel = format!("media/media{}.png", self.media_n);
        self.files.push((format!("ppt/{rel}"), png));
        let blip = p.rels.add("image", &format!("{}{rel}", p.up), false);
        let name = s(el, "name").filter(|x| !x.trim().is_empty()).map(|x| x.to_string()).unwrap_or_else(|| format!("Ink {}", id.saturating_sub(1)));
        let hidden = if b(el, "hidden") { " hidden=\"1\"" } else { "" };
        let cnv = self.cnvpr(p, el, id, "Ink", None, "");
        let op = fd(el, "opacity", 1.0).clamp(0.0, 1.0);
        let alpha = if op < 0.9995 { format!("<a:alphaModFix amt=\"{}\"/>", (op * 100000.0).round() as i64) } else { String::new() };
        let _ = write!(
            out,
            "<mc:AlternateContent xmlns:mc=\"{NS_MC}\"><mc:Choice xmlns:p14=\"{NS_P14}\" Requires=\"p14\"><p:contentPart p14:bwMode=\"auto\" r:id=\"{ink_rid}\"><p14:nvContentPartPr><p14:cNvPr id=\"{id}\" name=\"{}\"{hidden}/><p14:cNvContentPartPr/><p14:nvPr/></p14:nvContentPartPr>{}</p:contentPart></mc:Choice><mc:Fallback><p:pic><p:nvPicPr>{cnv}<p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed=\"{blip}\">{alpha}</a:blip><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic></mc:Fallback></mc:AlternateContent>",
            esc(&name),
            self.xfrm(&frame, "p14:xfrm"),
            self.xfrm(el, "a:xfrm")
        );
    }

    /// A picture part: the element's media (if any) else a light grey placeholder PNG.
    fn picture_rel(&mut self, p: &mut Part, media: Option<&str>) -> String {
        let rel = match media.and_then(|m| self.media(m)) {
            Some(r) => r,
            None => {
                let key = "\u{0}zoom-placeholder";
                match self.media_out.get(key) {
                    Some(r) => r.clone(),
                    None => {
                        self.defaults.entry("png".into()).or_insert("image/png".into());
                        self.media_n += 1;
                        let rel = format!("media/media{}.png", self.media_n);
                        self.files.push((format!("ppt/{rel}"), crate::png::encode_rgb(16, 9, &vec![0xE5u8; 16 * 9 * 3])));
                        self.media_out.insert(key.to_string(), rel.clone());
                        rel
                    }
                }
            }
        };
        p.rels.add("image", &format!("{}{rel}", p.up), false)
    }

    /// Summary / Section / Slide Zoom (`pslz` / `psez`) with a picture + slide
    /// jump fallback.
    fn zoom(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        let target = el.get("target").cloned().unwrap_or(Value::Null);
        let kind = sd(&target, "kind", "slide");
        let tid = sd(&target, "id", "");
        let slides = arr(self.doc, "slides");
        // the slide a section zoom jumps to: the section's first slide
        let slide_id = if kind == "section" {
            arr(self.doc, "sections").iter().find(|x| s(x, "id") == Some(tid)).and_then(|x| s(x, "start")).unwrap_or("").to_string()
        } else {
            tid.to_string()
        };
        let Some(num) = self.slide_num.get(&slide_id).copied() else { return self.poster_pic(p, el, id, out) };
        let _ = slides;
        let blip_rid = self.picture_rel(p, s(el, "image"));
        let jump = p.rels.add("slide", &format!("slide{num}.xml"), false);
        let (w, h) = (emu(fd(el, "w", 320.0).max(1.0)), emu(fd(el, "h", 180.0).max(1.0)));
        let line = el.get("line").filter(|l| fd(l, "width", 0.0) > 0.0).map(|l| self.line(Some(l), 1.0, false)).unwrap_or_else(|| "<a:ln w=\"3175\"><a:solidFill><a:prstClr val=\"ltGray\"/></a:solidFill></a:ln>".into());
        let ret = if el.get("returnToZoom").and_then(|v| v.as_bool()).unwrap_or(true) { "1" } else { "0" };
        let dur = (fd(el, "duration", 1.0) * 1000.0).round() as i64;
        let trans = if el.get("zoomTransition").and_then(|v| v.as_bool()).unwrap_or(true) { format!(" transitionDur=\"{dur}\"") } else { " transitionDur=\"0\"".to_string() };
        let zid = Self::guid(&format!("zoom:{}", sd(el, "id", "")));
        let zm_pr = format!(
            "<pslz:zmPr id=\"{zid}\" returnToParent=\"{ret}\"{trans}{}><p166:blipFill xmlns:p166=\"http://schemas.microsoft.com/office/powerpoint/2016/6/main\"><a:blip r:embed=\"{blip_rid}\"/><a:stretch><a:fillRect/></a:stretch></p166:blipFill><p166:spPr xmlns:p166=\"http://schemas.microsoft.com/office/powerpoint/2016/6/main\"><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{w}\" cy=\"{h}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>{line}</p166:spPr></pslz:zmPr>",
            if b(el, "useBackground") { " useBg=\"1\"" } else { "" }
        );
        let creation_id = 1000 + num as u64 * 7919;
        let (ns, uri, body) = if kind == "section" {
            let sec_guid = Self::guid(tid);
            (
                "xmlns:psez=\"http://schemas.microsoft.com/office/powerpoint/2016/sectionzoom\" xmlns:pslz=\"http://schemas.microsoft.com/office/powerpoint/2016/sectionzoom\" Requires=\"psez\"",
                "http://schemas.microsoft.com/office/powerpoint/2016/sectionzoom",
                format!("<psez:sectionZm><psez:sectionZmObj sectionId=\"{sec_guid}\">{}</psez:sectionZmObj></psez:sectionZm>", zm_pr.replace("pslz:", "psez:")),
            )
        } else {
            (
                "xmlns:pslz=\"http://schemas.microsoft.com/office/powerpoint/2016/slidezoom\" Requires=\"pslz\"",
                "http://schemas.microsoft.com/office/powerpoint/2016/slidezoom",
                format!("<pslz:sldZm><pslz:sldZmObj sldId=\"{}\" cId=\"{creation_id}\">{zm_pr}</pslz:sldZmObj></pslz:sldZm>", 255 + num),
            )
        };
        let name = s(el, "name").filter(|n| !n.is_empty()).map(|n| n.to_string()).unwrap_or_else(|| format!("Zoom {id}"));
        let xf = self.xfrm(el, "a:xfrm");
        let pxf = self.xfrm(el, "p:xfrm");
        let _ = write!(
            out,
            "<mc:AlternateContent xmlns:mc=\"{NS_MC}\"><mc:Choice {ns}><p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id=\"{id}\" name=\"{}\"/><p:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect=\"1\"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>{pxf}<a:graphic><a:graphicData uri=\"{uri}\">{body}</a:graphicData></a:graphic></p:graphicFrame></mc:Choice><mc:Fallback><p:pic><p:nvPicPr><p:cNvPr id=\"{id}\" name=\"{}\"><a:hlinkClick r:id=\"{jump}\" action=\"ppaction://hlinksldjump\"/></p:cNvPr><p:cNvPicPr><a:picLocks noGrp=\"1\" noRot=\"1\" noChangeAspect=\"1\" noMove=\"1\" noResize=\"1\" noEditPoints=\"1\" noAdjustHandles=\"1\" noChangeArrowheads=\"1\" noChangeShapeType=\"1\"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed=\"{blip_rid}\"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{xf}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>{line}</p:spPr></p:pic></mc:Fallback></mc:AlternateContent>",
            esc(&name),
            esc(&name)
        );
    }

    /// 3-D model (`am3d:model3d`, glTF binary) with its poster as the fallback picture.
    fn model3d(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        let mid = s(el, "media").unwrap_or("");
        let is_glb = sd(el, "format", "glb") == "glb" && self.bundle.media(mid).map(|m| m.data.starts_with(b"glTF")).unwrap_or(false);
        if !is_glb || s(el, "poster").is_none() {
            return self.poster_pic(p, el, id, out);
        }
        let Some(model) = self.media_model(mid) else { return self.poster_pic(p, el, id, out) };
        let mrid = p.rels.add("http://schemas.microsoft.com/office/2017/06/relationships/model3d", &format!("{}{model}", p.up), false);
        let blip = self.picture_rel(p, s(el, "poster"));
        let (w, h) = (emu(fd(el, "w", 200.0).max(1.0)), emu(fd(el, "h", 200.0).max(1.0)));
        let orbit = el.get("orbit").cloned().unwrap_or(Value::Null);
        let a = |k: &str| ((fd(&orbit, k, 0.0).rem_euclid(360.0)) * 60000.0).round() as i64;
        let zoom = fd(el, "zoom", 1.0).clamp(0.1, 8.0);
        let name = s(el, "name").filter(|n| !n.is_empty()).map(|n| n.to_string()).unwrap_or_else(|| format!("3D Model {id}"));
        let nm = esc(&name);
        let pxf = self.xfrm(el, "p:xfrm");
        let xf = self.xfrm(el, "a:xfrm");
        let _ = write!(
            out,
            "<mc:AlternateContent xmlns:mc=\"{NS_MC}\"><mc:Choice xmlns:am3d=\"http://schemas.microsoft.com/office/drawing/2017/model3d\" Requires=\"am3d\"><p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id=\"{id}\" name=\"{nm}\"/><p:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect=\"1\"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>{pxf}<a:graphic><a:graphicData uri=\"http://schemas.microsoft.com/office/drawing/2017/model3d\"><am3d:model3d r:embed=\"{mrid}\"><am3d:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{w}\" cy=\"{h}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></am3d:spPr><am3d:camera><am3d:pos x=\"0\" y=\"0\" z=\"{}\"/><am3d:up dx=\"0\" dy=\"36000000\" dz=\"0\"/><am3d:lookAt x=\"0\" y=\"0\" z=\"0\"/><am3d:perspective fov=\"2700000\"/></am3d:camera><am3d:trans><am3d:meterPerModelUnit n=\"1000000\" d=\"1000000\"/><am3d:preTrans dx=\"0\" dy=\"0\" dz=\"0\"/><am3d:scale><am3d:sx n=\"1000000\" d=\"1000000\"/><am3d:sy n=\"1000000\" d=\"1000000\"/><am3d:sz n=\"1000000\" d=\"1000000\"/></am3d:scale><am3d:rot ax=\"{}\" ay=\"{}\" az=\"{}\"/><am3d:postTrans dx=\"0\" dy=\"0\" dz=\"0\"/></am3d:trans><am3d:raster rName=\"Office3DRenderer\" rVer=\"16.0.8326\"><am3d:blip r:embed=\"{blip}\"/></am3d:raster><am3d:objViewport viewportSz=\"{}\"/><am3d:ambientLight><am3d:clr><a:scrgbClr r=\"50000\" g=\"50000\" b=\"50000\"/></am3d:clr><am3d:illuminance n=\"500000\" d=\"1000000\"/></am3d:ambientLight><am3d:ptLight rad=\"0\"><am3d:clr><a:scrgbClr r=\"100000\" g=\"75000\" b=\"50000\"/></am3d:clr><am3d:intensity n=\"9765625\" d=\"1000000\"/><am3d:pos x=\"21959998\" y=\"70920001\" z=\"16344003\"/></am3d:ptLight></am3d:model3d></a:graphicData></a:graphic></p:graphicFrame></mc:Choice><mc:Fallback><p:pic><p:nvPicPr><p:cNvPr id=\"{id}\" name=\"{nm}\"/><p:cNvPicPr><a:picLocks noChangeAspect=\"1\"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed=\"{blip}\"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{xf}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic></mc:Fallback></mc:AlternateContent>",
            (56404194.0 / zoom).round() as i64,
            a("y"),
            a("x"),
            a("z"),
            w.max(h)
        );
    }

    /// The model file written as `ppt/media/model3dN.glb` (content type model/gltf.binary).
    fn media_model(&mut self, id: &str) -> Option<String> {
        let key = format!("\u{0}model:{id}");
        if let Some(r) = self.media_out.get(&key) {
            return Some(r.clone());
        }
        let m = self.bundle.media(id)?;
        self.defaults.entry("glb".into()).or_insert("model/gltf.binary".into());
        self.media_n += 1;
        let rel = format!("media/model3d{}.glb", self.media_n);
        self.files.push((format!("ppt/{rel}"), m.data.clone()));
        self.media_out.insert(key, rel.clone());
        Some(rel)
    }

    /// Element types PPTX has no part for (camera, 3-D model, …): their `poster` picture,
    /// else an empty frame; the stash keeps the element itself.
    fn poster_pic(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        let ty = sd(el, "type", "object").to_string();
        if let Some(rel) = s(el, "poster").and_then(|m| self.media(m)) {
            let rid = p.rels.add("image", &format!("{}{rel}", p.up), false);
            let cnv = self.cnvpr(p, el, id, "Picture", Some(&format!("myspeech:{ty}")), "");
            let _ = write!(
                out,
                "<p:pic><p:nvPicPr>{cnv}<p:cNvPicPr><a:picLocks noChangeAspect=\"1\"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed=\"{rid}\"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{}<a:prstGeom prst=\"{}\"><a:avLst/></a:prstGeom></p:spPr></p:pic>",
                self.xfrm(el, "a:xfrm"),
                s(el, "mask").filter(|m| !m.is_empty() && m.chars().all(|c| c.is_ascii_alphanumeric())).unwrap_or("rect")
            );
        } else {
            let cnv = self.cnvpr(p, el, id, "Object", Some(&format!("myspeech:{ty}")), "");
            let _ = write!(out, "<p:sp><p:nvSpPr>{cnv}<p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><a:noFill/><a:ln w=\"9525\"><a:solidFill><a:srgbClr val=\"A6A6A6\"/></a:solidFill><a:prstDash val=\"dash\"/></a:ln></p:spPr></p:sp>", self.xfrm(el, "a:xfrm"));
        }
    }

    /// package dnd: an attached file → OLE Package object shown as its preview card (`preview` PNG).
    fn ole_attachment(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        let mid = s(el, "media").unwrap_or("").to_string();
        let Some(m) = self.bundle.media(&mid) else {
            let mut e = el.clone();
            e["poster"] = el.get("preview").cloned().unwrap_or(Value::Null);
            return self.poster_pic(p, &e, id, out);
        };
        let name = s(el, "fileName").filter(|n| !n.is_empty()).unwrap_or("file.bin").to_string();
        // package limits: an embedded presentation (Paste Options › Embed) is the format's own embedded
        // presentation object: the .pptx package part itself with the presentation progId, shown as its slide
        if sd(el, "embedKind", "") == "presentation" && m.data.starts_with(b"PK") {
            let n = self.ole_out.len() + 1;
            let path = format!("embeddings/Presentation{n}.pptx");
            self.add(&format!("ppt/{path}"), m.data.clone(), Some("application/vnd.openxmlformats-officedocument.presentationml.presentation"));
            self.ole_out.push((path.clone(), mid.clone()));
            let rid = p.rels.add("http://schemas.openxmlformats.org/officeDocument/2006/relationships/package", &format!("{}{path}", p.up), false);
            let img = self.picture_rel(p, s(el, "preview"));
            let cnv = self.cnvpr(p, el, id, "Object", None, "");
            let (w, h) = (emu(fd(el, "w", 240.0).max(1.0)), emu(fd(el, "h", 200.0).max(1.0)));
            let _ = write!(
                out,
                "<p:graphicFrame><p:nvGraphicFramePr>{cnv}<p:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect=\"1\"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>{}<a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/presentationml/2006/ole\"><p:oleObj r:id=\"{rid}\" imgW=\"{w}\" imgH=\"{h}\" progId=\"PowerPoint.Show.12\"><p:embed/><p:pic><p:nvPicPr><p:cNvPr id=\"0\" name=\"\"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed=\"{img}\"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:oleObj></a:graphicData></a:graphic></p:graphicFrame>",
                self.xfrm(el, "p:xfrm"),
                self.xfrm(el, "a:xfrm")
            );
            return;
        }
        let bin = super::ole::package_cfb(&name, &m.data);
        let n = self.ole_out.len() + 1;
        let path = format!("embeddings/oleObject{n}.bin");
        self.add(&format!("ppt/{path}"), bin, Some(CT_OLE));
        self.ole_out.push((path.clone(), mid));
        let rid = p.rels.add("oleObject", &format!("{}{path}", p.up), false);
        let img = self.picture_rel(p, s(el, "preview"));
        let cnv = self.cnvpr(p, el, id, "Object", None, "");
        let (w, h) = (emu(fd(el, "w", 240.0).max(1.0)), emu(fd(el, "h", 200.0).max(1.0)));
        let _ = write!(
            out,
            "<p:graphicFrame><p:nvGraphicFramePr>{cnv}<p:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect=\"1\"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>{}<a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/presentationml/2006/ole\"><p:oleObj name=\"Packager Shell Object\" showAsIcon=\"1\" r:id=\"{rid}\" imgW=\"{w}\" imgH=\"{h}\" progId=\"Package\"><p:embed/><p:pic><p:nvPicPr><p:cNvPr id=\"0\" name=\"\"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed=\"{img}\"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:oleObj></a:graphicData></a:graphic></p:graphicFrame>",
            self.xfrm(el, "p:xfrm"),
            self.xfrm(el, "a:xfrm")
        );
    }

    /// An equation: `a14:m` (OMML from `el.omml`, attached by the page) in mc:AlternateContent,
    /// with the LaTeX as plain text for readers without equation support.
    fn equation(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        let size = (fd(el, "fontSize", 28.0) * 100.0).round() as i64;
        let algn = match sd(el, "align", "center") {
            "left" => "l",
            "right" => "r",
            _ => "ctr",
        };
        let color = format!("<a:solidFill>{}</a:solidFill>", self.clr(sd(el, "color", "theme:text"), 1.0));
        let cnv = self.cnvpr(p, el, id, "Equation", None, "");
        let xf = self.xfrm(el, "a:xfrm");
        let fallback_text = esc(s(el, "latex").unwrap_or(""));
        let fallback = format!(
            "<p:sp><p:nvSpPr>{cnv}<p:cNvSpPr txBox=\"1\"/><p:nvPr/></p:nvSpPr><p:spPr>{xf}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap=\"square\" anchor=\"ctr\"><a:spAutoFit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn=\"{algn}\"/><a:r><a:rPr lang=\"en-US\" sz=\"{size}\" i=\"1\">{color}<a:latin typeface=\"Cambria Math\"/></a:rPr><a:t>{fallback_text}</a:t></a:r></a:p></p:txBody></p:sp>"
        );
        match s(el, "omml").filter(|o| o.contains("oMath")) {
            Some(omml) => {
                let _ = write!(
                    out,
                    "<mc:AlternateContent xmlns:mc=\"{NS_MC}\"><mc:Choice xmlns:a14=\"http://schemas.microsoft.com/office/drawing/2010/main\" Requires=\"a14\"><p:sp><p:nvSpPr>{cnv}<p:cNvSpPr txBox=\"1\"/><p:nvPr/></p:nvSpPr><p:spPr>{xf}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap=\"square\" anchor=\"ctr\"><a:spAutoFit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn=\"{algn}\"/><a14:m>{omml}</a14:m><a:endParaRPr lang=\"en-US\" sz=\"{size}\" i=\"1\">{color}<a:latin typeface=\"Cambria Math\"/></a:endParaRPr></a:p></p:txBody></p:sp></mc:Choice><mc:Fallback>{fallback}</mc:Fallback></mc:AlternateContent>"
                );
            }
            None => out.push_str(&fallback),
        }
    }

    fn sp(&mut self, p: &mut Part, el: &Value, id: u32, op: f64, locked: bool, out: &mut String) {
        let ty = sd(el, "type", "shape");
        // package master: placeholders by their own type / idx; older documents by role + layout
        let ph: Option<String> = Self::ph_dyn(el, p.tpl).or_else(|| s(el, "placeholder").and_then(|r| ph_xml(r, p.layout)).map(|x| x.to_string()));
        let tx_box = ty == "text" && ph.is_none();
        let mut descr: Option<String> = None;
        let geom = match ty {
            "freeform" => cust_geom(sd(el, "path", ""), el.get("closed").and_then(|c| c.as_bool()).unwrap_or(false)),
            "icon" => {
                descr = Some(format!("myspeech:icon:{}:{}", sd(el, "icon", "star"), sd(el, "color", "theme:accent1")));
                "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>".to_string()
            }
            "text" => "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>".to_string(),
            _ => {
                let prst = s(el, "shape").filter(|x| !x.is_empty() && x.chars().all(|c| c.is_ascii_alphanumeric())).unwrap_or("rect");
                // Only the corner family is mapped (shapes.js: radius = adj × min(w, h), same as OOXML);
                // other presets keep the standard defaults.
                let mut av = String::new();
                // package fillline: formula-engine presets carry every adjustment (normalised 0..1 over a range)
                if let Some(names) = super::presets::preset_adj(prst) {
                    let adj = arr(el, "adj");
                    if adj.len() == names.len() {
                        for ((name, lo, hi), v) in names.iter().zip(adj.iter()) {
                            if let Some(v) = v.as_f64() {
                                let _ = write!(av, "<a:gd name=\"{name}\" fmla=\"val {}\"/>", (lo + v.clamp(0.0, 1.0) * (hi - lo)).round() as i64);
                            }
                        }
                    }
                } else if let (Some(gd), Some(v)) = (corner_adj_name(prst), arr(el, "adj").first().and_then(|v| v.as_f64())) {
                    let _ = write!(av, "<a:gd name=\"{gd}\" fmla=\"val {}\"/>", (v.clamp(0.0, 0.5) * 100000.0).round() as i64);
                }
                format!("<a:prstGeom prst=\"{prst}\"><a:avLst>{av}</a:avLst></a:prstGeom>")
            }
        };
        let fill = if ty == "icon" { "<a:noFill/>".to_string() } else { self.fill(p, el.get("fill"), op) };
        let use_bg = ty != "icon" && el.get("fill").map(|f| sd(f, "type", "") == "slideBg").unwrap_or(false);   // package fillline
        let fill = if fill.is_empty() && !use_bg && (ty == "text" || ty == "freeform") { "<a:noFill/>".to_string() } else { fill };
        let ln = if ty == "icon" { "<a:ln><a:noFill/></a:ln>".to_string() } else { self.line(el.get("line"), op, false) };
        let ln = if ln.is_empty() && ty == "text" { "<a:ln><a:noFill/></a:ln>".to_string() } else { ln };
        let fx = self.effects(el);
        let locks = if locked {
            "<a:spLocks noMove=\"1\" noResize=\"1\" noRot=\"1\"/>"
        } else if ph.is_some() {
            "<a:spLocks noGrp=\"1\"/>"
        } else {
            ""
        };
        let cnv = self.cnvpr(p, el, id, if ty == "text" { "TextBox" } else { "Shape" }, descr.as_deref(), "");
        let mut txb = el.get("text").filter(|t| t.is_object()).map(|t| self.txbody(p, t, "p:txBody", if ty == "text" { 1 } else { 0 }));
        if s(el, "placeholder") == Some("number") {
            // the number becomes the standard slide number field
            if let Some(t) = txb.as_mut() {
                if let (Some(a), Some(b_)) = (t.find("<a:r>"), t.find("</a:r>")) {
                    let run = t[a..b_ + 6].to_string();
                    let fld = run.replacen("<a:r>", &format!("<a:fld id=\"{}\" type=\"slidenum\">", Self::guid("slidenum")), 1).replacen("</a:r>", "</a:fld>", 1);
                    *t = format!("{}{}{}", &t[..a], fld, &t[b_ + 6..]);
                }
            }
        }
        if !p.tpl && s(el, "field") == Some("datetime") {
            // package master: an automatic date (Header & Footer) is the standard date field
            if let Some(t) = txb.as_mut() {
                if !t.contains("<a:fld") {
                    if let Some(i) = t.find("<a:endParaRPr") {
                        let fld = format!("<a:fld id=\"{}\" type=\"datetime1\"><a:rPr lang=\"en-US\"/><a:t>1/1/2026</a:t></a:fld>", Self::guid("slide-date"));
                        t.insert_str(i, &fld);
                    }
                }
            }
        }
        let mut txb = txb.unwrap_or_else(|| if ty == "text" || ph.is_some() { "<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang=\"en-US\" dirty=\"0\"/></a:p></p:txBody>".into() } else { String::new() });
        if p.tpl && ph.is_some() {
            // package master: the placeholder's levels are what layouts / slides inherit; footers show their fields
            if let Some(tb) = el.get("text").filter(|t| t.is_object()) {
                txb = txb.replacen("<a:lstStyle/>", &self.lst_style_of(tb), 1);
            }
            let fld = match s(el, "phType") {
                Some("sldNum") => Some(format!("<a:fld id=\"{}\" type=\"slidenum\"><a:rPr lang=\"en-US\"/><a:t>‹#›</a:t></a:fld>", Self::guid("tpl-slidenum"))),
                Some("dt") => Some(format!("<a:fld id=\"{}\" type=\"datetimeFigureOut\"><a:rPr lang=\"en-US\"/><a:t>1/1/2026</a:t></a:fld>", Self::guid("tpl-date"))),
                _ => None,
            };
            if let (Some(fl), Some(i)) = (fld, txb.find("<a:endParaRPr")) {
                if !txb[..i].contains("<a:fld") {
                    txb.insert_str(i, &fl);
                }
            }
        }
        let _ = write!(
            out,
            "<p:sp{}><p:nvSpPr>{cnv}<p:cNvSpPr{}>{locks}</p:cNvSpPr><p:nvPr>{}</p:nvPr></p:nvSpPr><p:spPr>{}{geom}{fill}{ln}{fx}</p:spPr>{txb}</p:sp>",
            if use_bg { " useBgFill=\"1\"" } else { "" },
            if tx_box { " txBox=\"1\"" } else { "" },
            ph.as_deref().unwrap_or(""),
            self.xfrm(el, "a:xfrm")
        );
    }

    fn pic(&mut self, p: &mut Part, el: &Value, id: u32, op: f64, locked: bool, out: &mut String) {
        let mid = s(el, "media").unwrap_or("");
        let mime = self.media_mime(mid);
        // SVG needs a raster fallback: the page may supply it as media "<id>#png"
        let (blip_id, svg_id) = if mime == "image/svg+xml" {
            let png = format!("{mid}#png");
            if self.bundle.media(&png).is_some() {
                (png, Some(mid.to_string()))
            } else {
                (String::new(), None)
            }
        } else if let Some(orig) = s(el, "original").filter(|o| matches!(self.media_mime(o).as_str(), "image/x-emf" | "image/emf" | "image/x-wmf" | "image/wmf" | "image/tiff")) {
            // package dnd: a converted picture whose original format PPTX readers accept (EMF / WMF / TIFF) goes out as the original
            (orig.to_string(), None)
        } else {
            (mid.to_string(), None)
        };
        let rel = if blip_id.is_empty() { None } else { self.media(&blip_id) };
        let Some(rel) = rel else {
            // missing picture: an empty frame keeps position and size
            let cnv = self.cnvpr(p, el, id, "Picture", Some("myspeech:picture-placeholder"), "");
            // package master: an empty picture placeholder is a real one (readers show its icon)
            let (phx, lock) = match Self::ph_dyn(el, p.tpl) {
                Some(x) => (x, "<a:spLocks noGrp=\"1\"/>"),
                None => (String::new(), ""),
            };
            let _ = write!(
                out,
                "<p:sp><p:nvSpPr>{cnv}<p:cNvSpPr>{lock}</p:cNvSpPr><p:nvPr>{phx}</p:nvPr></p:nvSpPr><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><a:noFill/><a:ln w=\"9525\"><a:solidFill><a:srgbClr val=\"A6A6A6\"/></a:solidFill><a:prstDash val=\"dash\"/></a:ln></p:spPr></p:sp>",
                self.xfrm(el, "a:xfrm")
            );
            return;
        };
        let rid = p.rels.add("image", &format!("{}{rel}", p.up), false);
        let mut blip = String::new();
        let has_pic_alpha = obj(el, "pic").and_then(|x| f(x, "transparency")).map(|v| v > 0.0).unwrap_or(false);
        if op < 0.9995 && !has_pic_alpha {
            let _ = write!(blip, "<a:alphaModFix amt=\"{}\"/>", (op * 100000.0).round() as i64);
        }
        let filters = el.get("filters").cloned().unwrap_or(Value::Null);
        if fd(&filters, "grayscale", 0.0) >= 0.5 {
            blip.push_str("<a:grayscl/>");
        }
        let bri = fd(&filters, "brightness", 1.0);
        let con = fd(&filters, "contrast", 1.0);
        // CSS factors (1 = unchanged); values above 3 are taken as percentages
        let norm = |v: f64| if v > 3.0 { v / 100.0 } else { v };
        let (bri, con) = (norm(bri), norm(con));
        if (bri - 1.0).abs() > 0.005 || (con - 1.0).abs() > 0.005 {
            let _ = write!(
                blip,
                "<a:lum bright=\"{}\" contrast=\"{}\"/>",
                ((bri - 1.0) * 100000.0).round().clamp(-100000.0, 100000.0) as i64,
                ((con - 1.0) * 100000.0).round().clamp(-100000.0, 100000.0) as i64
            );
        }
        {
            let clr = |c: &str| self.clr(c, 1.0);
            let px_ = ext::pic_blip(el, &clr);
            // a:extLst (a14 effects) must stay the last blip child: the SVG ext below joins it
            blip.push_str(&px_);
        }
        if let Some(svg) = svg_id.and_then(|sid| self.media(&sid)) {
            let srid = p.rels.add("image", &format!("{}{svg}", p.up), false);
            let e = format!("<a:ext uri=\"{{96DAC541-7B7A-43D3-8B79-37D633B846F1}}\"><asvg:svgBlip xmlns:asvg=\"http://schemas.microsoft.com/office/drawing/2016/SVG/main\" r:embed=\"{srid}\"/></a:ext>");
            if blip.ends_with("</a:extLst>") {
                let at = blip.len() - "</a:extLst>".len();
                blip.insert_str(at, &e);
            } else {
                let _ = write!(blip, "<a:extLst>{e}</a:extLst>");
            }
        }
        let crop = el.get("crop").cloned().unwrap_or(Value::Null);
        let cv = |k: &str| (fd(&crop, k, 0.0).clamp(-0.99, 0.99) * 100000.0).round() as i64;
        let mut src = String::new();
        for k in ["l", "t", "r", "b"] {
            let v = cv(k);
            if v != 0 {
                let _ = write!(src, " {k}=\"{v}\"");
            }
        }
        let radius = fd(el, "radius", 0.0);
        let w = fd(el, "w", 1.0).max(1.0);
        let h = fd(el, "h", 1.0).max(1.0);
        let geom = if let Some(mask) = s(el, "mask").filter(|m| !m.is_empty() && m.chars().all(|c| c.is_ascii_alphanumeric())) {
            let mut av = String::new();
            for (i, v) in arr(el, "maskAdj").iter().filter_map(|v| v.as_f64()).enumerate() {
                let _ = write!(av, "<a:gd name=\"adj{}\" fmla=\"val {}\"/>", if arr(el, "maskAdj").len() == 1 { String::new() } else { (i + 1).to_string() }, (v * 100000.0).round() as i64);
            }
            format!("<a:prstGeom prst=\"{mask}\"><a:avLst>{av}</a:avLst></a:prstGeom>")
        } else if radius > 0.0 {
            let adj = ((radius / w.min(h)) * 100000.0).round().clamp(0.0, 50000.0) as i64;
            format!("<a:prstGeom prst=\"roundRect\"><a:avLst><a:gd name=\"adj\" fmla=\"val {adj}\"/></a:avLst></a:prstGeom>")
        } else {
            "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>".to_string()
        };
        let ln = self.line(el.get("line"), op, false);
        let ln = if ln == "<a:ln><a:noFill/></a:ln>" { String::new() } else { ln };
        let ln = match el.get("line").and_then(|l| s(l, "compound")) {
            Some(c @ ("dbl" | "thickThin" | "thinThick" | "tri")) if ln.starts_with("<a:ln w=") => ln.replacen("<a:ln w=", &format!("<a:ln cmpd=\"{c}\" w="), 1),
            _ => ln,
        };
        let locks = if locked { "<a:picLocks noMove=\"1\" noResize=\"1\" noRot=\"1\" noChangeAspect=\"1\"/>" } else { "<a:picLocks noChangeAspect=\"1\"/>" };
        let cnv = self.cnvpr(p, el, id, "Picture", None, "");
        let _ = write!(
            out,
            "<p:pic><p:nvPicPr>{cnv}<p:cNvPicPr>{locks}</p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed=\"{rid}\">{blip}</a:blip><a:srcRect{src}/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{}{geom}{ln}{}</p:spPr></p:pic>",
            self.xfrm(el, "a:xfrm"),
            self.effects(el)
        );
    }

    fn media_el(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        let mid = s(el, "media").unwrap_or("");
        let audio = sd(el, "kind", "video") == "audio" || self.media_mime(mid).starts_with("audio/");
        let Some(rel) = self.media(mid) else {
            let cnv = self.cnvpr(p, el, id, "Media", Some("myspeech:media-missing"), "");
            let _ = write!(out, "<p:sp><p:nvSpPr>{cnv}<p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val=\"282C34\"/></a:solidFill></p:spPr></p:sp>", self.xfrm(el, "a:xfrm"));
            return;
        };
        let target = format!("{}{rel}", p.up);
        // package dnd: "Link to file" — a:videoFile / a:audioFile points at the original file
        let link_rid = match s(el, "linkPath").filter(|l| !l.trim().is_empty()) {
            Some(path) => p.rels.add(if audio { "audio" } else { "video" }, &file_uri(path), true),
            None => p.rels.add(if audio { "audio" } else { "video" }, &target, false),
        };
        let media_rid = p.rels.add(RT_MEDIA, &target, false);
        let poster = match s(el, "poster").and_then(|pm| self.media(pm)) {
            Some(pr) => pr,
            None => self.poster(audio),
        };
        let poster_rid = p.rels.add("image", &format!("{}{poster}", p.up), false);
        let cnv = self.cnvpr(p, el, id, if audio { "Audio" } else { "Video" }, None, "<a:hlinkClick r:id=\"\" action=\"ppaction://media\"/>");
        let _ = write!(
            out,
            "<p:pic><p:nvPicPr>{cnv}<p:cNvPicPr><a:picLocks noChangeAspect=\"1\"/></p:cNvPicPr><p:nvPr><a:{}File r:link=\"{link_rid}\"/><p:extLst><p:ext uri=\"{{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}}\"><p14:media xmlns:p14=\"{NS_P14}\" r:embed=\"{media_rid}\">{}</p14:media></p:ext></p:extLst></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed=\"{poster_rid}\"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic>",
            if audio { "audio" } else { "video" },
            Self::media_extras(el),
            self.xfrm(el, "a:xfrm")
        );
    }

    /// package extras: an online video as PPTX files carry one — `a:videoFile r:link` to the
    /// player address (external relationship), the poster frame as the picture, trim in `p14:media`.
    fn online_video(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        let embed = s(el, "embed").filter(|u| !u.trim().is_empty()).or_else(|| s(el, "url")).unwrap_or("").trim().to_string();
        if embed.is_empty() {
            return self.poster_pic(p, el, id, out);
        }
        let link_rid = p.rels.add("video", &embed, true);
        let poster = match s(el, "poster").and_then(|pm| self.media(pm)) {
            Some(pr) => pr,
            None => self.poster(false),
        };
        let poster_rid = p.rels.add("image", &format!("{}{poster}", p.up), false);
        let mut cnv = self.cnvpr(p, el, id, "Online Media", None, "<a:hlinkClick r:id=\"\" action=\"ppaction://media\"/>");
        if let Some(t) = s(el, "title").filter(|t| !t.is_empty()) {
            cnv = cnv.replacen("<p:cNvPr ", &format!("<p:cNvPr title=\"{}\" ", esc(t)), 1);
        }
        let _ = write!(
            out,
            "<p:pic><p:nvPicPr>{cnv}<p:cNvPicPr><a:picLocks noRot=\"1\" noChangeAspect=\"1\"/></p:cNvPicPr><p:nvPr><a:videoFile r:link=\"{link_rid}\"/><p:extLst><p:ext uri=\"{{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}}\"><p14:media xmlns:p14=\"{NS_P14}\" r:link=\"{link_rid}\">{}</p14:media></p:ext></p:extLst></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed=\"{poster_rid}\"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic>",
            Self::media_extras(el),
            self.xfrm(el, "a:xfrm")
        );
    }

    /// p14:trim / p14:fade / p14:bmkLst of *Extension: media* (ms).
    fn media_extras(el: &Value) -> String {
        let mut x = String::new();
        let ms = |v: f64| (v * 1000.0).round().max(0.0) as i64;
        let st = fd(el, "start", 0.0);
        let en = f(el, "end");
        if st > 0.0 || en.is_some() {
            let _ = write!(x, "<p14:trim st=\"{}\"{}/>", ms(st), en.map(|e| format!(" end=\"{}\"", ms(e))).unwrap_or_default());
        }
        let (fi, fo) = (fd(el, "fadeIn", 0.0), fd(el, "fadeOut", 0.0));
        if fi > 0.0 || fo > 0.0 {
            let _ = write!(x, "<p14:fade in=\"{}\" out=\"{}\"/>", ms(fi), ms(fo));
        }
        let bm = arr(el, "bookmarks");
        if !bm.is_empty() {
            x.push_str("<p14:bmkLst>");
            for m in bm {
                let _ = write!(x, "<p14:bmk name=\"{}\" time=\"{}\"/>", esc(sd(m, "name", "")), ms(fd(m, "time", 0.0)));
            }
            x.push_str("</p14:bmkLst>");
        }
        x
    }

    fn table(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        self.table_native(p, el, id, out); // package tables (tblexport.rs)
    }

    fn chart(&mut self, p: &mut Part, el: &Value, id: u32, out: &mut String) {
        let ch = el.get("chart").cloned().unwrap_or(Value::Null);
        self.chart_n += 1;
        let n_ = self.chart_n;
        // embedded workbook: "Edit Data" opens it
        let wb = crate::xlsx::write(&super::chart::chart_grid(&ch)).ok();
        let mut cr = Rels::default();
        let wb_rid = wb.map(|bytes| {
            self.defaults.entry("xlsx".into()).or_insert(crate::xlsx::CT_XLSX.into());
            self.files.push((format!("ppt/embeddings/Worksheet{n_}.xlsx"), bytes));
            cr.add("package", &format!("../embeddings/Worksheet{n_}.xlsx"), false)
        });
        // package charts: extended (chartex) kinds (histogram, Pareto, box & whisker, waterfall, funnel,
        // treemap, sunburst, map) as a chartex part in an mc:AlternateContent
        let kind = ch.get("kind").and_then(|k| k.as_str()).unwrap_or("column").to_string();
        if super::chartex::is_chartex(&kind) {
            let xml = {
                let this = &*self;
                super::chartex::chartex_xml(&ch, &|c: &str| this.clr(c, 1.0), wb_rid.as_deref())
            };
            self.add(&format!("ppt/charts/chartEx{n_}.xml"), xml.into_bytes(), Some(super::chartex::CT_CHARTEX));
            // readers refuse a chartex part without its style and colour parts
            self.add(&format!("ppt/charts/style{n_}.xml"), super::chartex::style_xml().into_bytes(), Some(super::chartex::CT_STYLE));
            self.add(&format!("ppt/charts/colors{n_}.xml"), super::chartex::colors_xml().into_bytes(), Some(super::chartex::CT_COLORS));
            cr.add(super::chartex::RT_STYLE, &format!("style{n_}.xml"), false);
            cr.add(super::chartex::RT_COLORS, &format!("colors{n_}.xml"), false);
            if !cr.items.is_empty() {
                self.add(&format!("ppt/charts/_rels/chartEx{n_}.xml.rels"), cr.xml().into_bytes(), None);
            }
            let rid = p.rels.add(super::chartex::RT_CHARTEX, &format!("{}charts/chartEx{n_}.xml", p.up), false);
            let cnv = self.cnvpr(p, el, id, "Chart", None, "");
            let (pre, uri) = super::chartex::requires(&kind);
            let ns_cx = super::chartex::NS_CX;
            let _ = write!(
                out,
                "<mc:AlternateContent xmlns:mc=\"{NS_MC}\"><mc:Choice xmlns:{pre}=\"{uri}\" Requires=\"{pre}\"><p:graphicFrame><p:nvGraphicFramePr>{cnv}<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp=\"1\"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>{}<a:graphic><a:graphicData uri=\"{ns_cx}\"><cx:chart xmlns:cx=\"{ns_cx}\" r:id=\"{rid}\"/></a:graphicData></a:graphic></p:graphicFrame></mc:Choice><mc:Fallback><p:sp><p:nvSpPr>{cnv}<p:cNvSpPr><a:spLocks noTextEdit=\"1\"/></p:cNvSpPr><p:nvPr/></p:nvSpPr><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr vertOverflow=\"clip\" horzOverflow=\"clip\"/><a:lstStyle/><a:p><a:r><a:rPr lang=\"en-US\" sz=\"1100\"/><a:t>This chart isn't available in your version of PPTX.</a:t></a:r></a:p></p:txBody></p:sp></mc:Fallback></mc:AlternateContent>",
                self.xfrm(el, "p:xfrm"),
                self.xfrm(el, "a:xfrm")
            );
            return;
        }
        let xml = {
            let this = &*self;
            chart_xml(&ch, &|c: &str| this.clr(c, 1.0), wb_rid.as_deref())
        };
        self.add(&format!("ppt/charts/chart{n_}.xml"), xml.into_bytes(), Some(CT_CHART));
        if !cr.items.is_empty() {
            self.add(&format!("ppt/charts/_rels/chart{n_}.xml.rels"), cr.xml().into_bytes(), None);
        }
        let rid = p.rels.add("chart", &format!("{}charts/chart{n_}.xml", p.up), false);
        let cnv = self.cnvpr(p, el, id, "Chart", None, "");
        let _ = write!(
            out,
            "<p:graphicFrame><p:nvGraphicFramePr>{cnv}<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp=\"1\"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>{}<a:graphic><a:graphicData uri=\"{NS_C}\"><c:chart xmlns:c=\"{NS_C}\" r:id=\"{rid}\"/></a:graphicData></a:graphic></p:graphicFrame>",
            self.xfrm(el, "p:xfrm")
        );
    }

    // ----------------------------------------------------------------------------- parts

    fn sp_tree(&mut self, p: &mut Part, pre: &str, els: &[Value]) -> String {
        let mut s_ = String::from("<p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>");
        s_.push_str(pre);
        for el in els {
            self.element(p, el, &mut s_);
        }
        s_.push_str("</p:spTree>");
        s_
    }

    fn bg(&mut self, p: &mut Part, fill: &Value) -> String {
        let mut f = self.fill(p, Some(fill), 1.0);
        if f.is_empty() || f == "<a:noFill/>" {
            f = "<a:solidFill><a:schemeClr val=\"bg1\"/></a:solidFill>".into();
        }
        format!("<p:bg><p:bgPr>{f}<a:effectLst/></p:bgPr></p:bg>")
    }

    fn transition(&self, t: &Value) -> String {
        let effect = sd(t, "effect", "none");
        let dur = fd(t, "duration", 0.7).max(0.0);
        let adv = t.get("advance").cloned().unwrap_or(Value::Null);
        let on_click = adv.get("onClick").and_then(|v| v.as_bool()).unwrap_or(true);
        let after = f(&adv, "after").filter(|v| *v >= 0.0);
        let mut attrs = String::new();
        let spd = if dur < 0.6 { "fast" } else if dur < 0.9 { "med" } else { "slow" };
        if !on_click {
            attrs.push_str(" advClick=\"0\"");
        }
        if let Some(a) = after {
            let _ = write!(attrs, " advTm=\"{}\"", (a * 1000.0).round() as i64);
        }
        if effect == "none" {
            return if attrs.is_empty() { String::new() } else { format!("<p:transition{attrs}/>") };
        }
        let dir = sd(t, "direction", "left");
        // package limits: every app transition → standard PPTX XML (the app-only ones → the closest)
        if let Some((req, ext_el, std_el)) = super::transmap::native(effect, dir) {
            let ns = match req {
                "p159" => format!(" xmlns:p159=\"{NS_P159}\""),
                "p15" => " xmlns:p15=\"http://schemas.microsoft.com/office/powerpoint/2012/main\"".to_string(),
                _ => String::new(),
            };
            return format!(
                "<mc:AlternateContent xmlns:mc=\"{NS_MC}\"><mc:Choice xmlns:p14=\"{NS_P14}\"{ns} Requires=\"{req}\"><p:transition spd=\"{spd}\" p14:dur=\"{}\"{attrs}>{ext_el}</p:transition></mc:Choice><mc:Fallback><p:transition spd=\"{spd}\"{attrs}>{std_el}</p:transition></mc:Fallback></mc:AlternateContent>",
                (dur * 1000.0).round() as i64
            );
        }
        let side = match dir {
            "right" => "r",
            "up" | "top" => "u",
            "down" | "bottom" => "d",
            _ => "l",
        };
        let lr = if side == "r" { "r" } else { "l" };
        let hv = if matches!(side, "u" | "d") { "vert" } else { "horz" };
        let std_el = match effect {
            "fade" => "<p:fade/>".to_string(),
            "fadeBlack" => "<p:fade thruBlk=\"1\"/>".to_string(),
            "push" | "cube" | "swap" | "gallery" => format!("<p:push dir=\"{side}\"/>"),
            "wipe" => format!("<p:wipe dir=\"{side}\"/>"),
            "split" | "doors" => format!("<p:split orient=\"{}\" dir=\"out\"/>", if effect == "doors" { "vert" } else { hv }),
            "cover" => format!("<p:cover dir=\"{side}\"/>"),
            "uncover" | "reveal" => format!("<p:pull dir=\"{side}\"/>"),
            "zoom" => "<p:zoom dir=\"in\"/>".to_string(),
            "dissolve" => "<p:dissolve/>".to_string(),
            "blinds" => format!("<p:blinds dir=\"{hv}\"/>"),
            "checker" => format!("<p:checker dir=\"{hv}\"/>"),
            "clock" | "rotate" => "<p:wheel spokes=\"1\"/>".to_string(),
            "shape" => "<p:circle/>".to_string(),
            _ => "<p:fade/>".to_string(),
        };
        let (req, ext_el) = match effect {
            "transform" => ("p159", "<p159:morph option=\"byObject\"/>".to_string()),
            "cube" => ("p14", format!("<p14:prism dir=\"{side}\"/>")),
            "flip" => ("p14", format!("<p14:flip dir=\"{lr}\"/>")),
            "doors" => ("p14", "<p14:doors dir=\"vert\"/>".to_string()),
            "gallery" => ("p14", format!("<p14:gallery dir=\"{lr}\"/>")),
            "swap" => ("p14", format!("<p14:switch dir=\"{lr}\"/>")),
            "rotate" => ("p14", format!("<p14:vortex dir=\"{side}\"/>")),
            "reveal" => ("p14", format!("<p14:reveal dir=\"{lr}\"/>")),
            // newer (p14 / p15) transitions under their OOXML names
            "vortex" => ("p14", format!("<p14:vortex dir=\"{side}\"/>")),
            "ripple" => ("p14", "<p14:ripple/>".to_string()),
            "honeycomb" => ("p14", "<p14:honeycomb/>".to_string()),
            "glitter" => ("p14", format!("<p14:glitter dir=\"{side}\" pattern=\"hexagon\"/>")),
            "flash" => ("p14", "<p14:flash/>".to_string()),
            "shred" => ("p14", "<p14:shred/>".to_string()),
            "conveyor" => ("p14", format!("<p14:conveyor dir=\"{lr}\"/>")),
            "pan" => ("p14", format!("<p14:pan dir=\"{side}\"/>")),
            "window" => ("p14", format!("<p14:window dir=\"{hv}\"/>")),
            "ferris" => ("p14", format!("<p14:ferris dir=\"{lr}\"/>")),
            "flythrough" => ("p14", "<p14:flythrough/>".to_string()),
            "warp" => ("p14", "<p14:warp dir=\"in\"/>".to_string()),
            "prism" => ("p14", format!("<p14:prism dir=\"{side}\"/>")),
            "fracture" | "crush" | "peelOff" | "pageCurlDouble" | "pageCurlSingle" | "pageCurl" | "airplane" | "origami" | "curtains" | "wind" | "prestige" | "drape" | "fallOver" => {
                let prst = if effect == "pageCurl" { "pageCurlDouble" } else { effect };
                ("p15", format!("<p15:prstTrans prst=\"{prst}\"/>"))
            }
            _ => ("p14", std_el.clone()),
        };
        let p159 = match req {
            "p159" => format!(" xmlns:p159=\"{NS_P159}\""),
            "p15" => " xmlns:p15=\"http://schemas.microsoft.com/office/powerpoint/2012/main\"".to_string(),
            _ => String::new(),
        };
        format!(
            "<mc:AlternateContent xmlns:mc=\"{NS_MC}\"><mc:Choice xmlns:p14=\"{NS_P14}\"{p159} Requires=\"{req}\"><p:transition spd=\"{spd}\" p14:dur=\"{}\"{attrs}>{ext_el}</p:transition></mc:Choice><mc:Fallback><p:transition spd=\"{spd}\"{attrs}>{std_el}</p:transition></mc:Fallback></mc:AlternateContent>",
            (dur * 1000.0).round() as i64
        )
    }

    fn theme_xml(&self, name: &str) -> String {
        let th = self.doc.get("theme").cloned().unwrap_or(Value::Null);
        let c = |k: &str, d: &str| self.theme_hex(k, d);
        let fonts = th.get("fonts").cloned().unwrap_or(Value::Null);
        let face = |k: &str, d: &str| -> String {
            let f = sd(&fonts, k, d);
            let first = f.split(',').next().unwrap_or(d).trim().trim_matches(|c| c == '"' || c == '\'').to_string();
            if first.is_empty() || first.starts_with("theme:") {
                d.to_string()
            } else {
                first
            }
        };
        let (bg, text, title) = (c("bg", "FFFFFF"), c("text", "000000"), c("title", "1F2937"));
        let lt2 = c("bg2", &bg);
        let link = c("link", "0563C1");
        let mut clr = String::new();
        for (tag, v) in [
            ("dk1", text.clone()),
            ("lt1", bg.clone()),
            ("dk2", title),
            ("lt2", lt2),
            ("accent1", c("accent1", "4472C4")),
            ("accent2", c("accent2", "ED7D31")),
            ("accent3", c("accent3", "A5A5A5")),
            ("accent4", c("accent4", "FFC000")),
            ("accent5", c("accent5", "5B9BD5")),
            ("accent6", c("accent6", "70AD47")),
            ("hlink", link.clone()),
            ("folHlink", c("folLink", &link)),
        ] {
            let _ = write!(clr, "<a:{tag}><a:srgbClr val=\"{v}\"/></a:{tag}>");
        }
        // package designfile: East Asian (Korean) faces of Customize Fonts, theme effect styles, scheme names
        let ea_of = |k: &str| sd(&fonts, k, "").to_string();
        let font_set = |tag: &str, face: &str| {
            let ea = ea_of(if tag == "majorFont" { "eaHeading" } else { "eaBody" });
            let hang = if ea.is_empty() { "맑은 고딕".to_string() } else { ea.clone() };
            format!(
                "<a:{tag}><a:latin typeface=\"{}\"/><a:ea typeface=\"{}\"/><a:cs typeface=\"\"/><a:font script=\"Hang\" typeface=\"{}\"/><a:font script=\"Jpan\" typeface=\"游ゴシック\"/><a:font script=\"Hans\" typeface=\"等线\"/></a:{tag}>",
                esc(face),
                esc(&ea),
                esc(&hang)
            )
        };
        let clr1 = |c: &str| self.clr(c, 1.0);
        let fx_styles: String = match th.get("effects").and_then(|v| v.as_array()) {
            Some(list) if list.len() == 3 => list
                .iter()
                .map(|fx| {
                    let lst = ext::effect_lst(fx, &clr1);
                    let d3 = ext::three_d(None, obj(fx, "format3d"), &clr1);
                    format!("<a:effectStyle>{}{d3}</a:effectStyle>", if lst.is_empty() { "<a:effectLst/>".to_string() } else { lst })
                })
                .collect(),
            _ => "<a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle>".to_string(),
        };
        let clr_name = th.get("colorSetName").and_then(|v| v.as_str()).unwrap_or(name).to_string();
        let font_name = th.get("fontSetName").and_then(|v| v.as_str()).unwrap_or(name).to_string();
        let ln = |w: i64| format!("<a:ln w=\"{w}\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\"><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:prstDash val=\"solid\"/><a:miter lim=\"800000\"/></a:ln>");
        let fills = "<a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"><a:tint val=\"50000\"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"><a:shade val=\"80000\"/></a:schemeClr></a:solidFill>";
        format!(
            "{XML_HEAD}<a:theme xmlns:a=\"{NS_A}\" name=\"{}\"><a:themeElements><a:clrScheme name=\"{}\">{clr}</a:clrScheme><a:fontScheme name=\"{}\">{}{}</a:fontScheme><a:fmtScheme name=\"MySpeechMaster\"><a:fillStyleLst>{fills}</a:fillStyleLst><a:lnStyleLst>{}{}{}</a:lnStyleLst><a:effectStyleLst>{fx_styles}</a:effectStyleLst><a:bgFillStyleLst>{fills}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>",
            esc(name),
            esc(&clr_name),
            esc(&font_name),
            font_set("majorFont", &face("heading", "Calibri Light")),
            font_set("minorFont", &face("body", "Calibri")),
            ln(6350),
            ln(12700),
            ln(19050)
        )
    }

    /// package designfile: (major + minor font XML with the East Asian faces, effect styles from
    /// `theme.effects`, colour scheme name, font scheme name) of a theme object.
    pub(super) fn df_theme_bits(&self, th: &Value, name: &str, major: &str, minor: &str) -> (String, String, String, String) {
        let fonts = th.get("fonts").cloned().unwrap_or(Value::Null);
        let set = |tag: &str, face: &str, k: &str| {
            let ea = sd(&fonts, k, "").to_string();
            let hang = if ea.is_empty() { "맑은 고딕".to_string() } else { ea.clone() };
            format!(
                "<a:{tag}><a:latin typeface=\"{}\"/><a:ea typeface=\"{}\"/><a:cs typeface=\"\"/><a:font script=\"Hang\" typeface=\"{}\"/><a:font script=\"Jpan\" typeface=\"游ゴシック\"/><a:font script=\"Hans\" typeface=\"等线\"/></a:{tag}>",
                esc(face),
                esc(&ea),
                esc(&hang)
            )
        };
        let clr1 = |c: &str| self.clr(c, 1.0);
        let fx_styles: String = match th.get("effects").and_then(|v| v.as_array()) {
            Some(list) if list.len() == 3 => list
                .iter()
                .map(|fx| {
                    let lst = ext::effect_lst(fx, &clr1);
                    let d3 = ext::three_d(None, obj(fx, "format3d"), &clr1);
                    format!("<a:effectStyle>{}{d3}</a:effectStyle>", if lst.is_empty() { "<a:effectLst/>".to_string() } else { lst })
                })
                .collect(),
            _ => "<a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle>".to_string(),
        };
        let clr_name = th.get("colorSetName").and_then(|v| v.as_str()).unwrap_or(name).to_string();
        let font_name = th.get("fontSetName").and_then(|v| v.as_str()).unwrap_or(name).to_string();
        (format!("{}{}", set("majorFont", major, "eaHeading"), set("minorFont", minor, "eaBody")), fx_styles, clr_name, font_name)
    }

    fn ph_sp(id: u32, name: &str, ph: &str, x: f64, y: f64, w: f64, h: f64, prompt: &str, anchor: Option<&str>) -> String {
        let body_pr = match anchor {
            Some(a) => format!("<a:bodyPr anchor=\"{a}\"/>"),
            None => "<a:bodyPr/>".to_string(),
        };
        format!(
            "<p:sp><p:nvSpPr><p:cNvPr id=\"{id}\" name=\"{}\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr>{ph}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"{}\" y=\"{}\"/><a:ext cx=\"{}\" cy=\"{}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr><p:txBody>{body_pr}<a:lstStyle/><a:p><a:r><a:rPr lang=\"en-US\"/><a:t>{}</a:t></a:r><a:endParaRPr lang=\"en-US\"/></a:p></p:txBody></p:sp>",
            esc(name),
            emu(x),
            emu(y),
            emu(w),
            emu(h),
            esc(prompt)
        )
    }

    fn master_xml(&mut self, p: &mut Part) -> String {
        let (w, h) = (self.sw, self.sh);
        let master = self.doc.get("master").cloned().unwrap_or(Value::Null);
        let theme_bg = self.doc.get("theme").and_then(|t| t.get("background")).cloned().unwrap_or(Value::Null);
        let bg_fill = obj(&master, "background").filter(|f| sd(f, "type", "none") != "none").cloned().unwrap_or(theme_bg);
        let bg = self.bg(p, &bg_fill);
        let els = arr(&master, "elements").clone();
        p.next_id = 4;
        p.assign(&els);
        let pre = format!(
            "{}{}",
            Self::ph_sp(2, "Title Placeholder 1", "<p:ph type=\"title\"/>", w * 0.06, h * 0.05, w * 0.88, h * 0.14, "Click to edit Master title style", Some("ctr")),
            Self::ph_sp(3, "Text Placeholder 2", "<p:ph type=\"body\" idx=\"1\"/>", w * 0.06, h * 0.22, w * 0.88, h * 0.70, "Click to edit Master text styles", None)
        );
        let tree = self.sp_tree(p, &pre, &els);
        let mut layout_ids = String::new();
        for i in 0..LAYOUTS.len() {
            let rid = p.rels.add("slideLayout", &format!("../slideLayouts/slideLayout{}.xml", i + 1), false);
            let _ = write!(layout_ids, "<p:sldLayoutId id=\"{}\" r:id=\"{rid}\"/>", 2147483649u64 + i as u64);
        }
        p.rels.add("theme", "../theme/theme1.xml", false);
        let hf = self.hf_xml();
        let mut body_lv = String::new();
        let sizes = [2800, 2400, 2000, 1800, 1800, 1800, 1800, 1800, 1800];
        for (i, sz) in sizes.iter().enumerate() {
            let _ = write!(
                body_lv,
                "<a:lvl{l}pPr marL=\"{}\" indent=\"-228600\" algn=\"l\" defTabSz=\"914400\" rtl=\"0\" eaLnBrk=\"1\" latinLnBrk=\"0\" hangingPunct=\"1\"><a:lnSpc><a:spcPct val=\"90000\"/></a:lnSpc><a:spcBef><a:spcPts val=\"1000\"/></a:spcBef><a:buFont typeface=\"Arial\"/><a:buChar char=\"•\"/><a:defRPr sz=\"{sz}\" kern=\"1200\"><a:solidFill><a:schemeClr val=\"tx1\"/></a:solidFill><a:latin typeface=\"+mn-lt\"/><a:ea typeface=\"+mn-ea\"/><a:cs typeface=\"+mn-cs\"/></a:defRPr></a:lvl{l}pPr>",
                228600 + 457200 * i as i64,
                l = i + 1
            );
        }
        format!(
            "{XML_HEAD}<p:sldMaster xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\"><p:cSld>{bg}{tree}</p:cSld><p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/><p:sldLayoutIdLst>{layout_ids}</p:sldLayoutIdLst>{hf}<p:txStyles><p:titleStyle><a:lvl1pPr algn=\"l\" defTabSz=\"914400\" rtl=\"0\" eaLnBrk=\"1\" latinLnBrk=\"0\" hangingPunct=\"1\"><a:lnSpc><a:spcPct val=\"90000\"/></a:lnSpc><a:spcBef><a:spcPct val=\"0\"/></a:spcBef><a:buNone/><a:defRPr sz=\"4400\" kern=\"1200\"><a:solidFill><a:schemeClr val=\"tx2\"/></a:solidFill><a:latin typeface=\"+mj-lt\"/><a:ea typeface=\"+mj-ea\"/><a:cs typeface=\"+mj-cs\"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>{body_lv}</p:bodyStyle><p:otherStyle><a:defPPr><a:defRPr lang=\"en-US\"/></a:defPPr><a:lvl1pPr marL=\"0\" algn=\"l\" defTabSz=\"914400\" rtl=\"0\" eaLnBrk=\"1\" latinLnBrk=\"0\" hangingPunct=\"1\"><a:defRPr sz=\"1800\" kern=\"1200\"><a:solidFill><a:schemeClr val=\"tx1\"/></a:solidFill><a:latin typeface=\"+mn-lt\"/><a:ea typeface=\"+mn-ea\"/><a:cs typeface=\"+mn-cs\"/></a:defRPr></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>"
        )
    }

    fn layout_xml(&self, i: usize) -> String {
        let (ty, name) = LAYOUTS[i];
        let (w, h) = (self.sw, self.sh);
        let sps = match ty {
            "title" => format!(
                "{}{}",
                Self::ph_sp(2, "Title 1", "<p:ph type=\"ctrTitle\"/>", w * 0.08, h * 0.28, w * 0.84, h * 0.22, "Click to edit Master title style", Some("b")),
                Self::ph_sp(3, "Subtitle 2", "<p:ph type=\"subTitle\" idx=\"1\"/>", w * 0.12, h * 0.53, w * 0.76, h * 0.14, "Click to edit Master subtitle style", None)
            ),
            "obj" => format!(
                "{}{}",
                Self::ph_sp(2, "Title 1", "<p:ph type=\"title\"/>", w * 0.06, h * 0.05, w * 0.88, h * 0.14, "Click to edit Master title style", None),
                Self::ph_sp(3, "Content Placeholder 2", "<p:ph idx=\"1\"/>", w * 0.06, h * 0.22, w * 0.88, h * 0.70, "Click to edit Master text styles", None)
            ),
            "twoObj" => format!(
                "{}{}{}",
                Self::ph_sp(2, "Title 1", "<p:ph type=\"title\"/>", w * 0.06, h * 0.05, w * 0.88, h * 0.14, "Click to edit Master title style", None),
                Self::ph_sp(3, "Content Placeholder 2", "<p:ph sz=\"half\" idx=\"1\"/>", w * 0.06, h * 0.22, w * 0.43, h * 0.70, "Click to edit Master text styles", None),
                Self::ph_sp(4, "Content Placeholder 3", "<p:ph sz=\"half\" idx=\"2\"/>", w * 0.51, h * 0.22, w * 0.43, h * 0.70, "Click to edit Master text styles", None)
            ),
            "titleOnly" => Self::ph_sp(2, "Title 1", "<p:ph type=\"title\"/>", w * 0.06, h * 0.05, w * 0.88, h * 0.14, "Click to edit Master title style", None),
            "secHead" => format!(
                "{}{}",
                Self::ph_sp(2, "Title 1", "<p:ph type=\"title\"/>", w * 0.08, h * 0.36, w * 0.84, h * 0.2, "Click to edit Master title style", Some("b")),
                Self::ph_sp(3, "Text Placeholder 2", "<p:ph type=\"body\" idx=\"1\"/>", w * 0.08, h * 0.57, w * 0.84, h * 0.1, "Click to edit Master text styles", None)
            ),
            _ => String::new(),
        };
        format!(
            "{XML_HEAD}<p:sldLayout xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\" type=\"{ty}\" preserve=\"1\"><p:cSld name=\"{name}\"><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>{sps}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"
        )
    }

    fn notes_master_xml() -> String {
        format!(
            "{XML_HEAD}<p:notesMaster xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\"><p:cSld><p:bg><p:bgRef idx=\"1001\"><a:schemeClr val=\"bg1\"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>\
<p:sp><p:nvSpPr><p:cNvPr id=\"2\" name=\"Slide Image Placeholder 1\"/><p:cNvSpPr><a:spLocks noGrp=\"1\" noRot=\"1\" noChangeAspect=\"1\"/></p:cNvSpPr><p:nvPr><p:ph type=\"sldImg\" idx=\"2\"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"685800\" y=\"1143000\"/><a:ext cx=\"5486400\" cy=\"3086100\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><a:noFill/><a:ln w=\"12700\"><a:solidFill><a:prstClr val=\"black\"/></a:solidFill></a:ln></p:spPr></p:sp>\
<p:sp><p:nvSpPr><p:cNvPr id=\"3\" name=\"Notes Placeholder 2\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr><p:ph type=\"body\" sz=\"quarter\" idx=\"3\"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"685800\" y=\"4400550\"/><a:ext cx=\"5486400\" cy=\"3600450\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr vert=\"horz\" lIns=\"91440\" tIns=\"45720\" rIns=\"91440\" bIns=\"45720\" rtlCol=\"0\"/><a:lstStyle/><a:p><a:pPr lvl=\"0\"/><a:r><a:rPr lang=\"en-US\"/><a:t>Click to edit Master text styles</a:t></a:r></a:p></p:txBody></p:sp>\
</p:spTree></p:cSld><p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/><p:notesStyle><a:lvl1pPr marL=\"0\" algn=\"l\" defTabSz=\"914400\" rtl=\"0\" eaLnBrk=\"1\" latinLnBrk=\"0\" hangingPunct=\"1\"><a:defRPr sz=\"1200\" kern=\"1200\"><a:solidFill><a:schemeClr val=\"tx1\"/></a:solidFill><a:latin typeface=\"+mn-lt\"/><a:ea typeface=\"+mn-ea\"/><a:cs typeface=\"+mn-cs\"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>"
        )
    }

    /// Legacy comment part (ECMA-376 p:cmLst); replies follow their parent comment.
    fn comments_xml(&self, cms: &[Value], authors: &mut Vec<(String, u32)>) -> String {
        let mut x = format!("{XML_HEAD}<p:cmLst xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\">");
        let mut add = |c: &Value, x: &mut String, pos: (f64, f64)| {
            let name = sd(c, "author", "Author").to_string();
            let ai = match authors.iter().position(|a| a.0 == name) {
                Some(i) => i,
                None => {
                    authors.push((name, 0));
                    authors.len() - 1
                }
            };
            authors[ai].1 += 1;
            let idx = authors[ai].1;
            let dt = Self::w3c_date(s(c, "time")).trim_end_matches('Z').to_string() + ".000";
            let _ = write!(
                x,
                "<p:cm authorId=\"{ai}\" dt=\"{dt}\" idx=\"{idx}\"><p:pos x=\"{}\" y=\"{}\"/><p:text>{}</p:text></p:cm>",
                (pos.0 * 6.0).round() as i64,
                (pos.1 * 6.0).round() as i64,
                esc(sd(c, "text", ""))
            );
        };
        for c in cms {
            let pos = (fd(c, "x", 10.0), fd(c, "y", 10.0));
            add(c, &mut x, pos);
            for r in arr(c, "replies") {
                add(r, &mut x, pos);
            }
        }
        x.push_str("</p:cmLst>");
        x
    }

    /// Modern comment part (p188): one `cm` per thread, replies, `status="resolved"`, position.
    fn modern_comments_xml(&self, cms: &[Value], sld_id: u64, creation_id: u64, authors: &mut Vec<String>, ids: &HashMap<String, u32>) -> String {
        let mut x = format!("{XML_HEAD}<p188:cmLst xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p188=\"http://schemas.microsoft.com/office/powerpoint/2018/8/main\">");
        let mut author = |c: &Value| -> String {
            let name = sd(c, "author", "Author").to_string();
            if !authors.contains(&name) {
                authors.push(name.clone());
            }
            Self::guid(&format!("author:{name}"))
        };
        let body = |t: &str| -> String {
            let ps: String = t.split('\n').map(|l| if l.is_empty() { "<a:p><a:endParaRPr lang=\"en-US\"/></a:p>".to_string() } else { format!("<a:p><a:r><a:rPr lang=\"en-US\"/><a:t>{}</a:t></a:r></a:p>", esc(l)) }).collect();
            format!("<p188:txBody><a:bodyPr/><a:lstStyle/>{ps}</p188:txBody>")
        };
        for (i, c) in cms.iter().enumerate() {
            let aid = author(c);
            let id = Self::guid(&format!("cm:{}:{i}:{}", sd(c, "id", ""), sld_id));
            let status = if b(c, "resolved") { " status=\"resolved\"" } else { "" };
            let mut replies = String::new();
            for (k, r) in arr(c, "replies").iter().enumerate() {
                let rid = Self::guid(&format!("rp:{id}:{k}"));
                let raid = author(r);
                let _ = write!(replies, "<p188:reply id=\"{rid}\" authorId=\"{raid}\" created=\"{}\">{}</p188:reply>", Self::w3c_date(s(r, "time")), body(sd(r, "text", "")));
            }
            let replies = if replies.is_empty() { replies } else { format!("<p188:replyLst>{replies}</p188:replyLst>") };
            let _ = write!(
                x,
                "<p188:cm id=\"{id}\" authorId=\"{aid}\"{status} created=\"{}\">{}<p188:pos x=\"{}\" y=\"{}\"/>{replies}{}</p188:cm>",
                Self::w3c_date(s(c, "time")),
                match s(c, "target").and_then(|t| ids.get(t).map(|sp| (t, sp))) {
                    // anchored to a shape: moniker with the shape's id and a16:creationId
                    Some((t, sp)) => format!("<ac:deMkLst xmlns:ac=\"http://schemas.microsoft.com/office/drawing/2013/main/command\" xmlns:pc=\"http://schemas.microsoft.com/office/powerpoint/2013/main/command\"><pc:docMk/><pc:sldMk cId=\"{creation_id}\" sldId=\"{sld_id}\"/><ac:spMk id=\"{sp}\" creationId=\"{}\"/></ac:deMkLst>", Self::guid(&format!("cid:{t}"))),
                    None => format!("<pc:sldMkLst xmlns:pc=\"http://schemas.microsoft.com/office/powerpoint/2013/main/command\"><pc:docMk/><pc:sldMk cId=\"{creation_id}\" sldId=\"{sld_id}\"/></pc:sldMkLst>"),
                },
                emu(fd(c, "x", 10.0)),
                emu(fd(c, "y", 10.0)),
                body(sd(c, "text", ""))
            );
        }
        x.push_str("</p188:cmLst>");
        x
    }

    fn handout_master_xml(&self) -> String {
        format!(
            "{XML_HEAD}<p:handoutMaster xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\"><p:cSld><p:bg><p:bgRef idx=\"1001\"><a:schemeClr val=\"bg1\"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>{}{}</p:spTree></p:cSld><p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/>{}</p:handoutMaster>",
            Self::ph_sp(2, "Date Placeholder 1", "<p:ph type=\"dt\" sz=\"quarter\" idx=\"1\"/>", 384.0, 0.0, 288.0, 48.0, "", None),
            Self::ph_sp(3, "Slide Number Placeholder 2", "<p:ph type=\"sldNum\" sz=\"quarter\" idx=\"3\"/>", 384.0, 1008.0, 288.0, 48.0, "", Some("b")),
            self.hf_xml()
        )
    }

    /// `<p:hf>` from `doc.headerFooter` (empty when the document has none).
    fn hf_xml(&self) -> String {
        let Some(hf) = obj(self.doc, "headerFooter") else { return String::new() };
        let flag = |k: &str| if b(hf, k) { "1" } else { "0" };
        format!("<p:hf sldNum=\"{}\" hdr=\"{}\" ftr=\"{}\" dt=\"{}\"/>", flag("slideNumber"), flag("header"), flag("footer"), flag("date"))
    }

    fn notes_xml(text: &str) -> String {
        let mut paras = String::new();
        for line in text.split('\n') {
            let line = line.trim_end_matches('\r');
            if line.is_empty() {
                paras.push_str("<a:p><a:endParaRPr lang=\"en-US\" dirty=\"0\"/></a:p>");
            } else {
                let _ = write!(paras, "<a:p><a:r><a:rPr lang=\"en-US\" dirty=\"0\"/><a:t>{}</a:t></a:r></a:p>", esc(line));
            }
        }
        Self::notes_xml_paras(&paras)
    }

    /// package textmore: the notes page around already written paragraphs (formatted notes).
    fn notes_xml_paras(paras: &str) -> String {
        format!(
            "{XML_HEAD}<p:notes xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>\
<p:sp><p:nvSpPr><p:cNvPr id=\"2\" name=\"Slide Image Placeholder 1\"/><p:cNvSpPr><a:spLocks noGrp=\"1\" noRot=\"1\" noChangeAspect=\"1\"/></p:cNvSpPr><p:nvPr><p:ph type=\"sldImg\"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>\
<p:sp><p:nvSpPr><p:cNvPr id=\"3\" name=\"Notes Placeholder 2\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr><p:ph type=\"body\" idx=\"1\"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>{paras}</p:txBody></p:sp>\
</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>"
        )
    }

    fn slide_xml(&mut self, p: &mut Part, slide: &Value) -> String {
        // narration recording (Extension: media): a hidden audio shape + slide timing
        let mut els_owned = arr(slide, "elements").clone();
        let mut slide_t = slide.clone();
        if let Some(rec) = obj(slide, "recording") {
            if let Some(m) = s(rec, "media").filter(|m| self.bundle.media(m).is_some()) {
                els_owned.push(serde_json::json!({ "id": "__narration", "type": "media", "kind": "audio", "media": m, "name": "Narration",
                    "x": -40, "y": 0, "w": 32, "h": 32, "rot": 0, "opacity": 1, "hidden": false, "hideIcon": true }));
                let d = fd(rec, "duration", 0.0);
                if d > 0.0 && slide_t.pointer("/transition/advance/after").map(|v| v.is_null()).unwrap_or(true) {
                    if let Some(tr) = slide_t.get_mut("transition").and_then(|t| t.as_object_mut()) {
                        let adv = tr.entry("advance").or_insert(serde_json::json!({ "onClick": true }));
                        adv["after"] = serde_json::json!(d);
                    }
                }
            }
        }
        let slide = &slide_t;
        let els = &els_owned;
        p.assign(els);
        let bg = match obj(slide, "background") {
            Some(f) if sd(f, "type", "none") != "none" => self.bg(p, f),
            _ => String::new(),
        };
        let tree = self.sp_tree(p, "", els);
        let tr = self.transition(slide.get("transition").unwrap_or(&Value::Null));
        let ids = p.ids.clone();
        let is_sp = p.is_sp.clone();
        // element facts for the timing: type, paragraph levels; media nodes
        let mut facts: HashMap<String, (String, Vec<usize>)> = HashMap::new();
        let mut media_nodes: Vec<super::timing::MediaNode> = Vec::new();
        fn walk(list: &[Value], facts: &mut HashMap<String, (String, Vec<usize>)>, media: &mut Vec<(String, Value)>) {
            for e in list {
                let lv: Vec<usize> = e.get("text").map(|t| arr(t, "paragraphs").iter().map(|p| fd(p, "level", 0.0) as usize).collect()).unwrap_or_default();
                if let Some(id) = s(e, "id") {
                    facts.insert(id.to_string(), (sd(e, "type", "").to_string(), lv));
                    if sd(e, "type", "") == "media" {
                        media.push((id.to_string(), e.clone()));
                    }
                }
                walk(arr(e, "children"), facts, media);
            }
        }
        let mut media_els = Vec::new();
        walk(els, &mut facts, &mut media_els);
        for (id, e) in &media_els {
            if let Some(sp) = ids.get(id) {
                media_nodes.push(super::timing::MediaNode {
                    spid: *sp,
                    audio: sd(e, "kind", "video") == "audio",
                    volume: fd(e, "volume", 1.0),
                    muted: b(e, "muted"),
                    hide: b(e, "hideWhenNotPlaying") || b(e, "hideIcon"),
                    loop_: b(e, "loop"),
                });
            }
        }
        let mut anims: Vec<Value> = arr(slide, "animations").clone();
        // media that play automatically: a play call at the start of the slide
        for (id, e) in &media_els {
            let auto = sd(e, "startMode", if b(e, "autoplay") { "auto" } else { "" }) == "auto";
            if auto && !anims.iter().any(|a| s(a, "target") == Some(id.as_str()) && sd(a, "kind", "") == "media") {
                anims.insert(0, serde_json::json!({ "id": format!("auto-{id}"), "target": id, "kind": "media", "effect": "play", "start": "with", "delay": 0, "duration": 0 }));
            }
        }
        // narration recording: a hidden audio shape played at the start of the slide
        if ids.contains_key("__narration") {
            anims.insert(0, serde_json::json!({ "id": "narration", "target": "__narration", "kind": "media", "effect": "play", "start": "with", "delay": 0, "duration": 0 }));
        }
        let timing = super::timing::timing_full(
            &anims,
            &|t: &str| {
                let id = *ids.get(t)?;
                let (ty, paras) = facts.get(t).cloned().unwrap_or_default();
                let bookmarks = media_els.iter().find(|(i, _)| i == t).map(|(_, e)| arr(e, "bookmarks").iter().map(|b| (sd(b, "id", "").to_string(), sd(b, "name", "").to_string())).collect()).unwrap_or_default();
                Some(super::timing::TInfo { spid: id, is_sp: *is_sp.get(&id).unwrap_or(&false), ty, paras, bookmarks })
            },
            &media_nodes,
            self.sw,
            self.sh,
        );
        let mut attrs = String::new();
        if b(slide, "hidden") {
            attrs.push_str(" show=\"0\"");
        }
        if b(slide, "hideMaster") {
            attrs.push_str(" showMasterSp=\"0\"");
        }
        format!(
            "{XML_HEAD}<p:sld xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\"{attrs}><p:cSld>{bg}{tree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>{tr}{timing}<p:extLst>{}</p:extLst></p:sld>",
            ext::stash_xml(&{
                let mut st = slide.clone();
                if let Some(o) = st.as_object_mut() {
                    o.remove("elements");
                }
                st
            })
        )
    }

    fn guid(seed: &str) -> String {
        // FNV-1a based, deterministic
        let mut h: u128 = 0x6c62272e07bb014262b821756295c58d;
        for b in seed.bytes() {
            h ^= b as u128;
            h = h.wrapping_mul(0x0000000001000000000000000000013B);
        }
        let x = format!("{h:032X}");
        format!("{{{}-{}-4{}-8{}-{}}}", &x[0..8], &x[8..12], &x[13..16], &x[17..20], &x[20..32])
    }

    fn w3c_date(v: Option<&str>) -> String {
        let s_ = v.unwrap_or("").trim();
        let ok = s_.len() >= 19 && s_.as_bytes()[4] == b'-' && s_.as_bytes()[10] == b'T' && s_[..19].bytes().enumerate().all(|(i, c)| matches!(i, 4 | 7 | 10 | 13 | 16) || c.is_ascii_digit());
        if ok {
            format!("{}Z", &s_[..19])
        } else {
            "2026-01-01T00:00:00Z".into()
        }
    }

    fn run(mut self) -> Result<Vec<u8>, String> {
        let doc = self.doc;
        let slides = arr(doc, "slides");
        let theme_name = doc.get("theme").and_then(|t| s(t, "name")).unwrap_or("MySpeechMaster").to_string();

        // package master: every master with its layouts (themes 1…N), the notes master (theme N+1) and
        // the handout master (theme N+2) from the document
        let mo = self.write_masters();
        let tn = mo.themes + 1;
        self.add(&format!("ppt/theme/theme{tn}.xml"), self.theme_xml(&theme_name).into_bytes(), Some(CT_THEME));
        let mut np = Part::new(0);
        let nm = self.page_master_xml("notes", &mut np).unwrap_or_else(Self::notes_master_xml);
        self.add("ppt/notesMasters/notesMaster1.xml", nm.into_bytes(), Some(CT_NMASTER));
        np.rels.add("theme", &format!("../theme/theme{tn}.xml"), false);
        self.add("ppt/notesMasters/_rels/notesMaster1.xml.rels", np.rels.xml().into_bytes(), None);
        self.add(&format!("ppt/theme/theme{}.xml", tn + 1), self.theme_xml(&theme_name).into_bytes(), Some(CT_THEME));
        let mut hp = Part::new(0);
        let hm = self.page_master_xml("handout", &mut hp).unwrap_or_else(|| self.handout_master_xml());
        self.add("ppt/handoutMasters/handoutMaster1.xml", hm.into_bytes(), Some(CT_HMASTER));
        hp.rels.add("theme", &format!("../theme/theme{}.xml", tn + 1), false);
        self.add("ppt/handoutMasters/_rels/handoutMaster1.xml.rels", hp.rels.xml().into_bytes(), None);

        // slides
        let mut notes_count = 0;
        let mut authors: Vec<(String, u32)> = Vec::new();
        let mut modern_authors: Vec<String> = Vec::new();
        let mut hidden_count = 0;
        for (i, slide) in slides.iter().enumerate() {
            let num = i + 1;
            let li = layout_index(sd(slide, "layout", "blank"));
            let mut p = Part::new(li);
            p.rels.add("slideLayout", &format!("../slideLayouts/slideLayout{}.xml", mo.layout_for(slide)), false); // package master
            let sx = self.slide_xml(&mut p, slide);
            let notes = sd(slide, "notes", "");
            if !notes.trim().is_empty() {
                notes_count += 1;
                p.rels.add("notesSlide", &format!("../notesSlides/notesSlide{num}.xml"), false);
                // package textmore: formatted notes (slide.notesBody) keep their runs, bullets and links
                let mut np = Part::new(li);
                let rich = slide.get("notesBody").filter(|b| arr(b, "paragraphs").iter().any(|pa| arr(pa, "runs").iter().any(|r| !sd(r, "text", "").is_empty())));
                let xml = match rich {
                    Some(nb) => {
                        let mut paras = String::new();
                        for para in arr(nb, "paragraphs") {
                            let x = self.paragraph(&mut np, para);
                            paras.push_str(&x);
                        }
                        Self::notes_xml_paras(&paras)
                    }
                    None => Self::notes_xml(notes),
                };
                self.add(&format!("ppt/notesSlides/notesSlide{num}.xml"), xml.into_bytes(), Some(CT_NOTES));
                let mut nr = std::mem::take(&mut np.rels);
                nr.add("notesMaster", "../notesMasters/notesMaster1.xml", false);
                nr.add("slide", &format!("../slides/slide{num}.xml"), false);
                self.add(&format!("ppt/notesSlides/_rels/notesSlide{num}.xml.rels"), nr.xml().into_bytes(), None);
            }
            if b(slide, "hidden") {
                hidden_count += 1;
            }
            let cms = arr(slide, "comments");
            let creation_id = 1000 + num as u64 * 7919;
            let mut slide_ext = format!("<p:ext uri=\"{{BB962C8B-B14F-4D97-AF65-F5344CB8AC3E}}\"><p14:creationId xmlns:p14=\"{NS_P14}\" val=\"{creation_id}\"/></p:ext>");
            if !cms.is_empty() {
                // modern comments only: readers show a legacy copy as a second set of comments
                if self.legacy_comments {
                    let xml = self.comments_xml(cms, &mut authors);
                    self.add(&format!("ppt/comments/comment{num}.xml"), xml.into_bytes(), Some(CT_COMMENTS));
                    p.rels.add("comments", &format!("../comments/comment{num}.xml"), false);
                }
                // modern comments: threads, replies, resolved state
                let sld_id = 255 + num as u64;
                let name = format!("modernComment_{sld_id:X}_{}.xml", Self::guid(&format!("mc{num}")).trim_matches(|c| c == '{' || c == '}').replace('-', "").chars().take(8).collect::<String>());
                let mx = self.modern_comments_xml(cms, sld_id, creation_id, &mut modern_authors, &p.ids);
                self.add(&format!("ppt/comments/{name}"), mx.into_bytes(), Some(CT_MODERN_COMMENTS));
                let rid = p.rels.add("http://schemas.microsoft.com/office/2018/10/relationships/comments", &format!("../comments/{name}"), false);
                slide_ext.push_str(&format!("<p:ext uri=\"{{6950BFC3-D8DA-4A85-94F7-54DA5524770B}}\"><p188:commentRel xmlns:p188=\"http://schemas.microsoft.com/office/powerpoint/2018/8/main\" r:id=\"{rid}\"/></p:ext>"));
            }
            let sx = match sx.rfind("</p:extLst></p:sld>") {
                Some(i) => format!("{}{slide_ext}{}", &sx[..i], &sx[i..]),
                None => sx,
            };
            self.add(&format!("ppt/slides/slide{num}.xml"), sx.into_bytes(), Some(CT_SLIDE));
            self.add(&format!("ppt/slides/_rels/slide{num}.xml.rels"), p.rels.xml().into_bytes(), None);
        }

        // presentation
        let mut pr = Rels::default();
        let mut master_lst = String::new();
        for (path, sid) in &mo.masters {
            let rid = pr.add("slideMaster", path, false);
            let _ = write!(master_lst, "<p:sldMasterId id=\"{sid}\" r:id=\"{rid}\"/>");
        }
        pr.add("theme", "theme/theme1.xml", false);
        pr.add("presProps", "presProps.xml", false);
        pr.add("viewProps", "viewProps.xml", false);
        pr.add("tableStyles", "tableStyles.xml", false);
        // package macros: the BASIC macro project of a macro-enabled presentation
        if self.macro_enabled {
            if let Some(bin) = super::basic_project::bin_for_export(doc, self.bundle) {
                pr.add("http://schemas.microsoft.com/office/2006/relationships/vbaProject", "vbaProject.bin", false);
                self.add("ppt/vbaProject.bin", bin, Some(CT_VBA_PROJECT));
            }
        }
        let nm = pr.add("notesMaster", "notesMasters/notesMaster1.xml", false);
        let hm = pr.add("handoutMaster", "handoutMasters/handoutMaster1.xml", false);
        if !modern_authors.is_empty() {
            pr.add("http://schemas.microsoft.com/office/2018/10/relationships/authors", "authors.xml", false);
            let mut x = format!("{XML_HEAD}<p188:authorLst xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p188=\"http://schemas.microsoft.com/office/powerpoint/2018/8/main\">");
            for name in &modern_authors {
                let initials: String = name.split_whitespace().filter_map(|w| w.chars().next()).take(3).collect();
                let _ = write!(x, "<p188:author id=\"{}\" name=\"{}\" initials=\"{}\" userId=\"{}\" providerId=\"None\"/>", Self::guid(&format!("author:{name}")), esc(name), esc(&initials), esc(name));
            }
            x.push_str("</p188:authorLst>");
            self.add("ppt/authors.xml", x.into_bytes(), Some(CT_AUTHORS));
        }
        if !authors.is_empty() {
            pr.add("commentAuthors", "commentAuthors.xml", false);
            let mut x = format!("{XML_HEAD}<p:cmAuthorLst xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\">");
            for (i, (name, last)) in authors.iter().enumerate() {
                let initials: String = name.split_whitespace().filter_map(|w| w.chars().next()).take(3).collect();
                let _ = write!(x, "<p:cmAuthor id=\"{i}\" name=\"{}\" initials=\"{}\" lastIdx=\"{last}\" clrIdx=\"{}\"/>", esc(name), esc(&initials), i % 8);
            }
            x.push_str("</p:cmAuthorLst>");
            self.add("ppt/commentAuthors.xml", x.into_bytes(), Some(CT_COMMENT_AUTHORS));
        }
        let mut sld_ids = String::new();
        let mut sld_id_of = HashMap::new();
        let mut slide_rid: HashMap<String, String> = HashMap::new();
        for i in 0..slides.len() {
            let rid = pr.add("slide", &format!("slides/slide{}.xml", i + 1), false);
            if let Some(id) = s(&slides[i], "id") {
                slide_rid.insert(id.to_string(), rid.clone());
            }
            let sid = 256 + i as u64;
            let _ = write!(sld_ids, "<p:sldId id=\"{sid}\" r:id=\"{rid}\"/>");
            if let Some(id) = s(&slides[i], "id") {
                sld_id_of.insert(id.to_string(), sid);
            }
        }
        let sld_lst = if sld_ids.is_empty() { String::new() } else { format!("<p:sldIdLst>{sld_ids}</p:sldIdLst>") };
        // sections
        let mut ext = String::new();
        let sections = arr(doc, "sections");
        if !sections.is_empty() && !slides.is_empty() {
            let mut starts: Vec<(usize, String, String)> = sections
                .iter()
                .filter_map(|sec| {
                    let st = s(sec, "start")?;
                    let idx = slides.iter().position(|sl| s(sl, "id") == Some(st))?;
                    Some((idx, sd(sec, "name", "Section").to_string(), sd(sec, "id", st).to_string()))
                })
                .collect();
            starts.sort_by_key(|x| x.0);
            starts.dedup_by_key(|x| x.0);
            if !starts.is_empty() {
                if starts[0].0 != 0 {
                    starts.insert(0, (0, "Default Section".into(), "__default".into()));
                }
                let mut secs = String::new();
                for (k, (st, name, sid)) in starts.iter().enumerate() {
                    let end = starts.get(k + 1).map(|x| x.0).unwrap_or(slides.len());
                    let ids: String = (*st..end).map(|i| format!("<p14:sldId id=\"{}\"/>", 256 + i)).collect();
                    let _ = write!(secs, "<p14:section name=\"{}\" id=\"{}\"><p14:sldIdLst>{ids}</p14:sldIdLst></p14:section>", esc(name), Self::guid(sid));
                }
                ext = format!("<p:extLst><p:ext uri=\"{{521415D9-36F7-43E2-AB2F-B90AF26B5E84}}\"><p14:sectionLst xmlns:p14=\"{NS_P14}\">{secs}</p14:sectionLst></p:ext></p:extLst>");
            }
        }
        let doc_stash = {
            let mut st = doc.clone();
            if let Some(o) = st.as_object_mut() {
                o.remove("slides");
                o.remove("master");
                // package macros: a macro-free file carries no macros (readers warn about a macro project)
                if !self.macro_enabled {
                    o.remove("macros");
                } else if let Some(Value::Array(mods)) = o.get_mut("macros").and_then(|m| m.get_mut("modules")) {
                    for m in mods.iter_mut().filter_map(|m| m.as_object_mut()) {
                        m.remove("encoded");
                        m.remove("raw");
                    }
                }
                let mut ids: serde_json::Map<String, Value> = self.media_out.iter().filter(|(k, _)| !k.starts_with('\u{0}')).map(|(k, v)| (format!("ppt/{v}"), Value::String(k.clone()))).collect();
                for (path, mid) in &self.ole_out {
                    ids.insert(format!("ppt/{path}"), Value::String(mid.clone())); // package dnd: the file inside the embedding
                }
                o.insert("_mediaIds".into(), Value::Object(ids));
            }
            ext::stash_xml(&st)
        };
        ext = if ext.is_empty() {
            format!("<p:extLst>{doc_stash}</p:extLst>")
        } else {
            ext.replacen("</p:extLst>", &format!("{doc_stash}</p:extLst>"), 1)
        };
        let cx = emu(self.sw).clamp(914400, 51206400);
        let cy = emu(self.sh).clamp(914400, 51206400);
        // custom shows
        let mut cust = String::new();
        for (i, cs) in arr(doc, "customShows").iter().enumerate() {
            let sl: String = arr(cs, "slides").iter().filter_map(|v| v.as_str()).filter_map(|id| slide_rid.get(id)).map(|r| format!("<p:sld r:id=\"{r}\"/>")).collect();
            let _ = write!(cust, "<p:custShow name=\"{}\" id=\"{i}\"><p:sldLst>{sl}</p:sldLst></p:custShow>", esc(sd(cs, "name", "Custom Show")));
        }
        let cust = if cust.is_empty() { cust } else { format!("<p:custShowLst>{cust}</p:custShowLst>") };
        let sz_type = match doc.get("size").and_then(|z| s(z, "preset")).unwrap_or("") {
            "4:3" if cx == 9144000 && cy == 6858000 => " type=\"screen4x3\"",
            "16:10" if cx == 9144000 && cy == 5715000 => " type=\"screen16x10\"",
            "a4" => " type=\"A4\"",
            "letter" => " type=\"letter\"",
            _ => "",
        };
        let (ncx, ncy) = self.doc.pointer("/notesMaster/size").map(|z| (emu(fd(z, "w", 720.0)), emu(fd(z, "h", 960.0)))).unwrap_or((6858000, 9144000));
        let pres = format!(
            "{XML_HEAD}<p:presentation xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\" saveSubsetFonts=\"1\"><p:sldMasterIdLst>{master_lst}</p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id=\"{nm}\"/></p:notesMasterIdLst><p:handoutMasterIdLst><p:handoutMasterId r:id=\"{hm}\"/></p:handoutMasterIdLst>{sld_lst}<p:sldSz cx=\"{cx}\" cy=\"{cy}\"{sz_type}/><p:notesSz cx=\"{ncx}\" cy=\"{ncy}\"/>{cust}<p:defaultTextStyle><a:defPPr><a:defRPr lang=\"en-US\"/></a:defPPr><a:lvl1pPr marL=\"0\" algn=\"l\" defTabSz=\"914400\" rtl=\"0\" eaLnBrk=\"1\" latinLnBrk=\"0\" hangingPunct=\"1\"><a:defRPr sz=\"1800\" kern=\"1200\"><a:solidFill><a:schemeClr val=\"tx1\"/></a:solidFill><a:latin typeface=\"+mn-lt\"/><a:ea typeface=\"+mn-ea\"/><a:cs typeface=\"+mn-cs\"/></a:defRPr></a:lvl1pPr></p:defaultTextStyle>{ext}</p:presentation>"
        );
        self.add("ppt/presentation.xml", pres.into_bytes(), Some(self.main_ct));
        self.add("ppt/_rels/presentation.xml.rels", pr.xml().into_bytes(), None);

        let settings = doc.get("settings").cloned().unwrap_or(Value::Null);
        let show_mode = if b(&settings, "kiosk") { "<p:kiosk/>" } else if b(&settings, "linksOnly") { "<p:browse showScrollbar=\"0\"/>" } else { "<p:present/>" };   // linksOnly: package designfile
        let loop_attr = if b(&settings, "loop") { " loop=\"1\"" } else { "" };
        // package designfile: pen and laser pointer colours (p14:laserClr)
        let hexv = |k: &str, d: &str| sd(&settings, k, d).trim_start_matches('#').chars().take(6).collect::<String>().to_ascii_uppercase();
        let pen = format!("<a:srgbClr val=\"{}\"/>", hexv("penColor", "#FF0000"));
        let laser = format!("<p:extLst><p:ext uri=\"{{2FDB2607-1784-4EEB-B798-7EB5836EED8A}}\"><p14:showMediaCtrls xmlns:p14=\"http://schemas.microsoft.com/office/powerpoint/2010/main\" val=\"1\"/></p:ext><p:ext uri=\"{{EC167BDD-8182-4AB7-AECC-EB403E3ABB37}}\"><p14:laserClr xmlns:p14=\"http://schemas.microsoft.com/office/powerpoint/2010/main\"><a:srgbClr val=\"{}\"/></p14:laserClr></p:ext></p:extLst>", hexv("laserColor", "#FF0000"));
        let pres_props = format!(
            "{XML_HEAD}<p:presentationPr xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\"><p:showPr{loop_attr} showNarration=\"1\">{show_mode}<p:sldAll/><p:penClr>{pen}</p:penClr>{laser}</p:showPr></p:presentationPr>"
        );
        self.add("ppt/presProps.xml", pres_props.into_bytes(), Some(CT_PRESPROPS));
        let view = format!("{XML_HEAD}<p:viewPr xmlns:a=\"{NS_A}\" xmlns:r=\"{NS_R}\" xmlns:p=\"{NS_P}\"><p:normalViewPr><p:restoredLeft sz=\"15620\"/><p:restoredTop sz=\"94660\"/></p:normalViewPr><p:gridSpacing cx=\"76200\" cy=\"76200\"/></p:viewPr>");
        self.add("ppt/viewProps.xml", view.into_bytes(), Some(CT_VIEWPROPS));
        let ts = tblexport::table_styles_xml(self.doc); // package tables: the styles the deck uses
        self.add("ppt/tableStyles.xml", ts.into_bytes(), Some(CT_TABLESTYLES));

        // doc props
        let title = sd(doc, "title", "");
        let author = sd(doc, "author", "");
        // Extension: collab — document properties and protection flags
        let props = doc.get("properties").cloned().unwrap_or(Value::Null);
        let prop = |k: &str| s(&props, k).filter(|v| !v.trim().is_empty()).map(|v| esc(v));
        let mut core_extra = String::new();
        for (k, tag) in [("subject", "dc:subject"), ("keywords", "cp:keywords"), ("comments", "dc:description"), ("category", "cp:category"), ("status", "cp:contentStatus")] {
            if let Some(v) = prop(k) {
                let _ = write!(core_extra, "<{tag}>{v}</{tag}>");
            }
        }
        let last_by = prop("lastModifiedBy").unwrap_or_else(|| esc(author));
        let mut app_extra = String::new();
        if let Some(v) = prop("manager") {
            let _ = write!(app_extra, "<Manager>{v}</Manager>");
        }
        if let Some(v) = prop("company") {
            let _ = write!(app_extra, "<Company>{v}</Company>");
        }
        let protection = doc.get("protection").cloned().unwrap_or(Value::Null);
        if b(&protection, "readOnlyRecommended") {
            app_extra.push_str("<DocSecurity>2</DocSecurity>");
        }
        let total_time = fd(&props, "editMinutes", 0.0).max(0.0).round() as i64;
        let mut custom_props = String::new();
        let mut pid = 2;
        if b(&protection, "final") {
            let _ = write!(custom_props, "<property fmtid=\"{{D5CDD505-2E9C-101B-9397-08002B2CF9AE}}\" pid=\"{pid}\" name=\"_MarkAsFinal\"><vt:bool>true</vt:bool></property>");
            pid += 1;
        }
        for c in arr(&props, "custom") {
            let name = sd(c, "name", "");
            if name.trim().is_empty() {
                continue;
            }
            let v = c.get("value").map(|v| match v {
                Value::String(x) => x.clone(),
                o => o.to_string(),
            }).unwrap_or_default();
            let val = match sd(c, "type", "text") {
                "number" => format!("<vt:r8>{}</vt:r8>", v.trim().parse::<f64>().unwrap_or(0.0)),
                "date" => format!("<vt:filetime>{}T00:00:00Z</vt:filetime>", esc(&v.chars().take(10).collect::<String>())),
                "yesno" => format!("<vt:bool>{}</vt:bool>", matches!(v.as_str(), "true" | "1" | "yes")),
                _ => format!("<vt:lpwstr>{}</vt:lpwstr>", esc(&v)),
            };
            let _ = write!(custom_props, "<property fmtid=\"{{D5CDD505-2E9C-101B-9397-08002B2CF9AE}}\" pid=\"{pid}\" name=\"{}\">{val}</property>", esc(name));
            pid += 1;
        }
        let core = format!(
            "{XML_HEAD}<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\" xmlns:dcmitype=\"http://purl.org/dc/dcmitype/\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"><dc:title>{}</dc:title>{core_extra}<dc:creator>{}</dc:creator><cp:lastModifiedBy>{}</cp:lastModifiedBy><cp:revision>1</cp:revision><dcterms:created xsi:type=\"dcterms:W3CDTF\">{}</dcterms:created><dcterms:modified xsi:type=\"dcterms:W3CDTF\">{}</dcterms:modified></cp:coreProperties>",
            esc(title),
            esc(author),
            last_by,
            Self::w3c_date(s(doc, "created")),
            Self::w3c_date(s(doc, "modified"))
        );
        self.add("docProps/core.xml", core.into_bytes(), Some(CT_CORE));
        let app = format!(
            "{XML_HEAD}<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\" xmlns:vt=\"http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes\"><TotalTime>{total_time}</TotalTime><Words>0</Words><Application>MySpeechMaster</Application><PresentationFormat>Custom</PresentationFormat><Paragraphs>0</Paragraphs><Slides>{}</Slides><Notes>{notes_count}</Notes><HiddenSlides>{hidden_count}</HiddenSlides><MMClips>0</MMClips><ScaleCrop>false</ScaleCrop><LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged>{app_extra}<AppVersion>16.0000</AppVersion></Properties>",
            slides.len()
        );
        self.add("docProps/app.xml", app.into_bytes(), Some(CT_APP));

        let mut root = Rels::default();
        root.add("officeDocument", "ppt/presentation.xml", false);
        root.add("http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml", false);
        root.add("extended-properties", "docProps/app.xml", false);
        if !custom_props.is_empty() {
            let cx = format!("{XML_HEAD}<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/custom-properties\" xmlns:vt=\"http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes\">{custom_props}</Properties>");
            self.add("docProps/custom.xml", cx.into_bytes(), Some("application/vnd.openxmlformats-officedocument.custom-properties+xml"));
            root.add("custom-properties", "docProps/custom.xml", false);
        }
        // the preview picture as JPEG (Explorer / desktop thumbnails; a reference reader rejected a PNG thumbnail part,
        // presentation programs write docProps/thumbnail.jpeg)
        if let Some(m) = self.bundle.media("__thumbjpg").filter(|m| m.data.starts_with(&[0xFF, 0xD8])) {
            let data = m.data.clone();
            self.add("docProps/thumbnail.jpeg", data, Some("image/jpeg"));
            root.add("http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail", "docProps/thumbnail.jpeg", false);
        }

        // content types
        let mut ct = format!("{XML_HEAD}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>");
        for (ext, mime) in &self.defaults {
            if ext != "xml" && ext != "rels" {
                let _ = write!(ct, "<Default Extension=\"{}\" ContentType=\"{}\"/>", esc(ext), esc(mime));
            }
        }
        for (part, t) in &self.overrides {
            let _ = write!(ct, "<Override PartName=\"{}\" ContentType=\"{t}\"/>", esc(part));
        }
        ct.push_str("</Types>");

        let mut z = ZipWriter::new();
        z.add("[Content_Types].xml", ct.as_bytes(), true)?;
        z.add("_rels/.rels", root.xml().as_bytes(), true)?;
        for (path, data) in &self.files {
            let media = path.starts_with("ppt/media/");
            z.add(path, data, !media)?;
        }
        z.finish()
    }
}

/// package dnd: a local path as a `file:///` URI (Link to file).
fn file_uri(path: &str) -> String {
    let p = path.replace('\\', "/");
    let enc: String = p
        .chars()
        .map(|c| match c {
            ' ' => "%20".to_string(),
            '#' => "%23".to_string(),
            '%' => "%25".to_string(),
            '"' | '<' | '>' => format!("%{:02X}", c as u32),
            _ => c.to_string(),
        })
        .collect();
    if enc.starts_with('/') {
        format!("file://{enc}")
    } else {
        format!("file:///{enc}")
    }
}
