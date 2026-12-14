//! PPTX → bundle. Unknown content is skipped; damaged input gives an error, never a panic.

use super::chart::chart_from_xml;
use super::ext;
use super::geom::from_cust_geom;
use super::timing::animations_from;
use super::*;
use crate::bundle::{Bundle, MediaEntry};
use crate::json::*;
use crate::xml::{self, Node};
use crate::zip::{self, Zip};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

#[path = "tblimport.rs"]
mod tblimport; // package tables: native tables and embedded worksheets
mod masters; // package master: every slide master, its layouts, text styles, notes / handout masters

#[derive(Clone, Debug)]
struct Rel {
    ty: String,
    target: String,
    external: bool,
}

/// Directory of a part path ("ppt/slides/slide1.xml" → "ppt/slides").
fn dir_of(p: &str) -> &str {
    match p.rfind('/') {
        Some(i) => &p[..i],
        None => "",
    }
}

fn resolve(base_part: &str, target: &str) -> String {
    let t = target.split('#').next().unwrap_or(target);
    let t = percent_decode(t);
    if let Some(abs) = t.strip_prefix('/') {
        return abs.to_string();
    }
    let mut parts: Vec<&str> = dir_of(base_part).split('/').filter(|s| !s.is_empty()).collect();
    for seg in t.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    parts.join("/")
}

/// package extras: (provider, video id) of an online-video player address.
fn online_video_id(url: &str) -> (&'static str, String) {
    let lower = url.to_ascii_lowercase();
    let after = |key: &str| -> String {
        lower.find(key).map(|i| url[i + key.len()..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect()).unwrap_or_default()
    };
    if lower.contains("youtube.com/") || lower.contains("youtube-nocookie.com/") || lower.contains("youtu.be/") {
        for k in ["/embed/", "watch?v=", "youtu.be/", "/shorts/", "/v/"] {
            let id = after(k);
            if !id.is_empty() {
                return ("youtube", id);
            }
        }
    }
    if lower.contains("vimeo.com/") {
        let id = after("/video/");
        let id = if id.is_empty() { after("vimeo.com/") } else { id };
        if !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()) {
            return ("vimeo", id);
        }
    }
    if lower.contains("dailymotion.com/") {
        let id = after("/video/");
        if !id.is_empty() {
            return ("dailymotion", id);
        }
    }
    ("other", String::new())
}

fn percent_decode(s: &str) -> String {
    if !s.contains('%') {
        return s.to_string();
    }
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let h = (b[i + 1] as char).to_digit(16);
            let l = (b[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (h, l) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn rels_path(part: &str) -> String {
    let d = dir_of(part);
    let f = &part[d.len()..].trim_start_matches('/');
    if d.is_empty() {
        format!("_rels/{f}.rels")
    } else {
        format!("{d}/_rels/{f}.rels")
    }
}

// --------------------------------------------------------------------------------- colors

fn hex_to_rgb(h: &str) -> (f64, f64, f64) {
    let v = u32::from_str_radix(h.get(0..6).unwrap_or("000000"), 16).unwrap_or(0);
    (((v >> 16) & 255) as f64, ((v >> 8) & 255) as f64, (v & 255) as f64)
}

fn rgb_to_hsl(r: f64, g: f64, b: f64) -> (f64, f64, f64) {
    let (r, g, b) = (r / 255.0, g / 255.0, b / 255.0);
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) / 2.0;
    if (max - min).abs() < 1e-12 {
        return (0.0, 0.0, l);
    }
    let d = max - min;
    let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
    let h = if max == r {
        (g - b) / d + if g < b { 6.0 } else { 0.0 }
    } else if max == g {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    (h / 6.0, s, l)
}

fn hsl_to_rgb(h: f64, s: f64, l: f64) -> (f64, f64, f64) {
    if s <= 0.0 {
        return (l * 255.0, l * 255.0, l * 255.0);
    }
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    let f = |mut t: f64| {
        if t < 0.0 {
            t += 1.0;
        }
        if t > 1.0 {
            t -= 1.0;
        }
        if t < 1.0 / 6.0 {
            p + (q - p) * 6.0 * t
        } else if t < 0.5 {
            q
        } else if t < 2.0 / 3.0 {
            p + (q - p) * (2.0 / 3.0 - t) * 6.0
        } else {
            p
        }
    };
    (f(h + 1.0 / 3.0) * 255.0, f(h) * 255.0, f(h - 1.0 / 3.0) * 255.0)
}

fn fmt_color(r: f64, g: f64, b: f64, a: f64) -> String {
    let c = |v: f64| v.round().clamp(0.0, 255.0) as u8;
    if a < 0.998 {
        format!("#{:02x}{:02x}{:02x}{:02x}", c(r), c(g), c(b), c((a * 255.0).round()))
    } else {
        format!("#{:02x}{:02x}{:02x}", c(r), c(g), c(b))
    }
}

fn preset_color(name: &str) -> &'static str {
    match name {
        "black" => "000000",
        "white" => "FFFFFF",
        "red" => "FF0000",
        "green" => "008000",
        "blue" => "0000FF",
        "yellow" => "FFFF00",
        "cyan" | "aqua" => "00FFFF",
        "magenta" | "fuchsia" => "FF00FF",
        "gray" | "grey" => "808080",
        "darkGray" | "dkGray" => "A9A9A9",
        "lightGray" | "ltGray" => "D3D3D3",
        "orange" => "FFA500",
        "purple" => "800080",
        "navy" => "000080",
        "maroon" => "800000",
        "olive" => "808000",
        "teal" => "008080",
        "silver" => "C0C0C0",
        "lime" => "00FF00",
        _ => "000000",
    }
}

#[derive(Default, Clone)]
struct ThemeInfo {
    name: String,
    scheme: HashMap<String, String>,
    clrmap: HashMap<String, String>,
    major: String,
    minor: String,
    bg_fills: Vec<Node>,
}

impl ThemeInfo {
    fn mapped<'a>(&'a self, name: &'a str) -> &'a str {
        match name {
            "bg1" | "tx1" | "bg2" | "tx2" => self.clrmap.get(name).map(|s| s.as_str()).unwrap_or(match name {
                "bg1" => "lt1",
                "tx1" => "dk1",
                "bg2" => "lt2",
                _ => "dk2",
            }),
            n => n,
        }
    }
    fn theme_ref(&self, name: &str) -> Option<&'static str> {
        let r = match name {
            "bg1" => "bg",
            "tx1" => "text",
            "tx2" => "title",
            "accent1" => "accent1",
            "accent2" => "accent2",
            "accent3" => "accent3",
            "accent4" => "accent4",
            "accent5" => "accent5",
            "accent6" => "accent6",
            "hlink" => "link",
            n => {
                for (k, r) in [("bg1", "bg"), ("tx1", "text"), ("tx2", "title")] {
                    if self.mapped(k) == n {
                        return Some(r);
                    }
                }
                return None;
            }
        };
        Some(r)
    }
    fn hex(&self, name: &str) -> String {
        self.scheme.get(self.mapped(name)).cloned().unwrap_or_else(|| if name.starts_with("bg") || name.starts_with("lt") { "FFFFFF".into() } else { "000000".into() })
    }

    /// A color element (srgbClr, schemeClr …) → model color. `ph` replaces phClr.
    fn color_el(&self, c: &Node, ph: Option<&str>) -> Option<String> {
        let mut theme_ref: Option<&'static str> = None;
        let (mut r, mut g, mut b) = match c.name.as_str() {
            "a:srgbClr" => hex_to_rgb(c.attr("val").unwrap_or("000000")),
            "a:sysClr" => hex_to_rgb(c.attr("lastClr").unwrap_or(if c.attr("val") == Some("window") { "FFFFFF" } else { "000000" })),
            "a:prstClr" => hex_to_rgb(preset_color(c.attr("val").unwrap_or("black"))),
            "a:scrgbClr" => {
                let lin = |k: &str| {
                    let v = (c.attr_f(k).unwrap_or(0.0) / 100000.0).clamp(0.0, 1.0);
                    let s = if v <= 0.0031308 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 };
                    s * 255.0
                };
                (lin("r"), lin("g"), lin("b"))
            }
            "a:hslClr" => hsl_to_rgb(
                c.attr_f("hue").unwrap_or(0.0) / 60000.0 / 360.0,
                c.attr_f("sat").unwrap_or(0.0) / 100000.0,
                c.attr_f("lum").unwrap_or(0.0) / 100000.0,
            ),
            "a:schemeClr" => {
                let v = c.attr("val").unwrap_or("tx1");
                if v == "phClr" {
                    let p = ph.unwrap_or("theme:accent1");
                    if let Some(t) = p.strip_prefix("theme:") {
                        theme_ref = Some(match t {
                            "bg" => "bg",
                            "text" => "text",
                            "title" => "title",
                            "link" => "link",
                            "accent1" => "accent1",
                            "accent2" => "accent2",
                            "accent3" => "accent3",
                            "accent4" => "accent4",
                            "accent5" => "accent5",
                            _ => "accent6",
                        });
                        let sch = match t {
                            "bg" => "bg1",
                            "text" => "tx1",
                            "title" => "tx2",
                            "link" => "hlink",
                            o => o,
                        };
                        hex_to_rgb(&self.hex(sch))
                    } else {
                        let (h, _) = parse_hex_color(p).unwrap_or(("000000".into(), 1.0));
                        hex_to_rgb(&h)
                    }
                } else {
                    theme_ref = self.theme_ref(v);
                    hex_to_rgb(&self.hex(v))
                }
            }
            _ => return None,
        };
        let mut a = 1.0;
        let mut modified = false;
        for m in c.elements() {
            let v = m.attr_f("val").unwrap_or(100000.0) / 100000.0;
            match m.name.as_str() {
                "a:alpha" => a = v.clamp(0.0, 1.0),
                "a:alphaMod" => a = (a * v).clamp(0.0, 1.0),
                "a:alphaOff" => a = (a + v).clamp(0.0, 1.0),
                "a:lumMod" | "a:lumOff" | "a:satMod" | "a:satOff" | "a:hueMod" | "a:hueOff" => {
                    let (mut h, mut s, mut l) = rgb_to_hsl(r, g, b);
                    match m.name.as_str() {
                        "a:lumMod" => l = (l * v).clamp(0.0, 1.0),
                        "a:lumOff" => l = (l + v).clamp(0.0, 1.0),
                        "a:satMod" => s = (s * v).clamp(0.0, 1.0),
                        "a:satOff" => s = (s + v).clamp(0.0, 1.0),
                        "a:hueMod" => h = (h * v).rem_euclid(1.0),
                        _ => h = (h + m.attr_f("val").unwrap_or(0.0) / 60000.0 / 360.0).rem_euclid(1.0),
                    }
                    (r, g, b) = hsl_to_rgb(h, s, l);
                    modified = true;
                }
                "a:tint" => {
                    r += (255.0 - r) * (1.0 - v);
                    g += (255.0 - g) * (1.0 - v);
                    b += (255.0 - b) * (1.0 - v);
                    modified = true;
                }
                "a:shade" => {
                    r *= v;
                    g *= v;
                    b *= v;
                    modified = true;
                }
                "a:inv" => {
                    r = 255.0 - r;
                    g = 255.0 - g;
                    b = 255.0 - b;
                    modified = true;
                }
                "a:gray" => {
                    let y = 0.299 * r + 0.587 * g + 0.114 * b;
                    (r, g, b) = (y, y, y);
                    modified = true;
                }
                _ => {}
            }
        }
        // package fillline: a theme colour with lumMod / lumOff / alpha … keeps its reference and transforms
        if let (Some(t), Some(m)) = (theme_ref, super::fillline::theme_mods_of(c)) {
            return Some(format!("theme:{t};{m}"));
        }
        if let (Some(t), false, true) = (theme_ref, modified, a >= 0.998) {
            return Some(format!("theme:{t}"));
        }
        Some(fmt_color(r, g, b, a))
    }

    /// First color child of `n`.
    fn color_in(&self, n: &Node, ph: Option<&str>) -> Option<String> {
        n.elements().find_map(|c| self.color_el(c, ph))
    }
}

// --------------------------------------------------------------------------------- text defaults

#[derive(Clone, Default, Debug)]
struct Lvl {
    size: Option<f64>,
    algn: Option<String>,
    bullet: Option<Value>,
    color: Option<String>,
    font: Option<String>,
    b: Option<bool>,
    i: Option<bool>,
    lh: Option<f64>,
    sb: Option<f64>,
    sa: Option<f64>,
    indent_px: Option<f64>,
}

type Lvls = Vec<Lvl>;

fn empty_lvls() -> Lvls {
    vec![Lvl::default(); 9]
}

fn merge(base: &mut Lvls, over: &Lvls) {
    for (b, o) in base.iter_mut().zip(over.iter()) {
        macro_rules! m {
            ($f:ident) => {
                if o.$f.is_some() {
                    b.$f = o.$f.clone();
                }
            };
        }
        m!(size);
        m!(algn);
        m!(bullet);
        m!(color);
        m!(font);
        m!(b);
        m!(i);
        m!(lh);
        m!(sb);
        m!(sa);
        m!(indent_px);
    }
}

fn font_name(face: &str) -> Option<String> {
    match face {
        "" => None,
        "+mj-lt" | "+mj-ea" | "+mj-cs" => Some("theme:heading".into()),
        "+mn-lt" | "+mn-ea" | "+mn-cs" => Some("theme:body".into()),
        f => Some(f.to_string()),
    }
}

fn bullet_of(p_pr: &Node) -> Option<Value> {
    if p_pr.child("a:buNone").is_some() {
        return Some(Value::Null);
    }
    if let Some(c) = p_pr.child("a:buChar") {
        return Some(json!({ "type": "char", "char": c.attr("char").unwrap_or("•") }));
    }
    if let Some(a) = p_pr.child("a:buAutoNum") {
        let style = match a.attr("type").unwrap_or("arabicPeriod") {
            "arabicParenR" => "1)",
            "arabicParenBoth" => "(1)",
            "alphaLcPeriod" | "alphaLcParenR" | "alphaLcParenBoth" => "a.",
            "alphaUcPeriod" | "alphaUcParenR" | "alphaUcParenBoth" => "A.",
            "romanLcPeriod" | "romanLcParenR" | "romanLcParenBoth" => "i.",
            "romanUcPeriod" | "romanUcParenR" | "romanUcParenBoth" => "I.",
            _ => "1.",
        };
        return Some(json!({ "type": "num", "style": style, "start": a.attr_f("startAt").unwrap_or(1.0) }));
    }
    if p_pr.child("a:buBlip").is_some() {
        return Some(json!({ "type": "char", "char": "•" }));
    }
    None
}

// --------------------------------------------------------------------------------- placeholders

#[derive(Clone, Default)]
struct PhDef {
    ty: String,
    idx: Option<String>,
    xfrm: Option<(f64, f64, f64, f64)>,
    anchor: Option<String>,
    lvls: Lvls,
}

#[derive(Clone, Default)]
struct Inherit {
    layout: Vec<PhDef>,
    master: Vec<PhDef>,
    title: Lvls,
    body: Lvls,
    other: Lvls,
}

fn ph_kind(ty: &str) -> &str {
    match ty {
        "ctrTitle" | "title" => "title",
        "subTitle" | "body" | "obj" | "" => "body",
        t => t,
    }
}

impl Inherit {
    fn find<'a>(list: &'a [PhDef], ty: &str, idx: Option<&str>) -> Option<&'a PhDef> {
        if let Some(i) = idx {
            if let Some(p) = list.iter().find(|p| p.idx.as_deref() == Some(i) && ph_kind(&p.ty) == ph_kind(ty)) {
                return Some(p);
            }
            if let Some(p) = list.iter().find(|p| p.idx.as_deref() == Some(i)) {
                return Some(p);
            }
        }
        list.iter().find(|p| p.ty == ty).or_else(|| list.iter().find(|p| ph_kind(&p.ty) == ph_kind(ty)))
    }
    /// (xfrm, anchor, merged levels) for a slide placeholder.
    fn resolve(&self, ty: &str, idx: Option<&str>) -> (Option<(f64, f64, f64, f64)>, Option<String>, Lvls) {
        let lp = Self::find(&self.layout, ty, idx);
        let mty = lp.map(|p| p.ty.as_str()).unwrap_or(ty);
        let mp = Self::find(&self.master, mty, None);
        let mut lv = match ph_kind(ty) {
            "title" => self.title.clone(),
            "body" => self.body.clone(),
            _ => self.other.clone(),
        };
        if let Some(m) = mp {
            merge(&mut lv, &m.lvls);
        }
        if let Some(l) = lp {
            merge(&mut lv, &l.lvls);
        }
        let xf = lp.and_then(|p| p.xfrm).or_else(|| mp.and_then(|p| p.xfrm));
        let anchor = lp.and_then(|p| p.anchor.clone()).or_else(|| mp.and_then(|p| p.anchor.clone()));
        (xf, anchor, lv)
    }
}

/// A diagram graphic drawing tree (dsp:) with PresentationML names, so the shape reader can take it.
fn rename_dsp(n: &Node) -> Node {
    let name = match n.name.as_str() {
        "dsp:spTree" => "p:spTree".to_string(),
        "dsp:txXfrm" => "dsp:txXfrm".to_string(),
        other => match other.strip_prefix("dsp:") {
            Some(rest) => format!("p:{rest}"),
            None => other.to_string(),
        },
    };
    Node {
        name,
        attrs: n.attrs.clone(),
        children: n
            .children
            .iter()
            .map(|c| match c {
                crate::xml::Child::El(e) => crate::xml::Child::El(rename_dsp(e)),
                other => other.clone(),
            })
            .collect(),
    }
}

// --------------------------------------------------------------------------------- importer

#[derive(Clone, Copy)]
struct Xf {
    ax: f64,
    bx: f64,
    ay: f64,
    by: f64,
}

impl Xf {
    fn identity() -> Self {
        Xf { ax: 1.0, bx: 0.0, ay: 1.0, by: 0.0 }
    }
}

struct Ctx {
    #[allow(dead_code)]
    path: String,
    rels: HashMap<String, Rel>,
}

struct Importer {
    zip: Zip,
    ct_default: HashMap<String, String>,
    ct_override: HashMap<String, String>,
    media: Vec<MediaEntry>,
    media_meta: Map<String, Value>,
    media_by_path: HashMap<String, String>,
    theme: ThemeInfo,
    sw: f64,
    sh: f64,
    prefix: String,
    counter: u64,
    slide_ids: HashMap<String, String>,
    default_lvls: Lvls,
    media_ids: HashMap<String, String>,
    sld_id_map: HashMap<String, String>,
    /// package master: reading a master / layout / notes or handout master (placeholders stay, with
    /// their type / idx, empty footers too, sample text dropped)
    tpl: bool,
}

fn fnv(data: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    let step = (data.len() / 65536).max(1);
    for b in data.iter().step_by(step) {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h ^ data.len() as u64
}

fn base36(mut v: u64, len: usize) -> String {
    let digits = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut s = Vec::new();
    for _ in 0..len {
        s.push(digits[(v % 36) as usize]);
        v /= 36;
    }
    String::from_utf8(s).unwrap_or_default()
}

pub fn import(data: &[u8]) -> Result<Bundle, String> {
    let zip = zip::read(data).map_err(|e| format!("not a PPTX file: {e}"))?;
    let h = fnv(data);
    let mut im = Importer {
        zip,
        ct_default: HashMap::new(),
        ct_override: HashMap::new(),
        media: Vec::new(),
        media_meta: Map::new(),
        media_by_path: HashMap::new(),
        theme: ThemeInfo::default(),
        sw: 1280.0,
        sh: 720.0,
        prefix: base36(h, 5),
        counter: 0,
        slide_ids: HashMap::new(),
        default_lvls: empty_lvls(),
        media_ids: HashMap::new(),
        sld_id_map: HashMap::new(),
        tpl: false,
    };
    im.run()
}

impl Importer {
    fn new_id(&mut self, kind: &str) -> String {
        self.counter += 1;
        format!("{kind}{}{}", self.prefix, self.counter)
    }

    fn xml(&self, path: &str) -> Option<Node> {
        let b = self.zip.get(path)?;
        xml::parse(b).ok()
    }

    fn rels(&self, part: &str) -> HashMap<String, Rel> {
        let mut m = HashMap::new();
        let Some(root) = self.xml(&rels_path(part)) else { return m };
        for r in root.children_named("Relationship") {
            let (Some(id), Some(t)) = (r.attr("Id"), r.attr("Target")) else { continue };
            let external = r.attr("TargetMode") == Some("External");
            let ty = r.attr("Type").unwrap_or("").rsplit('/').next().unwrap_or("").to_string();
            let target = if external { t.to_string() } else { resolve(part, t) };
            m.insert(id.to_string(), Rel { ty, target, external });
        }
        m
    }

    fn ctx(&self, path: &str) -> Ctx {
        Ctx { path: path.to_string(), rels: self.rels(path) }
    }

    fn mime_of(&self, path: &str) -> String {
        if let Some(ct) = self.ct_override.get(&format!("/{}", path.to_ascii_lowercase())) {
            return ct.clone();
        }
        let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
        let by_ext = mime_for_ext(&ext);
        if by_ext != "application/octet-stream" {
            return by_ext.to_string();
        }
        self.ct_default.get(&ext).cloned().unwrap_or_else(|| by_ext.to_string())
    }

    fn media_for(&mut self, path: &str) -> Option<String> {
        if let Some(id) = self.media_by_path.get(path) {
            return Some(id.clone());
        }
        let data = self.zip.get(path)?.to_vec();
        let id = match self.media_ids.get(path) {
            Some(orig) if !self.media.iter().any(|m| &m.id == orig) => orig.clone(),
            _ => format!("m{}", self.media.len() + 1),
        };
        let mime = self.mime_of(path);
        let name = path.rsplit('/').next().unwrap_or(path).to_string();
        self.media_meta.insert(id.clone(), json!({ "mime": mime, "name": name }));
        self.media.push(MediaEntry { id: id.clone(), mime, data });
        self.media_by_path.insert(path.to_string(), id.clone());
        Some(id)
    }

    fn rel_media(&mut self, ctx: &Ctx, rid: Option<&str>) -> Option<String> {
        let rel = ctx.rels.get(rid?)?.clone();
        if rel.external {
            return None;
        }
        self.media_for(&rel.target)
    }

    // ----------------------------------------------------------------------------- fills & lines

    /// package fillline: DrawingML fill → model fill (gradient kinds and focus, pattern, picture tile /
    /// stretch offsets / transparency).
    fn fill_of(&mut self, n: &Node, ctx: &Ctx, ph: Option<&str>) -> Option<Value> {
        use super::fillline as fl;
        for c in n.elements() {
            match c.name.as_str() {
                "a:noFill" => return Some(json!({ "type": "none" })),
                "a:solidFill" => {
                    let col = self.theme.color_in(c, ph).unwrap_or_else(|| "#000000".into());
                    return Some(json!({ "type": "solid", "color": col }));
                }
                "a:gradFill" => return Some(self.grad_of(c, ph)),
                "a:blipFill" => {
                    let blip = c.child("a:blip");
                    let rid = blip.and_then(|b| b.attr("r:embed"));
                    let Some(mid) = self.rel_media(ctx, rid) else { return Some(json!({ "type": "none" })) };
                    let mut f = json!({ "type": "image", "media": mid.clone(), "mode": "stretch" });
                    if let Some(t) = c.child("a:tile") {
                        f["mode"] = json!("tile");
                        f["tile"] = fl::tile_of(t);
                        if let Some((w, h)) = self.media.iter().find(|m| m.id == mid).and_then(|m| fl::image_size(&m.data)) {
                            f["imgW"] = json!(w);
                            f["imgH"] = json!(h);
                        }
                    } else if let Some(st) = c.child("a:stretch").and_then(fl::stretch_of) {
                        f["stretch"] = st;
                    }
                    if let Some(a) = blip.and_then(|b| b.child("a:alphaModFix")).and_then(|a| a.attr_f("amt")) {
                        f["transparency"] = json!(((1.0 - a / 100000.0) * 1000.0).round() / 1000.0);
                    }
                    if c.attr("rotWithShape") == Some("0") {
                        f["rotWithShape"] = json!(false);
                    }
                    return Some(f);
                }
                "a:pattFill" => {
                    let fg = c.child("a:fgClr").and_then(|f| self.theme.color_in(f, ph)).unwrap_or_else(|| "#000000".into());
                    let bg = c.child("a:bgClr").and_then(|f| self.theme.color_in(f, ph)).unwrap_or_else(|| "#ffffff".into());
                    return Some(json!({ "type": "pattern", "pattern": fl::pattern_name(c.attr("prst").unwrap_or("pct5")), "fg": fg, "bg": bg }));
                }
                _ => {}
            }
        }
        None
    }

    /// `a:gradFill` → { type: 'gradient', kind, angle, focus?, stops, rotWithShape }.
    fn grad_of(&self, c: &Node, ph: Option<&str>) -> Value {
        let mut stops = Vec::new();
        if let Some(gs) = c.child("a:gsLst") {
            for g in gs.children_named("a:gs") {
                let col = self.theme.color_in(g, ph).unwrap_or_else(|| "#000000".into());
                stops.push(json!({ "pos": (g.attr_f("pos").unwrap_or(0.0) / 100000.0).clamp(0.0, 1.0), "color": col }));
            }
        }
        stops.sort_by(|a, b| fd(a, "pos", 0.0).partial_cmp(&fd(b, "pos", 0.0)).unwrap_or(std::cmp::Ordering::Equal));
        let (kind, angle, focus) = super::fillline::grad_kind_of(c);
        let mut f = json!({ "type": "gradient", "kind": kind, "angle": angle, "stops": stops });
        if let Some((x, y)) = focus {
            f["focus"] = json!({ "x": x, "y": y });
        }
        if c.attr("rotWithShape") == Some("0") {
            f["rotWithShape"] = json!(false);
        }
        f
    }

    /// package fillline: `a:ln` → model line (width, colour or gradient, dash, cap, join, compound,
    /// alignment, arrow types and sizes, sketched style).
    fn line_of(&self, ln: Option<&Node>, style_color: Option<String>, style_w: Option<f64>) -> Value {
        use super::fillline as fl;
        let mut color = style_color.clone();
        let mut width = if style_color.is_some() { style_w.unwrap_or(1.0) } else { 0.0 };
        let mut out = json!({ "dash": "solid", "head": "none", "tail": "none" });
        if let Some(l) = ln {
            if let Some(w) = l.attr_f("w") {
                width = w / EMU;
            }
            if l.child("a:noFill").is_some() {
                width = 0.0;
            } else if let Some(sf) = l.child("a:solidFill") {
                color = self.theme.color_in(sf, style_color.as_deref());
                if l.attr_f("w").is_none() && width == 0.0 {
                    width = 1.0;
                }
            } else if let Some(g) = l.child("a:gradFill") {
                let gf = self.grad_of(g, style_color.as_deref());
                color = arr(&gf, "stops").first().and_then(|s| s.get("color")).and_then(|c| c.as_str()).map(|c| c.to_string()).or(color);
                out["fill"] = gf;
                if l.attr_f("w").is_none() && width == 0.0 {
                    width = 1.0;
                }
            }
            if let Some(d) = l.child("a:prstDash").and_then(|d| d.attr("val")) {
                out["dash"] = json!(fl::dash_from_ooxml(d));
            }
            if let Some(c) = l.attr("cap") {
                out["cap"] = json!(fl::cap_from_ooxml(c));
            }
            if let Some(c) = l.attr("cmpd") {
                out["compound"] = json!(fl::compound_from_ooxml(c));
            }
            if l.attr("algn") == Some("in") {
                out["align"] = json!("in");
            }
            if l.child("a:bevel").is_some() {
                out["join"] = json!("bevel");
            } else if l.child("a:miter").is_some() {
                out["join"] = json!("miter");
            }
            for (tag, k, wk, lk) in [("a:headEnd", "head", "headW", "headLen"), ("a:tailEnd", "tail", "tailW", "tailLen")] {
                if let Some(e) = l.child(tag) {
                    let t = match e.attr("type") {
                        Some("arrow") => "arrow",
                        Some("triangle") => "triangle",
                        Some("stealth") => "stealth",
                        Some("oval") => "oval",
                        Some("diamond") => "diamond",
                        _ => "none",
                    };
                    out[k] = json!(t);
                    if t != "none" {
                        out[wk] = json!(fl::arrow_size(e.attr("w").unwrap_or("med")));
                        out[lk] = json!(fl::arrow_size(e.attr("len").unwrap_or("med")));
                    }
                }
            }
            if let Some((kind, seed)) = fl::sketch_of(l) {
                if kind != "none" {
                    out["sketch"] = json!(kind);
                    if let Some(sd) = seed {
                        out["sketchSeed"] = json!(sd);
                    }
                }
            }
        }
        out["color"] = json!(color.unwrap_or_else(|| "theme:text".into()));
        out["width"] = json!((width * 100.0).round() / 100.0);
        out
    }

    /// (fill color, line color, line width px, font color) from `<p:style>`.
    fn style_refs(&self, sp: &Node) -> (Option<Option<String>>, Option<String>, Option<f64>, Option<String>) {
        let Some(st) = sp.child("p:style") else { return (None, None, None, None) };
        let fill = st.child("a:fillRef").map(|f| if f.attr_f("idx").unwrap_or(0.0) > 0.0 { self.theme.color_in(f, None) } else { None });
        let (lc, lw) = match st.child("a:lnRef") {
            Some(l) if l.attr_f("idx").unwrap_or(0.0) > 0.0 => {
                let w = match l.attr_f("idx").unwrap_or(1.0) as i64 {
                    1 => 6350.0,
                    2 => 12700.0,
                    _ => 19050.0,
                } / EMU;
                (self.theme.color_in(l, None), Some(w))
            }
            _ => (None, None),
        };
        let fc = st.child("a:fontRef").and_then(|f| self.theme.color_in(f, None));
        (fill, lc, lw, fc)
    }

    fn effects_of(&self, sp_pr: &Node, el: &mut Value) {
        self.effects_basic(sp_pr, el);
        let th = self.theme.clone();
        ext::read_effects(sp_pr, el, &|c: &Node| th.color_in(c, None));
    }

    fn effects_basic(&self, sp_pr: &Node, el: &mut Value) {
        let Some(e) = sp_pr.child("a:effectLst") else { return };
        if let Some(sh) = e.child("a:outerShdw") {
            let dist = sh.attr_f("dist").unwrap_or(0.0) / EMU;
            let dir = (sh.attr_f("dir").unwrap_or(0.0) / 60000.0).to_radians();
            el["shadow"] = json!({
                "color": self.theme.color_in(sh, None).unwrap_or_else(|| "#00000066".into()),
                "blur": px(sh.attr_f("blurRad").unwrap_or(0.0)),
                "dx": (dist * dir.cos() * 100.0).round() / 100.0,
                "dy": (dist * dir.sin() * 100.0).round() / 100.0
            });
        }
        if let Some(r) = e.child("a:reflection") {
            el["reflection"] = json!({
                "opacity": (r.attr_f("stA").unwrap_or(50000.0) / 100000.0 * 100.0).round() / 100.0,
                "gap": px(r.attr_f("dist").unwrap_or(0.0))
            });
        }
    }

    fn link_of(&self, h: &Node, ctx: &Ctx) -> Option<Value> {
        let mut l = self.link_of_inner(h, ctx)?;
        // package extras: ScreenTip
        if let Some(tip) = h.attr("tooltip").filter(|t| !t.is_empty()) {
            l["tip"] = json!(tip);
        }
        Some(l)
    }

    fn link_of_inner(&self, h: &Node, ctx: &Ctx) -> Option<Value> {
        let action = h.attr("action").unwrap_or("");
        // package extras: custom show (index into p:custShowLst, resolved to an id after it is read)
        if let Some(q) = action.strip_prefix("ppaction://customshow?") {
            let mut id = 0usize;
            let mut ret = false;
            for part in q.split('&') {
                let (k, v) = part.split_once('=').unwrap_or((part, ""));
                match k {
                    "id" => id = v.parse().unwrap_or(0),
                    "return" => ret = v == "true" || v == "1",
                    _ => {}
                }
            }
            return Some(json!({ "kind": "customShow", "showIndex": id, "returnAfter": ret }));
        }
        if let Some(j) = action.strip_prefix("ppaction://hlinkshowjump?jump=") {
            let kind = match j {
                "nextslide" => "next",
                "previousslide" => "prev",
                "firstslide" => "first",
                "lastslide" => "last",
                "endshow" => "end",
                _ => return None,
            };
            return Some(json!({ "kind": kind }));
        }
        let rel = h.attr("r:id").and_then(|r| ctx.rels.get(r))?;
        if action.starts_with("ppaction://hlinksldjump") || rel.ty == "slide" {
            let sid = self.slide_ids.get(&rel.target)?;
            return Some(json!({ "kind": "slide", "slide": sid }));
        }
        if action.starts_with("ppaction://") && !action.is_empty() && rel.ty != "hyperlink" {
            return None;
        }
        // package extras: links to local files (file:// or a relative / absolute path)
        let tg = rel.target.as_str();
        let has_scheme = tg.find(':').map(|i| i > 1 && tg[..i].chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))).unwrap_or(false);
        if let Some(p) = tg.strip_prefix("file:///").or_else(|| tg.strip_prefix("file://")) {
            let p = percent_decode(p);
            let p = if p.len() > 2 && p.as_bytes()[1] == b':' { p.replace('/', "\\") } else if p.starts_with('/') { p } else { format!("/{p}") };
            return Some(json!({ "kind": "file", "path": p }));
        }
        if !has_scheme && !tg.starts_with('#') {
            return Some(json!({ "kind": "file", "path": percent_decode(tg) }));
        }
        Some(json!({ "kind": "url", "url": rel.target }))
    }

    // ----------------------------------------------------------------------------- text

    fn lvls_of(&self, lst: Option<&Node>) -> Lvls {
        let mut out = empty_lvls();
        let Some(lst) = lst else { return out };
        for (i, lv) in out.iter_mut().enumerate() {
            let Some(p) = lst.child(&format!("a:lvl{}pPr", i + 1)) else { continue };
            self.fill_lvl(p, lv);
        }
        out
    }

    fn fill_lvl(&self, p: &Node, lv: &mut Lvl) {
        if let Some(a) = p.attr("algn") {
            lv.algn = Some(a.to_string());
        }
        if let Some(m) = p.attr_f("marL") {
            lv.indent_px = Some(m / EMU);
        }
        if let Some(b) = bullet_of(p) {
            lv.bullet = Some(b);
        }
        if let Some(v) = p.path("a:lnSpc/a:spcPct").and_then(|x| x.attr_f("val")) {
            lv.lh = Some(((v / 100000.0 * 1.2) * 100.0).round() / 100.0);
        }
        if let Some(v) = p.path("a:spcBef/a:spcPts").and_then(|x| x.attr_f("val")) {
            lv.sb = Some(v / 100.0);
        }
        if let Some(v) = p.path("a:spcAft/a:spcPts").and_then(|x| x.attr_f("val")) {
            lv.sa = Some(v / 100.0);
        }
        if let Some(d) = p.child("a:defRPr") {
            if let Some(sz) = d.attr_f("sz") {
                lv.size = Some(sz / 100.0);
            }
            if let Some(b) = d.attr_bool("b") {
                lv.b = Some(b);
            }
            if let Some(i) = d.attr_bool("i") {
                lv.i = Some(i);
            }
            if let Some(c) = d.child("a:solidFill").and_then(|f| self.theme.color_in(f, None)) {
                lv.color = Some(c);
            }
            if let Some(f) = d.child("a:latin").and_then(|l| l.attr("typeface")).and_then(font_name) {
                lv.font = Some(f);
            }
        }
    }

    fn run_of(&self, r_pr: Option<&Node>, text: String, lv: &Lvl, ctx: &Ctx) -> Value {
        let mut run = json!({ "text": text, "b": lv.b.unwrap_or(false), "i": lv.i.unwrap_or(false), "u": false, "s": false, "baseline": 0 });
        if let Some(sz) = lv.size {
            run["size"] = json!(sz);
        }
        if let Some(c) = &lv.color {
            run["color"] = json!(c);
        }
        if let Some(f) = &lv.font {
            run["font"] = json!(f);
        }
        if let Some(rp) = r_pr {
            if let Some(sz) = rp.attr_f("sz") {
                run["size"] = json!(sz / 100.0);
            }
            if let Some(b) = rp.attr_bool("b") {
                run["b"] = json!(b);
            }
            if let Some(i) = rp.attr_bool("i") {
                run["i"] = json!(i);
            }
            if let Some(u) = rp.attr("u") {
                run["u"] = match u {
                    "none" => json!(false),
                    "sng" | "words" => json!(true),
                    "dbl" => json!("dbl"),
                    "heavy" => json!("heavy"),
                    "dotted" | "dottedHeavy" => json!("dotted"),
                    "dash" | "dashHeavy" | "dashLong" | "dashLongHeavy" | "dotDash" | "dotDotDash" => json!("dash"),
                    "wavy" | "wavyHeavy" | "wavyDbl" => json!("wavy"),
                    _ => json!(true),
                };
            }
            if let Some(s) = rp.attr("strike") {
                run["s"] = match s {
                    "noStrike" => json!(false),
                    "dblStrike" => json!("dbl"),
                    _ => json!(true),
                };
            }
            if let Some(l) = rp.attr("lang").filter(|l| !l.is_empty() && *l != "en-US") {
                run["lang"] = json!(l);
            }
            if rp.attr_bool("noProof") == Some(true) {
                run["noProof"] = json!(true);
            }
            if rp.attr("cap") == Some("small") {
                run["smallCaps"] = json!(true);
            }
            if let Some(g) = rp.path("a:effectLst/a:glow") {
                run["glow"] = json!({ "color": self.theme.color_in(g, None).unwrap_or_else(|| "#ffc000".into()), "size": px(g.attr_f("rad").unwrap_or(0.0)) });
            }
            if let Some(uc) = rp.path("a:uFill/a:solidFill").and_then(|f| self.theme.color_in(f, None)) {
                run["uColor"] = json!(uc);
            }
            if let Some(bl) = rp.attr_f("baseline") {
                if bl > 0.0 {
                    run["baseline"] = json!("super");
                } else if bl < 0.0 {
                    run["baseline"] = json!("sub");
                }
            }
            if rp.attr("cap") == Some("all") {
                run["caps"] = json!(true);
            }
            if let Some(spc) = rp.attr_f("spc").filter(|v| *v != 0.0) {
                run["spacing"] = json!((spc / 75.0 * 100.0).round() / 100.0);
            }
            if let Some(c) = rp.child("a:solidFill").or_else(|| rp.child("a:gradFill").and_then(|g| g.find("a:gs"))).and_then(|f| self.theme.color_in(f, None)) {
                run["color"] = json!(c);
            }
            if let Some(h) = rp.child("a:highlight").and_then(|h| self.theme.color_in(h, None)) {
                run["highlight"] = json!(h);
            }
            let face = rp
                .child("a:latin")
                .and_then(|l| l.attr("typeface"))
                .filter(|t| !t.is_empty())
                .or_else(|| rp.child("a:ea").and_then(|l| l.attr("typeface")).filter(|t| !t.is_empty()));
            if let Some(f) = face.and_then(font_name) {
                run["font"] = json!(f);
            }
            if let Some(o) = rp.child("a:ln").filter(|l| l.child("a:noFill").is_none() && l.attr_f("w").is_some()) {
                run["outline"] = json!({ "width": px(o.attr_f("w").unwrap_or(9525.0)), "color": o.child("a:solidFill").and_then(|f| self.theme.color_in(f, None)).unwrap_or_else(|| "#000000".into()) });
            }
            if let Some(l) = rp.child("a:hlinkClick").and_then(|h| self.link_of(h, ctx)) {
                // run links are URL strings when they are web links (see Architecture.md §3)
                if s(&l, "kind") == Some("url") && l.get("tip").is_none() {
                    run["link"] = json!(s(&l, "url").unwrap_or(""));
                } else {
                    run["link"] = l;
                }
            }
        }
        if run.get("size").is_none() {
            run["size"] = json!(18);
        }
        run
    }

    fn text_body(&self, tx: &Node, ctx: &Ctx, base: &Lvls, anchor_default: Option<&str>, default_valign: &str) -> Value {
        let body_pr = tx.child("a:bodyPr");
        let bp = |k: &str| body_pr.and_then(|b| b.attr_f(k));
        let mut lv = base.clone();
        let own = self.lvls_of(tx.child("a:lstStyle"));
        merge(&mut lv, &own);
        let mut paras = Vec::new();
        for p in tx.children_named("a:p") {
            let p_pr = p.child("a:pPr");
            let level = p_pr.and_then(|x| x.attr_f("lvl")).unwrap_or(0.0).clamp(0.0, 8.0) as usize;
            let mut l = lv.get(level).cloned().unwrap_or_default();
            if let Some(pp) = p_pr {
                let mut tmp = Lvl::default();
                self.fill_lvl(pp, &mut tmp);
                let mut v = vec![l];
                merge(&mut v, &[tmp].to_vec());
                l = v.remove(0);
            }
            let mut runs: Vec<Value> = Vec::new();
            for c in p.elements() {
                match c.name.as_str() {
                    "a:r" | "a:fld" => {
                        let t = c.child("a:t").map(|t| t.text()).unwrap_or_default();
                        let mut run = self.run_of(c.child("a:rPr"), t, &l, ctx);
                        // package textmore: date / slide-number fields stay fields
                        if c.name == "a:fld" {
                            if let Some(f) = field_of(c.attr("type").unwrap_or(""), c.child("a:rPr").and_then(|r| r.attr("lang"))) {
                                run["field"] = f;
                            }
                        }
                        runs.push(run);
                    }
                    "mc:AlternateContent" => {
                        // package textmore: an inline equation (a14:m) inside the paragraph
                        let fb = c.child("mc:Fallback").and_then(|f| f.child("a:r"));
                        let fb_text = fb.and_then(|r| r.child("a:t")).map(|t| t.text()).unwrap_or_default();
                        if let Some(m) = c.child("mc:Choice").and_then(|ch| ch.find("a14:m")) {
                            let math = m.find("m:oMath").unwrap_or(m);
                            let latex = ext::omml_to_latex(math).trim().to_string();
                            let mut run = self.run_of(fb.and_then(|r| r.child("a:rPr")), if fb_text.is_empty() { latex.clone() } else { fb_text }, &l, ctx);
                            run["math"] = json!({ "latex": latex });
                            runs.push(run);
                        } else if let Some(r) = fb {
                            let t = r.child("a:t").map(|t| t.text()).unwrap_or_default();
                            runs.push(self.run_of(r.child("a:rPr"), t, &l, ctx));
                        }
                    }
                    "a:br" => {
                        if let Some(last) = runs.last_mut() {
                            let t = format!("{}\n", sd(last, "text", ""));
                            last["text"] = json!(t);
                        } else {
                            runs.push(self.run_of(c.child("a:rPr"), "\n".into(), &l, ctx));
                        }
                    }
                    _ => {}
                }
            }
            // join neighbours with the same formatting (line breaks split runs in OOXML)
            let mut joined: Vec<Value> = Vec::with_capacity(runs.len());
            for r in runs {
                let same = joined.last().map(|prev: &Value| {
                    let strip = |v: &Value| {
                        let mut o = v.clone();
                        o.as_object_mut().map(|m| m.remove("text"));
                        o
                    };
                    strip(prev) == strip(&r) && r.get("field").is_none() && r.get("math").is_none() && prev.get("field").is_none() && prev.get("math").is_none()
                });
                if same == Some(true) {
                    let last = joined.last_mut().unwrap();
                    let t = format!("{}{}", sd(last, "text", ""), sd(&r, "text", ""));
                    last["text"] = json!(t);
                } else {
                    joined.push(r);
                }
            }
            let mut runs = joined;
            if runs.is_empty() {
                runs.push(self.run_of(p.child("a:endParaRPr"), String::new(), &l, ctx));
            }
            let align = match l.algn.as_deref() {
                Some("ctr") => "center",
                Some("r") => "right",
                Some("just") | Some("dist") | Some("justLow") | Some("thaiDist") => "justify",
                _ => "left",
            };
            let mut line_height = l.lh.unwrap_or(1.2);
            if let Some(pts) = p_pr.and_then(|x| x.path("a:lnSpc/a:spcPts")).and_then(|x| x.attr_f("val")) {
                let size = runs.first().and_then(|r| f(r, "size")).unwrap_or(18.0);
                line_height = ((pts / 100.0 / size) * 100.0).round() / 100.0;
            }
            let mut extra = Map::new();
            if let Some(pp) = p_pr {
                if let Some(m) = pp.attr_f("marL") {
                    let def = level as f64 * 48.0 + if l.bullet.as_ref().map(|b| !b.is_null()).unwrap_or(false) { 36.0 } else { 0.0 };
                    if (m / EMU - def).abs() > 0.5 {
                        extra.insert("marL".into(), json!(px(m)));
                    }
                }
                if let Some(i) = pp.attr_f("indent").filter(|v| *v != 0.0 && *v != -342900.0) {
                    extra.insert("indent".into(), json!(px(i)));
                }
                if let Some(pts) = pp.path("a:lnSpc/a:spcPts").and_then(|x| x.attr_f("val")) {
                    extra.insert("lineExact".into(), json!(pts / 100.0));
                }
                if let Some(tl) = pp.child("a:tabLst") {
                    let tabs: Vec<Value> = tl.children_named("a:tab").map(|t| json!({ "pos": px(t.attr_f("pos").unwrap_or(0.0)), "align": t.attr("algn").unwrap_or("l") })).collect();
                    if !tabs.is_empty() {
                        extra.insert("tabs".into(), json!(tabs));
                    }
                }
            }
            paras.push(json!({
                "align": align,
                "level": level,
                "bullet": l.bullet.clone().unwrap_or(Value::Null),
                "lineHeight": line_height,
                "spaceBefore": l.sb.unwrap_or(0.0),
                "spaceAfter": l.sa.unwrap_or(0.0),
                "runs": runs
            }));
            if let Some(o) = paras.last_mut().and_then(|v| v.as_object_mut()) {
                o.extend(extra);
            }
        }
        if paras.is_empty() {
            paras.push(json!({ "align": "left", "level": 0, "bullet": null, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": "", "size": 18 }] }));
        }
        let anchor = body_pr.and_then(|b| b.attr("anchor")).or(anchor_default);
        let v_align = match anchor {
            Some("ctr") => "middle",
            Some("b") => "bottom",
            Some(_) => "top",
            None => default_valign,
        };
        let autofit = match body_pr {
            Some(b) if b.child("a:normAutofit").is_some() => "shrink",
            Some(b) if b.child("a:spAutoFit").is_some() => "resize",
            _ => "none",
        };
        let mut tbx = Map::new();
        if let Some(bpr) = body_pr {
            if let Some(v) = bpr.attr("vert").filter(|v| *v != "horz") {
                tbx.insert("dir".into(), json!(match v {
                    "vert270" => "vert270",
                    "wordArtVert" | "wordArtVertRtl" => "wordArtVert",
                    "eaVert" | "mongolianVert" => "eaVert",
                    _ => "vert",
                }));
            }
            if let Some(w) = bpr.child("a:prstTxWarp").and_then(|w| w.attr("prst")).filter(|p| *p != "textNoShape") {
                let amt = bpr.path("a:prstTxWarp/a:avLst/a:gd").and_then(|g| g.attr("fmla")).and_then(|f| f.strip_prefix("val ")).and_then(|v| v.trim().parse::<f64>().ok()).map(|v| v / 100000.0).unwrap_or(0.5);
                tbx.insert("warp".into(), json!({ "kind": w, "amount": amt }));
            }
            if let Some(g) = bpr.attr_f("spcCol") {
                tbx.insert("colGap".into(), json!(px(g)));
            }
        }
        let mut tb_out = json!({
            "paragraphs": paras,
            "vAlign": v_align,
            "inset": {
                "l": px(bp("lIns").unwrap_or(91440.0)), "t": px(bp("tIns").unwrap_or(45720.0)),
                "r": px(bp("rIns").unwrap_or(91440.0)), "b": px(bp("bIns").unwrap_or(45720.0))
            },
            "autofit": autofit,
            "wrap": body_pr.and_then(|b| b.attr("wrap")) != Some("none"),
            "columns": bp("numCol").unwrap_or(1.0).max(1.0)
        });
        if let Some(o) = tb_out.as_object_mut() {
            o.extend(tbx);
        }
        tb_out
    }

    fn has_text(tb: &Value) -> bool {
        arr(tb, "paragraphs").iter().any(|p| arr(p, "runs").iter().any(|r| !sd(r, "text", "").trim().is_empty()))
    }

    // ----------------------------------------------------------------------------- elements

    fn base(&mut self, ty: &str, nv: Option<&Node>, xf: &Xf, x: Option<(f64, f64, f64, f64)>, rot: f64, fh: bool, fv: bool, ctx: &Ctx) -> Value {
        let (ox, oy, cx, cy) = x.unwrap_or((0.0, 0.0, 0.0, 0.0));
        let id = self.new_id("e");
        let mut el = json!({
            "id": id, "type": ty,
            "name": nv.and_then(|n| n.attr("name")).unwrap_or(""),
            "x": px(xf.ax * ox + xf.bx), "y": px(xf.ay * oy + xf.by),
            "w": px(xf.ax * cx).max(0.0), "h": px(xf.ay * cy).max(0.0),
            "rot": (rot * 100.0).round() / 100.0, "flipH": fh, "flipV": fv,
            "opacity": 1, "locked": false,
            "hidden": nv.and_then(|n| n.attr_bool("hidden")).unwrap_or(false)
        });
        if let Some(l) = nv.and_then(|n| n.child("a:hlinkClick")).and_then(|h| self.link_of(h, ctx)) {
            el["link"] = l;
        }
        let descr = nv.and_then(|n| n.attr("descr")).unwrap_or("");
        let decorative = nv.and_then(|n| n.find("adec:decorative").or_else(|| n.elements().flat_map(|e| e.elements()).flat_map(|e| e.elements()).find(|e| e.name.ends_with("decorative")))).map(|d| d.attr("val") != Some("0")).unwrap_or(false);
        if (!descr.is_empty() && !descr.starts_with("myspeech:")) || decorative {
            el["alt"] = json!({ "text": if descr.starts_with("myspeech:") { "" } else { descr }, "decorative": decorative });
        }
        el
    }

    fn xfrm_of(x: Option<&Node>) -> (Option<(f64, f64, f64, f64)>, f64, bool, bool) {
        let Some(x) = x else { return (None, 0.0, false, false) };
        let off = x.child("a:off");
        let ext = x.child("a:ext");
        let r = if off.is_some() || ext.is_some() {
            Some((
                off.and_then(|o| o.attr_f("x")).unwrap_or(0.0),
                off.and_then(|o| o.attr_f("y")).unwrap_or(0.0),
                ext.and_then(|o| o.attr_f("cx")).unwrap_or(0.0),
                ext.and_then(|o| o.attr_f("cy")).unwrap_or(0.0),
            ))
        } else {
            None
        };
        (r, x.attr_f("rot").unwrap_or(0.0) / 60000.0, x.attr_bool("flipH").unwrap_or(false), x.attr_bool("flipV").unwrap_or(false))
    }

    #[allow(clippy::too_many_arguments)]
    fn elements(&mut self, tree: &Node, ctx: &Ctx, xf: &Xf, inh: &Inherit, out: &mut Vec<Value>, spmap: &mut HashMap<String, String>, skip_ph: bool) {
        for c in tree.elements() {
            let node = if c.name == "mc:AlternateContent" {
                // a 3-D model / zoom in the Choice branch
                if let Some(gf) = c.child("mc:Choice").and_then(|ch| ch.child("p:graphicFrame")).filter(|g| g.find("am3d:model3d").is_some() || g.find("pslz:sldZmObj").is_some() || g.find("pslz:sectionZmObj").is_some()) {
                    if let Some(mut el) = self.choice_frame(gf, ctx, xf) {
                        if let Some(st) = ext::read_own_stash(gf.path("p:nvGraphicFramePr/p:nvPr")) {
                            ext::apply_stash(&mut el, st);
                        }
                        out.push(el);
                    }
                    continue;
                }
                // package draw: ink (p14:contentPart → InkML part) in the Choice branch; the stash of
                // files written by this app sits in the Fallback picture
                if let Some(cp) = c.child("mc:Choice").and_then(|ch| ch.elements().find(|e| e.name.rsplit(':').next() == Some("contentPart"))) {
                    if let Some(mut el) = self.ink(cp, ctx, xf) {
                        if let Some(st) = ext::read_own_stash(c.child("mc:Fallback").and_then(|f| f.child("p:pic")).and_then(|p| p.path("p:nvPicPr/p:nvPr"))) {
                            ext::apply_stash(&mut el, st);
                        }
                        out.push(el);
                        continue;
                    }
                }
                // package charts: an extended chart (cx:chart → chartex part) in the Choice branch
                if let Some(gf) = c.child("mc:Choice").and_then(|ch| ch.child("p:graphicFrame")).filter(|g| g.find("cx:chart").is_some()) {
                    if let Some(mut el) = self.frame(gf, ctx, xf) {
                        if let Some(st) = ext::read_own_stash(gf.path("p:nvGraphicFramePr/p:nvPr")) {
                            ext::apply_stash(&mut el, st);
                        }
                        out.push(el);
                        continue;
                    }
                }
                // an equation (a14:m) in the Choice branch
                if let Some(sp) = c.child("mc:Choice").and_then(|ch| ch.child("p:sp")).filter(|sp| sp.find("a14:m").is_some()) {
                    if let Some(el) = self.equation(sp, ctx, xf) {
                        out.push(el);
                    }
                    continue;
                }
                match c.child("mc:Fallback").or_else(|| c.child("mc:Choice")) {
                    Some(n) => {
                        let mut tmp = Vec::new();
                        self.elements(n, ctx, xf, inh, &mut tmp, spmap, skip_ph);
                        out.extend(tmp);
                        continue;
                    }
                    None => continue,
                }
            } else {
                c
            };
            let r = match node.name.as_str() {
                "p:sp" => self.sp(node, ctx, xf, inh, skip_ph),
                "p:cxnSp" => self.cxn(node, ctx, xf),
                "p:pic" => self.pic(node, ctx, xf, inh, skip_ph),
                "p:graphicFrame" => self.frame(node, ctx, xf),
                "p:grpSp" => self.group(node, ctx, xf, inh, spmap, skip_ph),
                "p:contentPart" | "p14:contentPart" => self.ink(node, ctx, xf), // package draw
                _ => None,
            };
            if let Some(mut el) = r {
                // the MySpeechMaster stash of this element (files written by this app)
                let nv = match node.name.as_str() {
                    "p:sp" => node.path("p:nvSpPr/p:nvPr"),
                    "p:pic" => node.path("p:nvPicPr/p:nvPr"),
                    "p:graphicFrame" => node.path("p:nvGraphicFramePr/p:nvPr"),
                    "p:cxnSp" => node.path("p:nvCxnSpPr/p:nvPr"),
                    "p:grpSp" => node.path("p:nvGrpSpPr/p:nvPr"),
                    _ => None,
                };
                if let Some(st) = ext::read_own_stash(nv) {
                    self.remap_stash_media(&mut el, st);
                }
                if self.tpl {
                    masters::tpl_fix(&mut el, node); // package master
                }
                masters::field_fix(&mut el, node); // package master: slide number / date fields of footers
                let spid = node.find("p:cNvPr").and_then(|n| n.attr("id"));
                if let (Some(spid), Some(id)) = (spid, s(&el, "id")) {
                    spmap.insert(spid.to_string(), id.to_string());
                }
                out.push(el);
            }
        }
    }

    /// Applies a stash; its media ids are the original ones (kept by `_mediaIds`).
    fn remap_stash_media(&mut self, el: &mut Value, st: Value) {
        ext::apply_stash(el, st);
    }

    /// 3-D model (am3d) or Slide / Section Zoom (pslz / psez) graphic frames.
    fn choice_frame(&mut self, gf: &Node, ctx: &Ctx, xf: &Xf) -> Option<Value> {
        let cnv = gf.path("p:nvGraphicFramePr/p:cNvPr");
        let (xfr, rot, fh, fv) = Self::xfrm_of(gf.child("p:xfrm"));
        if let Some(m) = gf.find("am3d:model3d") {
            let mut el = self.base("model3d", cnv, xf, xfr, rot, fh, fv, ctx);
            el["media"] = self.rel_media(ctx, m.attr("r:embed")).map(Value::String).unwrap_or(Value::Null);
            el["format"] = json!("glb");
            el["poster"] = self.rel_media(ctx, m.find("am3d:blip").and_then(|b| b.attr("r:embed"))).map(Value::String).unwrap_or(Value::Null);
            let r = m.find("am3d:rot");
            let deg = |k: &str| ((r.and_then(|r| r.attr_f(k)).unwrap_or(0.0) / 60000.0) * 100.0).round() / 100.0;
            el["orbit"] = json!({ "x": deg("ay"), "y": deg("ax"), "z": deg("az") });
            let z = m.find("am3d:pos").and_then(|p| p.attr_f("z")).unwrap_or(56404194.0).max(1.0);
            el["zoom"] = json!(((56404194.0 / z) * 100.0).round() / 100.0);
            el["pan"] = json!({ "x": 0, "y": 0 });
            el["view"] = json!("custom");
            return Some(el);
        }
        let mut el = self.base("zoom", cnv, xf, xfr, rot, fh, fv, ctx);
        let zp = gf.find("pslz:zmPr").or_else(|| gf.find("psez:zmPr"));
        if let Some(o) = gf.find("pslz:sldZmObj") {
            let sid = o.attr("sldId").unwrap_or("");
            let sld = self.sld_id_map.get(sid).cloned();
            el["target"] = json!({ "kind": "slide", "id": sld });
        } else if let Some(o) = gf.find("psez:sectionZmObj").or_else(|| gf.find("pslz:sectionZmObj")) {
            el["target"] = json!({ "kind": "section", "id": null, "guid": o.attr("sectionId").unwrap_or("") });
        }
        el["returnToZoom"] = json!(zp.and_then(|z| z.attr("returnToParent")) == Some("1"));
        let dur = zp.and_then(|z| z.attr_f("transitionDur")).unwrap_or(1000.0);
        el["zoomTransition"] = json!(dur > 0.0);
        el["duration"] = json!(if dur > 0.0 { dur / 1000.0 } else { 1.0 });
        el["useBackground"] = json!(zp.and_then(|z| z.attr("useBg")) == Some("1"));
        el["image"] = self.rel_media(ctx, zp.and_then(|z| z.find("a:blip")).and_then(|b| b.attr("r:embed"))).map(Value::String).unwrap_or(Value::Null);
        el["line"] = self.line_of(zp.and_then(|z| z.find("a:ln")), None, None);
        Some(el)
    }

    /// package draw: a content part with an InkML part → `ink` element (strokes fitted into its xfrm).
    fn ink(&mut self, cp: &Node, ctx: &Ctx, xf: &Xf) -> Option<Value> {
        let rid = cp.attr("r:id")?;
        let rel = ctx.rels.get(rid)?.clone();
        if rel.external {
            return None;
        }
        let root = self.xml(&rel.target)?;
        let nv = cp.elements().find(|e| e.name.rsplit(':').next() == Some("nvContentPartPr"));
        let cnv = nv.and_then(|n| n.elements().find(|e| e.name.rsplit(':').next() == Some("cNvPr")));
        let (xfr, rot, fh, fv) = Self::xfrm_of(cp.elements().find(|e| e.name.rsplit(':').next() == Some("xfrm")));
        let mut el = self.base("ink", cnv, xf, xfr, rot, fh, fv, ctx);
        let (w, h) = if xfr.is_some() { (Some(fd(&el, "w", 0.0)), Some(fd(&el, "h", 0.0))) } else { (None, None) };
        let f = super::ink::ink_fields(&root, w, h)?;
        for k in ["w", "h", "view", "strokes"] {
            el[k] = f[k].clone();
        }
        // the frame holds the points; the drawn lines reach half their width beyond it
        el["x"] = json!(((fd(&el, "x", 0.0) + fd(&f, "dx", 0.0)) * 100.0).round() / 100.0);
        el["y"] = json!(((fd(&el, "y", 0.0) + fd(&f, "dy", 0.0)) * 100.0).round() / 100.0);
        if el["name"].as_str().map(|n| n.is_empty()).unwrap_or(true) {
            el["name"] = json!("Ink");
        }
        Some(el)
    }

    /// `a14:m` equation shape → `equation` element (LaTeX from the OMML; `omml` kept).
    fn equation(&mut self, sp: &Node, ctx: &Ctx, xf: &Xf) -> Option<Value> {
        let nv = sp.child("p:nvSpPr");
        let cnv = nv.and_then(|n| n.child("p:cNvPr"));
        let (xfr, rot, fh, fv) = Self::xfrm_of(sp.child("p:spPr").and_then(|s| s.child("a:xfrm")));
        let m = sp.find("a14:m")?;
        let math = m.elements().next()?;
        let mut el = self.base("equation", cnv, xf, xfr, rot, fh, fv, ctx);
        el["latex"] = json!(ext::omml_to_latex(math).trim());
        el["omml"] = json!(ext::node_xml(math));
        let rp = sp.find("a:endParaRPr").or_else(|| sp.find("a:rPr"));
        el["fontSize"] = json!(rp.and_then(|r| r.attr_f("sz")).map(|v| v / 100.0).unwrap_or(28.0));
        el["color"] = json!(rp.and_then(|r| r.child("a:solidFill")).and_then(|f| self.theme.color_in(f, None)).unwrap_or_else(|| "theme:text".into()));
        el["display"] = json!(math.name == "m:oMathPara");
        el["align"] = json!(match sp.find("a:pPr").and_then(|p| p.attr("algn")) {
            Some("l") => "left",
            Some("r") => "right",
            _ => "center",
        });
        if let Some(st) = ext::read_own_stash(nv.and_then(|n| n.child("p:nvPr"))) {
            ext::apply_stash(&mut el, st);
        }
        Some(el)
    }

    fn sp(&mut self, sp: &Node, ctx: &Ctx, xf: &Xf, inh: &Inherit, skip_ph: bool) -> Option<Value> {
        let nv = sp.child("p:nvSpPr");
        let cnv = nv.and_then(|n| n.child("p:cNvPr"));
        let ph = nv.and_then(|n| n.path("p:nvPr/p:ph"));
        if skip_ph && ph.is_some() {
            return None;
        }
        let sp_pr = sp.child("p:spPr");
        let (mut xfr, rot, fh, fv) = Self::xfrm_of(sp_pr.and_then(|s| s.child("a:xfrm")));
        let ph_ty = ph.map(|p| p.attr("type").unwrap_or("obj").to_string());
        let ph_idx = ph.and_then(|p| p.attr("idx")).map(|s| s.to_string());
        let (mut lv, mut anchor) = (self.default_lvls.clone(), None);
        if let Some(t) = &ph_ty {
            if matches!(t.as_str(), "dt" | "ftr" | "sldNum" | "hdr") {
                // footer placeholders only when they carry text
                let has = sp.child("p:txBody").map(|t| !t.text().trim().is_empty()).unwrap_or(false);
                if !has && !self.tpl {
                    return None;
                }
            }
            let (x, a, l) = inh.resolve(t, ph_idx.as_deref());
            if xfr.is_none() {
                xfr = x;
            }
            anchor = a;
            lv = l;
        }
        let descr = cnv.and_then(|c| c.attr("descr")).unwrap_or("");
        let (style_fill, style_lc, style_lw, font_color) = self.style_refs(sp);
        if let Some(fc) = &font_color {
            if ph.is_none() {
                for l in lv.iter_mut() {
                    l.color = Some(fc.clone());
                }
            }
        }
        let geom_prst = sp_pr.and_then(|s| s.child("a:prstGeom"));
        let cust = sp_pr.and_then(|s| s.child("a:custGeom"));
        let prst = geom_prst.and_then(|g| g.attr("prst")).unwrap_or("rect");
        let tx_box = nv.and_then(|n| n.child("p:cNvSpPr")).and_then(|c| c.attr_bool("txBox")).unwrap_or(false);
        let locked = nv.and_then(|n| n.path("p:cNvSpPr/a:spLocks")).and_then(|l| l.attr_bool("noMove")).unwrap_or(false);

        if let Some(rest) = descr.strip_prefix("myspeech:icon:") {
            let mut it = rest.splitn(2, ':');
            let mut el = self.base("icon", cnv, xf, xfr, rot, fh, fv, ctx);
            el["icon"] = json!(it.next().unwrap_or("star"));
            el["color"] = json!(it.next().unwrap_or("theme:accent1"));
            el["locked"] = json!(locked);
            return Some(el);
        }
        if descr == "myspeech:picture-placeholder" || ph_ty.as_deref() == Some("pic") {   // package master: the standard empty picture placeholders too
            let mut el = self.base("image", cnv, xf, xfr, rot, fh, fv, ctx);
            el["media"] = Value::Null;
            el["crop"] = json!({ "l": 0, "t": 0, "r": 0, "b": 0 });
            el["filters"] = json!({});
            el["radius"] = json!(0);
            el["line"] = json!({ "color": "#000000", "width": 0, "dash": "solid", "head": "none", "tail": "none" });
            el["mask"] = Value::Null;
            el["placeholder"] = json!("picture");
            if let Some(t) = &ph_ty {
                // package master: an empty picture placeholder of a slide / layout
                el["phType"] = json!(t);
                if let Some(i) = ph_idx.as_deref().and_then(|i| i.parse::<i64>().ok()) {
                    el["phIdx"] = json!(i);
                }
            }
            return Some(el);
        }
        let is_line = cust.is_none() && matches!(prst, "line" | "straightConnector1") || prst.starts_with("bentConnector") || prst.starts_with("curvedConnector");
        if is_line {
            let mut el = self.base("line", cnv, xf, xfr, rot, fh, fv, ctx);
            el["line"] = self.line_of(sp_pr.and_then(|s| s.child("a:ln")), style_lc.or(Some("theme:text".into())), style_lw);
            el["connector"] = Value::Null;
            el["locked"] = json!(locked);
            return Some(el);
        }
        let fill = if sp.attr("useBgFill") == Some("1") { Some(json!({ "type": "slideBg" })) } else { sp_pr.and_then(|s| self.fill_of(s, ctx, None)) };   // package fillline: slide background fill
        let fill = fill.unwrap_or_else(|| match &style_fill {
            Some(Some(c)) => json!({ "type": "solid", "color": c }),
            _ => json!({ "type": "none" }),
        });
        let ln = sp_pr.and_then(|s| s.child("a:ln"));
        let line = self.line_of(ln, style_lc, style_lw);
        let fill_none = sd(&fill, "type", "none") == "none";
        let ty = if cust.is_some() {
            "freeform"
        } else if tx_box || (ph.is_some() && prst == "rect" && fill_none && fd(&line, "width", 0.0) == 0.0) {
            "text"
        } else {
            "shape"
        };
        let mut el = self.base(ty, cnv, xf, xfr, rot, fh, fv, ctx);
        el["locked"] = json!(locked);
        el["fill"] = fill;
        el["line"] = line;
        if let Some(t) = &ph_ty {
            let role = match t.as_str() {
                "title" | "ctrTitle" => Some("title"),
                "subTitle" => Some("subtitle"),
                "body" | "obj" => Some(if ph_idx.as_deref().map(|i| i == "2" || i == "14").unwrap_or(false) { "body2" } else { "body" }),
                "pic" => Some("picture"),
                "dt" => Some("date"),
                "ftr" => Some("footer"),
                "sldNum" => Some("number"),
                _ => None,
            };
            if let Some(r) = role {
                el["placeholder"] = json!(r);
            } else {
                // package master: content / chart / table / diagram graphic / media / online-image placeholders
                el["placeholder"] = json!(format!("ph{}", ph_idx.as_deref().unwrap_or("")));
            }
            el["phType"] = json!(t);
            if let Some(i) = ph_idx.as_deref().and_then(|i| i.parse::<i64>().ok()) {
                el["phIdx"] = json!(i);
            }
        }
        match ty {
            "freeform" => {
                let (_, _, cx, cy) = xfr.unwrap_or((0.0, 0.0, 1.0, 1.0));
                let (path, closed) = cust.map(|g| from_cust_geom(g, cx, cy)).unwrap_or_default();
                el["path"] = json!(path);
                el["closed"] = json!(closed);
            }
            "shape" => {
                el["shape"] = json!(prst);
                // package fillline: formula-engine presets read every adjustment (normalised over its range)
                if let Some(names) = super::presets::preset_adj(prst) {
                    let av = geom_prst.and_then(|g| g.child("a:avLst"));
                    let raw = |n: &str| av.and_then(|a| a.children_named("a:gd").find(|g| g.attr("name") == Some(n))).and_then(|g| g.attr("fmla")?.strip_prefix("val ")?.trim().parse::<f64>().ok());
                    if names.iter().any(|(n, _, _)| raw(n).is_some()) {
                        let defaults: Vec<Option<f64>> = names.iter().map(|(n, _, _)| raw(n)).collect();
                        el["adj"] = json!(names.iter().zip(defaults.iter()).map(|((_, lo, hi), v)| match v { Some(v) => json!((((v - lo) / (hi - lo)).clamp(0.0, 1.0) * 1e6).round() / 1e6), None => Value::Null }).collect::<Vec<_>>());
                    } else {
                        el["adj"] = Value::Null;
                    }
                } else {
                // adj is mapped only for the corner family (see export::corner_adj_name)
                let adj = super::export::corner_adj_name(prst).and_then(|name| {
                    geom_prst?.child("a:avLst")?.children_named("a:gd").find(|g| g.attr("name") == Some(name))?
                        .attr("fmla")?.strip_prefix("val ")?.trim().parse::<f64>().ok()
                });
                el["adj"] = match adj {
                    Some(v) => json!([(v / 10.0).round() / 10000.0]),
                    None => Value::Null,
                };
                }
            }
            _ => {}
        }
        let default_valign = if ty == "shape" { "middle" } else { "top" };
        let tb = sp.child("p:txBody").map(|t| self.text_body(t, ctx, &lv, anchor.as_deref(), default_valign));
        match (ty, tb) {
            ("text", Some(tb)) => el["text"] = tb,
            ("text", None) => el["text"] = json!({ "paragraphs": [{ "align": "left", "level": 0, "bullet": null, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": "", "size": 18 }] }], "vAlign": "top", "inset": { "l": 9.6, "t": 4.8, "r": 9.6, "b": 4.8 }, "autofit": "none", "wrap": true, "columns": 1 }),
            (_, Some(tb)) if Self::has_text(&tb) || ph.is_some() => el["text"] = tb,
            _ => el["text"] = Value::Null,
        }
        if let Some(spp) = sp_pr {
            self.effects_of(spp, &mut el);
        }
        Some(el)
    }

    fn cxn(&mut self, n: &Node, ctx: &Ctx, xf: &Xf) -> Option<Value> {
        let nv = n.child("p:nvCxnSpPr");
        let cnv = nv.and_then(|n| n.child("p:cNvPr"));
        let sp_pr = n.child("p:spPr");
        let (xfr, rot, fh, fv) = Self::xfrm_of(sp_pr.and_then(|s| s.child("a:xfrm")));
        let mut el = self.base("line", cnv, xf, xfr, rot, fh, fv, ctx);
        let (_, lc, lw, _) = self.style_refs(n);
        el["line"] = self.line_of(sp_pr.and_then(|s| s.child("a:ln")), lc.or(Some("theme:text".into())), lw);
        if fd(&el["line"], "width", 0.0) == 0.0 && sp_pr.and_then(|s| s.path("a:ln/a:noFill")).is_none() {
            el["line"]["width"] = json!(1);
        }
        let prst = sp_pr.and_then(|s| s.child("a:prstGeom")).and_then(|g| g.attr("prst")).unwrap_or("line");
        let c = nv.and_then(|n| n.child("p:cNvCxnSpPr"));
        let st = c.and_then(|c| c.child("a:stCxn"));
        let en = c.and_then(|c| c.child("a:endCxn"));
        if st.is_some() || en.is_some() || prst != "line" {
            let kind = if prst.starts_with("bent") {
                "elbow"
            } else if prst.starts_with("curved") {
                "curved"
            } else {
                "straight"
            };
            let end = |e: Option<&Node>| match e {
                Some(e) => json!({ "id": format!("\u{1}spid:{}", e.attr("id").unwrap_or("")), "site": e.attr_f("idx").unwrap_or(0.0) }),
                None => Value::Null,
            };
            el["connector"] = json!({ "from": end(st), "to": end(en), "kind": kind });
        } else {
            el["connector"] = Value::Null;
        }
        el["locked"] = json!(nv.and_then(|n| n.path("p:cNvCxnSpPr/a:cxnSpLocks")).and_then(|l| l.attr_bool("noMove")).unwrap_or(false));
        Some(el)
    }

    fn pic(&mut self, n: &Node, ctx: &Ctx, xf: &Xf, inh: &Inherit, skip_ph: bool) -> Option<Value> {
        let nv = n.child("p:nvPicPr");
        let cnv = nv.and_then(|n| n.child("p:cNvPr"));
        let nv_pr = nv.and_then(|n| n.child("p:nvPr"));
        let ph = nv_pr.and_then(|n| n.child("p:ph"));
        if skip_ph && ph.is_some() {
            return None;
        }
        let sp_pr = n.child("p:spPr");
        let (mut xfr, rot, fh, fv) = Self::xfrm_of(sp_pr.and_then(|s| s.child("a:xfrm")));
        if xfr.is_none() {
            if let Some(p) = ph {
                xfr = inh.resolve(p.attr("type").unwrap_or("pic"), p.attr("idx")).0;
            }
        }
        let blip = n.child("p:blipFill").and_then(|b| b.child("a:blip"));
        // an icon exported by MySpeechMaster (picture with descr myspeech:icon:<name>:<color>)
        if let Some(rest) = cnv.and_then(|c| c.attr("descr")).and_then(|d| d.strip_prefix("myspeech:icon:")) {
            let mut it = rest.splitn(2, ':');
            let mut el = self.base("icon", cnv, xf, xfr, rot, fh, fv, ctx);
            el["icon"] = json!(it.next().unwrap_or("star"));
            el["color"] = json!(it.next().unwrap_or("theme:accent1"));
            if let Some(o) = el.as_object_mut() {
                o.remove("alt");
            }
            return Some(el);
        }
        // video / audio
        let vfile = nv_pr.and_then(|n| n.child("a:videoFile").or_else(|| n.child("a:audioFile")).or_else(|| n.child("a:quickTimeFile")));
        if let Some(vf) = vfile {
            // package extras: an online video (the video relationship is an external http(s) address)
            if let Some(rel) = vf.attr("r:link").and_then(|r| ctx.rels.get(r)).filter(|r| r.external && (r.target.starts_with("http://") || r.target.starts_with("https://") || r.target.starts_with("//"))) {
                let mut el = self.base("onlineVideo", cnv, xf, xfr, rot, fh, fv, ctx);
                let embed = if rel.target.starts_with("//") { format!("https:{}", rel.target) } else { rel.target.clone() };
                let (provider, vid) = online_video_id(&embed);
                el["embed"] = json!(embed.clone());
                el["url"] = json!(match provider {
                    "youtube" => format!("https://www.youtube.com/watch?v={vid}"),
                    "vimeo" => format!("https://vimeo.com/{vid}"),
                    _ => embed.clone(),
                });
                el["provider"] = json!(provider);
                el["videoId"] = json!(vid);
                el["title"] = json!(cnv.and_then(|c| c.attr("title")).unwrap_or(""));
                el["poster"] = self.rel_media(ctx, blip.and_then(|b| b.attr("r:embed"))).map(Value::String).unwrap_or(Value::Null);
                el["start"] = json!(0);
                el["end"] = Value::Null;
                if let Some(t) = nv_pr.and_then(|n| n.find("p14:media")).and_then(|m| m.child("p14:trim")) {
                    el["start"] = json!(t.attr_f("st").unwrap_or(0.0) / 1000.0);
                    if let Some(e) = t.attr_f("end") {
                        el["end"] = json!(e / 1000.0);
                    }
                }
                el["startMode"] = json!("click");
                el.as_object_mut().map(|o| o.remove("link"));
                return Some(el);
            }
            let mut media_rid = None;
            if let Some(m) = nv_pr.and_then(|n| n.find("p14:media")) {
                media_rid = m.attr("r:embed").map(|s| s.to_string());
            }
            let mid = self.rel_media(ctx, media_rid.as_deref()).or_else(|| self.rel_media(ctx, vf.attr("r:link").or_else(|| vf.attr("r:embed"))));
            if let Some(mid) = mid {
                let mut el = self.base("media", cnv, xf, xfr, rot, fh, fv, ctx);
                let mime = self.media.iter().find(|m| m.id == mid).map(|m| m.mime.clone()).unwrap_or_default();
                let kind = if vf.name == "a:audioFile" || mime.starts_with("audio/") { "audio" } else { "video" };
                el["media"] = json!(mid);
                el["kind"] = json!(kind);
                el["autoplay"] = json!(false);
                el["loop"] = json!(false);
                el["muted"] = json!(false);
                el["start"] = json!(0);
                el["end"] = Value::Null;
                if let Some(pm) = self.rel_media(ctx, blip.and_then(|b| b.attr("r:embed"))) {
                    el["poster"] = json!(pm);
                }
                if let Some(m) = nv_pr.and_then(|n| n.find("p14:media")) {
                    if let Some(t) = m.child("p14:trim") {
                        el["start"] = json!(t.attr_f("st").unwrap_or(0.0) / 1000.0);
                        if let Some(e) = t.attr_f("end") {
                            el["end"] = json!(e / 1000.0);
                        }
                    }
                    if let Some(fdx) = m.child("p14:fade") {
                        el["fadeIn"] = json!(fdx.attr_f("in").unwrap_or(0.0) / 1000.0);
                        el["fadeOut"] = json!(fdx.attr_f("out").unwrap_or(0.0) / 1000.0);
                    }
                    if let Some(bl) = m.child("p14:bmkLst") {
                        let bms: Vec<Value> = bl.children_named("p14:bmk").enumerate().map(|(i, b)| json!({ "id": format!("b{}", i + 1), "name": b.attr("name").unwrap_or(""), "time": b.attr_f("time").unwrap_or(0.0) / 1000.0 })).collect();
                        el["bookmarks"] = json!(bms);
                    }
                }
                el.as_object_mut().map(|o| o.remove("link"));
                return Some(el);
            }
        }
        let mut el = self.base("image", cnv, xf, xfr, rot, fh, fv, ctx);
        // prefer the SVG original when present
        let svg_rid = blip.and_then(|b| b.find("asvg:svgBlip").or_else(|| b.elements().find(|e| e.name.ends_with("svgBlip"))).map(|_| ()))
            .and_then(|_| {
                let mut v = Vec::new();
                blip.unwrap().find_all("a:ext", &mut v);
                v.into_iter().find_map(|e| e.elements().find(|x| x.name.ends_with("svgBlip")).and_then(|x| x.attr("r:embed")))
            });
        let mid = self.rel_media(ctx, svg_rid).or_else(|| self.rel_media(ctx, blip.and_then(|b| b.attr("r:embed"))));
        el["media"] = mid.map(Value::String).unwrap_or(Value::Null);
        let src = n.child("p:blipFill").and_then(|b| b.child("a:srcRect"));
        let cv = |k: &str| src.and_then(|s| s.attr_f(k)).unwrap_or(0.0) / 100000.0;
        el["crop"] = json!({ "l": cv("l"), "t": cv("t"), "r": cv("r"), "b": cv("b") });
        let mut filters = Map::new();
        if let Some(b) = blip {
            if b.child("a:grayscl").is_some() {
                filters.insert("grayscale".into(), json!(1));
            }
            if let Some(l) = b.child("a:lum") {
                if let Some(v) = l.attr_f("bright") {
                    filters.insert("brightness".into(), json!(((1.0 + v / 100000.0) * 100.0).round() / 100.0));
                }
                if let Some(v) = l.attr_f("contrast") {
                    filters.insert("contrast".into(), json!(((1.0 + v / 100000.0) * 100.0).round() / 100.0));
                }
            }
            if let Some(a) = b.child("a:alphaModFix").and_then(|a| a.attr_f("amt")) {
                el["opacity"] = json!(((a / 100000.0) * 100.0).round() / 100.0);
            }
        }
        el["filters"] = Value::Object(filters);
        if let Some(b) = blip {
            ext::read_pic(b, &mut el);
        }
        let prst = sp_pr.and_then(|s| s.child("a:prstGeom"));
        let p_name = prst.and_then(|g| g.attr("prst")).unwrap_or("rect");
        el["radius"] = json!(0);
        el["mask"] = Value::Null;
        if p_name == "roundRect" {
            let adj = prst.and_then(|g| g.find("a:gd")).and_then(|g| g.attr("fmla")).and_then(|f| f.strip_prefix("val ")).and_then(|v| v.trim().parse::<f64>().ok()).unwrap_or(16667.0);
            let (_, _, cx, cy) = xfr.unwrap_or((0.0, 0.0, 0.0, 0.0));
            el["radius"] = json!(px(adj / 100000.0 * cx.min(cy) * xf.ax.min(xf.ay)));
        } else if p_name != "rect" {
            el["mask"] = json!(p_name);
            let adj: Vec<Value> = prst.and_then(|g| g.child("a:avLst")).map(|a| a.children_named("a:gd").filter_map(|g| g.attr("fmla")?.strip_prefix("val ")?.trim().parse::<f64>().ok()).map(|v| json!(v / 100000.0)).collect()).unwrap_or_default();
            if !adj.is_empty() {
                el["maskAdj"] = json!(adj);
            }
        }
        let ln = sp_pr.and_then(|s| s.child("a:ln"));
        el["line"] = self.line_of(ln, None, None);
        if let Some(c) = ln.and_then(|l| l.attr("cmpd")).filter(|c| *c != "sng") {
            el["line"]["compound"] = json!(c);
        }
        el["locked"] = json!(nv.and_then(|n| n.path("p:cNvPicPr/a:picLocks")).and_then(|l| l.attr_bool("noMove")).unwrap_or(false));
        if ph.map(|p| p.attr("type") == Some("pic")).unwrap_or(false) {
            el["placeholder"] = json!("picture");
            el["phType"] = json!("pic"); // package master
            if let Some(i) = ph.and_then(|p| p.attr("idx")).and_then(|i| i.parse::<i64>().ok()) {
                el["phIdx"] = json!(i);
            }
        }
        if let Some(spp) = sp_pr {
            self.effects_of(spp, &mut el);
        }
        Some(el)
    }

    fn frame(&mut self, n: &Node, ctx: &Ctx, xf: &Xf) -> Option<Value> {
        let cnv = n.child("p:nvGraphicFramePr").and_then(|n| n.child("p:cNvPr"));
        let (xfr, rot, fh, fv) = Self::xfrm_of(n.child("p:xfrm"));
        let gd = n.path("a:graphic/a:graphicData")?;
        if let Some(tbl) = gd.child("a:tbl") {
            return self.table_from(tbl, cnv, ctx, xf, xfr, rot, fh, fv); // package tables (tblimport.rs)
        }
        if gd.attr("uri") == Some("http://schemas.openxmlformats.org/drawingml/2006/diagram") || gd.child("dgm:relIds").is_some() {
            return self.diagram(gd, cnv, ctx, xf, xfr, rot, fh, fv);
        }
        if let Some(ch) = gd.child("c:chart") {
            let rel = ch.attr("r:id").and_then(|r| ctx.rels.get(r))?.clone();
            let root = self.xml(&rel.target)?;
            let theme = self.theme.clone();
            // embedded workbook (for charts whose caches are missing)
            let crels = self.rels(&rel.target);
            let grid = crels
                .values()
                .find(|r| r.ty == "package" && !r.external)
                .and_then(|r| self.zip.get(&r.target))
                .and_then(|b| crate::xlsx::read(b).ok());
            let chart = chart_from_xml(&root, &|c: &Node| theme.color_in(c, None), grid.as_deref())?;
            let mut el = self.base("chart", cnv, xf, xfr, rot, fh, fv, ctx);
            el["chart"] = chart;
            return Some(el);
        }
        // package charts: chartex part (histogram, Pareto, box & whisker, waterfall, funnel, treemap, sunburst, map)
        if let Some(ch) = gd.child("cx:chart") {
            let rel = ch.attr("r:id").and_then(|r| ctx.rels.get(r))?.clone();
            let root = self.xml(&rel.target)?;
            let theme = self.theme.clone();
            let crels = self.rels(&rel.target);
            let grid = crels.values().find(|r| r.ty == "package" && !r.external).and_then(|r| self.zip.get(&r.target)).and_then(|b| crate::xlsx::read(b).ok());
            let chart = super::chartex::chartex_from_xml(&root, &|c: &Node| theme.color_in(c, None), grid.as_deref())?;
            let mut el = self.base("chart", cnv, xf, xfr, rot, fh, fv, ctx);
            el["chart"] = chart;
            return Some(el);
        }
        // package dnd: embedded OLE objects (Package files, documents …) → attachment elements
        // package tables: an embedded spreadsheet (XLSX) worksheet → worksheet element
        if let Some(el) = gd.find("p:oleObj").and_then(|ole| self.worksheet_from(ole, cnv, ctx, xf, xfr, rot, fh, fv)) {
            return Some(el);
        }
        if let Some(ole) = gd.find("p:oleObj") {
            return self.ole_attachment(gd, ole, cnv, ctx, xf, xfr, rot, fh, fv);
        }
        None
    }

    /// package dnd: an OLE object → `attachment` (file bytes = the Package's file, else the embedded part;
    /// preview = the object's picture).
    #[allow(clippy::too_many_arguments)]
    fn ole_attachment(&mut self, gd: &Node, ole: &Node, cnv: Option<&Node>, ctx: &Ctx, xf: &Xf, xfr: Option<(f64, f64, f64, f64)>, rot: f64, fh: bool, fv: bool) -> Option<Value> {
        let rel = ole.attr("r:id").and_then(|r| ctx.rels.get(r))?.clone();
        if rel.external {
            return None;
        }
        let part = self.zip.get(&rel.target)?.to_vec();
        let (name, data) = match super::ole::package_payload(&part) {
            Some(x) => x,
            None => {
                let base = rel.target.rsplit('/').next().unwrap_or("object.bin").to_string();
                (base, part)
            }
        };
        let id = match self.media_ids.get(&rel.target) {
            Some(orig) if !self.media.iter().any(|m| &m.id == orig) => orig.clone(),
            _ => format!("m{}", self.media.len() + 1),
        };
        let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
        let mime = match mime_for_ext(&ext) {
            "application/octet-stream" => match ext.as_str() {
                "pdf" => "application/pdf",
                "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                "txt" => "text/plain",
                "zip" => "application/zip",
                _ => "application/octet-stream",
            },
            m => m,
        }
        .to_string();
        let size = data.len();
        self.media_meta.insert(id.clone(), json!({ "mime": mime, "name": name }));
        self.media.push(MediaEntry { id: id.clone(), mime: mime.clone(), data });
        let preview = gd.find("p:pic").and_then(|pic| pic.find("a:blip")).and_then(|b| b.attr("r:embed")).map(|r| r.to_string());
        let preview = self.rel_media(ctx, preview.as_deref());
        let mut el = self.base("attachment", cnv, xf, xfr, rot, fh, fv, ctx);
        el["media"] = json!(id);
        el["preview"] = preview.map(Value::String).unwrap_or(Value::Null);
        el["fileName"] = json!(name);
        el["fileSize"] = json!(size);
        el["fileMime"] = json!(mime);
        el["display"] = json!(if ole.attr_bool("showAsIcon").unwrap_or(false) { "icon" } else { "preview" });
        el["linkPath"] = Value::Null;
        // package limits: embedded presentations / slides (the part is the package itself)
        if ole.attr("progId").map(|p| p.starts_with("PowerPoint.Show") || p.starts_with("PowerPoint.Slide")).unwrap_or(false) && el["fileName"].as_str().map(|n| n.ends_with(".pptx") || n.ends_with(".sldx")).unwrap_or(false) {
            el["embedKind"] = json!("presentation");
            el["display"] = json!("preview");
        }
        Some(el)
    }

    /// Diagram graphics: the pre-rendered drawing part (dsp:) becomes a group of shapes; without one,
    /// the data model's text points are laid out as a list.
    #[allow(clippy::too_many_arguments)]
    fn diagram(&mut self, gd: &Node, cnv: Option<&Node>, ctx: &Ctx, xf: &Xf, xfr: Option<(f64, f64, f64, f64)>, rot: f64, fh: bool, fv: bool) -> Option<Value> {
        let ids = gd.child("dgm:relIds")?;
        let dm_path = ids.attr("r:dm").and_then(|r| ctx.rels.get(r)).map(|r| r.target.clone());
        let dm = dm_path.as_deref().and_then(|p| self.xml(p));
        // drawing: dsp:dataModelExt relId (a slide relationship), else drawingN beside dataN
        let mut drawing_path = dm
            .as_ref()
            .and_then(|d| d.find("dsp:dataModelExt"))
            .and_then(|e| e.attr("relId"))
            .and_then(|r| ctx.rels.get(r))
            .map(|r| r.target.clone());
        if drawing_path.is_none() {
            drawing_path = dm_path.as_ref().map(|p| p.replace("/data", "/drawing")).filter(|p| self.zip.get(p).is_some());
        }
        // items and their tree depth (package extras: diagram.levels) from the data model
        // package limits: assistants (`type="asst"`) are nodes too; their item indexes → diagram.assist
        let (items, levels, assist): (Vec<String>, Vec<usize>, Vec<usize>) = dm
            .as_ref()
            .map(|d| {
                let mut pts = Vec::new();
                d.find_all("dgm:pt", &mut pts);
                let mut cx = Vec::new();
                d.find_all("dgm:cxn", &mut cx);
                let parent: HashMap<String, String> = cx
                    .iter()
                    .filter(|c| matches!(c.attr("type"), None | Some("parOf")))
                    .filter_map(|c| Some((c.attr("destId")?.to_string(), c.attr("srcId")?.to_string())))
                    .collect();
                let nodes: std::collections::HashSet<String> = pts.iter().filter(|p| matches!(p.attr("type"), None | Some("node") | Some("asst"))).filter_map(|p| p.attr("modelId").map(|s| s.to_string())).collect();
                let depth = |id: &str| {
                    let mut n = 0usize;
                    let mut cur = id.to_string();
                    while let Some(p) = parent.get(&cur) {
                        if !nodes.contains(p) || n > 16 {
                            break;
                        }
                        n += 1;
                        cur = p.clone();
                    }
                    n
                };
                let list: Vec<(String, usize, bool)> = pts
                    .iter()
                    .filter(|p| matches!(p.attr("type"), None | Some("node") | Some("asst")))
                    .map(|p| (p.child("dgm:t").map(|t| {
                        let mut ps = Vec::new();
                        t.find_all("a:p", &mut ps);
                        ps.iter().map(|q| q.text()).collect::<Vec<_>>().join("\n")
                    }).unwrap_or_default(), depth(p.attr("modelId").unwrap_or("")), p.attr("type") == Some("asst")))
                    .filter(|(t, _, _)| !t.trim().is_empty())
                    .collect();
                let assist = list.iter().enumerate().filter(|(_, x)| x.2).map(|(i, _)| i).collect();
                let (items, levels) = list.into_iter().map(|(t, l, _)| (t, l)).unzip();
                (items, levels, assist)
            })
            .unwrap_or_default();
        let layout = ids
            .attr("r:lo")
            .and_then(|r| ctx.rels.get(r))
            .and_then(|r| self.xml(&r.target))
            .and_then(|l| l.attr("uniqueId").map(|u| u.to_string()))
            .unwrap_or_default();
        let kind = {
            let l = layout.to_ascii_lowercase();
            if l.contains("cycle") { "cycle" } else if l.contains("hierarchy") || l.contains("orgchart") { "hierarchy" } else if l.contains("pyramid") { "pyramid" } else if l.contains("matrix") { "matrix" } else if l.contains("venn") { "venn" } else if l.contains("process") || l.contains("chevron") || l.contains("arrow") { "process" } else if l.contains("timeline") { "timeline" } else { "list" }
        };
        let (ox, oy, cx, cy) = xfr.unwrap_or((0.0, 0.0, 0.0, 0.0));
        let mut el = self.base("group", cnv, xf, xfr, rot, fh, fv, ctx);
        let mut children = Vec::new();
        if let Some(dp) = drawing_path {
            if let Some(d) = self.xml(&dp) {
                let tree = d.find("dsp:spTree").map(|t| rename_dsp(t));
                if let Some(tree) = tree {
                    let dctx = self.ctx(&dp);
                    let child_xf = Xf { ax: xf.ax, bx: xf.ax * ox + xf.bx, ay: xf.ay, by: xf.ay * oy + xf.by };
                    let inh = Inherit { other: self.default_lvls.clone(), title: self.default_lvls.clone(), body: self.default_lvls.clone(), ..Default::default() };
                    let mut spmap = HashMap::new();
                    self.elements(&tree, &dctx, &child_xf, &inh, &mut children, &mut spmap, false);
                }
            }
        }
        if children.is_empty() && !items.is_empty() {
            // fallback: a simple vertical list in the frame
            let n = items.len() as f64;
            let (fx, fy, fw, fhh) = (px(xf.ax * ox + xf.bx), px(xf.ay * oy + xf.by), px(xf.ax * cx), px(xf.ay * cy));
            let gap = 8.0;
            let h = ((fhh - gap * (n - 1.0)) / n).max(10.0);
            for (i, t) in items.iter().enumerate() {
                let id = self.new_id("e");
                children.push(json!({
                    "id": id, "type": "shape", "name": t, "x": fx, "y": fy + i as f64 * (h + gap), "w": fw, "h": h,
                    "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false,
                    "shape": "roundRect", "adj": null,
                    "fill": { "type": "solid", "color": format!("theme:accent{}", i % 6 + 1) },
                    "line": { "color": "#ffffff", "width": 0, "dash": "solid", "head": "none", "tail": "none" },
                    "text": { "paragraphs": [{ "align": "center", "level": 0, "bullet": null, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": t, "size": 18, "color": "#ffffff", "b": true }] }],
                              "vAlign": "middle", "inset": { "l": 8, "t": 4, "r": 8, "b": 4 }, "autofit": "shrink", "wrap": true, "columns": 1 }
                }));
            }
        }
        if children.is_empty() {
            return None;
        }
        if s(&el, "name").map(|n| n.is_empty()).unwrap_or(true) {
            el["name"] = json!(format!("Diagram {kind}"));
        }
        el["children"] = json!(children);
        el["diagram"] = json!({ "kind": kind, "items": items, "levels": levels, "layout": layout });
        if !assist.is_empty() {
            el["diagram"]["assist"] = json!(assist);
        }
        Some(el)
    }

    fn group(&mut self, n: &Node, ctx: &Ctx, xf: &Xf, inh: &Inherit, spmap: &mut HashMap<String, String>, skip_ph: bool) -> Option<Value> {
        let cnv = n.child("p:nvGrpSpPr").and_then(|n| n.child("p:cNvPr"));
        let gx = n.child("p:grpSpPr").and_then(|g| g.child("a:xfrm"));
        let (xfr, rot, fh, fv) = Self::xfrm_of(gx);
        let (ox, oy, cx, cy) = xfr.unwrap_or((0.0, 0.0, 0.0, 0.0));
        let ch_off = gx.and_then(|g| g.child("a:chOff"));
        let ch_ext = gx.and_then(|g| g.child("a:chExt"));
        let chx = ch_off.and_then(|c| c.attr_f("x")).unwrap_or(ox);
        let chy = ch_off.and_then(|c| c.attr_f("y")).unwrap_or(oy);
        let chw = ch_ext.and_then(|c| c.attr_f("cx")).filter(|v| *v > 0.0).unwrap_or(cx.max(1.0));
        let chh = ch_ext.and_then(|c| c.attr_f("cy")).filter(|v| *v > 0.0).unwrap_or(cy.max(1.0));
        let kx = if chw > 0.0 && cx > 0.0 { cx / chw } else { 1.0 };
        let ky = if chh > 0.0 && cy > 0.0 { cy / chh } else { 1.0 };
        let child_xf = Xf { ax: xf.ax * kx, bx: xf.ax * (ox - chx * kx) + xf.bx, ay: xf.ay * ky, by: xf.ay * (oy - chy * ky) + xf.by };
        let mut el = self.base("group", cnv, xf, xfr, rot, fh, fv, ctx);
        let mut children = Vec::new();
        self.elements(n, ctx, &child_xf, inh, &mut children, spmap, skip_ph);
        if children.is_empty() {
            return None;
        }
        el["children"] = json!(children);
        Some(el)
    }

    // ----------------------------------------------------------------------------- parts

    fn bg_of(&mut self, c_sld: Option<&Node>, ctx: &Ctx) -> Option<Value> {
        let bg = c_sld?.child("p:bg")?;
        if let Some(pr) = bg.child("p:bgPr") {
            return self.fill_of(pr, ctx, None);
        }
        if let Some(r) = bg.child("p:bgRef") {
            let col = self.theme.color_in(r, None);
            let idx = r.attr_f("idx").unwrap_or(1001.0) as usize;
            if idx >= 1001 {
                if let Some(fill_node) = self.theme.bg_fills.get(idx - 1001).cloned() {
                    let wrapper = Node { name: "w".into(), attrs: vec![], children: vec![crate::xml::Child::El(fill_node)] };
                    if let Some(f) = self.fill_of(&wrapper, ctx, col.as_deref()) {
                        return Some(f);
                    }
                }
            }
            return col.map(|c| json!({ "type": "solid", "color": c }));
        }
        None
    }

    fn ph_defs(&self, tree: Option<&Node>) -> Vec<PhDef> {
        let mut out = Vec::new();
        let Some(tree) = tree else { return out };
        let mut sps = Vec::new();
        tree.find_all("p:sp", &mut sps);
        let mut pics = Vec::new();
        tree.find_all("p:pic", &mut pics);
        sps.extend(pics);
        for sp in sps {
            let Some(ph) = sp.find("p:ph") else { continue };
            let (xf, _, _, _) = Self::xfrm_of(sp.child("p:spPr").and_then(|s| s.child("a:xfrm")));
            let tx = sp.child("p:txBody");
            out.push(PhDef {
                ty: ph.attr("type").unwrap_or("obj").to_string(),
                idx: ph.attr("idx").map(|s| s.to_string()),
                xfrm: xf,
                anchor: tx.and_then(|t| t.child("a:bodyPr")).and_then(|b| b.attr("anchor")).map(|s| s.to_string()),
                lvls: self.lvls_of(tx.and_then(|t| t.child("a:lstStyle"))),
            });
        }
        out
    }

    fn fix_connectors(v: &mut Value, spmap: &HashMap<String, String>) {
        match v {
            Value::Object(o) => {
                if let Some(Value::String(id)) = o.get("id") {
                    if let Some(sp) = id.strip_prefix("\u{1}spid:") {
                        let new = spmap.get(sp).cloned().map(Value::String).unwrap_or(Value::Null);
                        o.insert("id".into(), new);
                    }
                }
                for (_, c) in o.iter_mut() {
                    Self::fix_connectors(c, spmap);
                }
                // a connector end that lost its shape is dropped
                if let Some(conn) = o.get_mut("connector") {
                    if let Some(co) = conn.as_object_mut() {
                        for k in ["from", "to"] {
                            if co.get(k).map(|e| e.get("id").map(|i| i.is_null()).unwrap_or(false)).unwrap_or(false) {
                                co.insert(k.into(), Value::Null);
                            }
                        }
                    }
                }
            }
            Value::Array(a) => {
                for c in a {
                    Self::fix_connectors(c, spmap);
                }
            }
            _ => {}
        }
    }

    fn transition_of(&self, sld: &Node) -> Value {
        let mut tr = json!({ "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } });
        let mut node: Option<&Node> = sld.child("p:transition");
        let mut choice: Option<&Node> = None;
        if node.is_none() {
            if let Some(ac) = sld.children_named("mc:AlternateContent").find(|a| a.find("p:transition").is_some()) {
                choice = ac.child("mc:Choice").and_then(|c| c.child("p:transition"));
                node = ac.child("mc:Fallback").and_then(|f| f.child("p:transition")).or(choice);
            }
        }
        let Some(t) = node else { return tr };
        let primary = choice.unwrap_or(t);
        let dur = primary.attr_f("p14:dur").map(|d| d / 1000.0).unwrap_or(match t.attr("spd") {
            Some("fast") => 0.5,
            Some("slow") => 1.0,
            _ => 0.75,
        });
        tr["duration"] = json!(dur);
        tr["advance"]["onClick"] = json!(t.attr("advClick") != Some("0"));
        if let Some(a) = t.attr_f("advTm") {
            tr["advance"]["after"] = json!(a / 1000.0);
        }
        let dir_name = |d: Option<&str>| match d {
            Some("r") => "right",
            Some("u") | Some("ru") | Some("lu") => "up",
            Some("d") | Some("rd") | Some("ld") => "down",
            _ => "left",
        };
        // package limits: standard PPTX transition elements → the app transition + option
        for br in [choice, Some(t)].into_iter().flatten() {
            if let Some(e) = br.elements().find(|e| e.name != "p:sndAc" && e.name != "p:extLst") {
                let get = |k: &str| e.attr(k).map(|v| v.to_string());
                if let Some((eff, o)) = super::transmap::from_native(&e.name, &get) {
                    tr["effect"] = json!(eff);
                    tr["direction"] = json!(o);
                    return tr;
                }
            }
        }
        // richer p14 / p159 effect from the Choice branch first
        if let Some(c) = choice {
            if let Some(e) = c.elements().next() {
                let eff = match e.name.as_str() {
                    "p159:morph" => Some("transform"),
                    "p14:prism" => Some("cube"),
                    "p14:flip" => Some("flip"),
                    "p14:doors" => Some("doors"),
                    "p14:gallery" => Some("gallery"),
                    "p14:switch" => Some("swap"),
                    "p14:vortex" => Some("rotate"),
                    "p14:reveal" => Some("reveal"),
                    "p14:ripple" => Some("ripple"),
                    "p14:honeycomb" => Some("honeycomb"),
                    "p14:glitter" => Some("glitter"),
                    "p14:flash" => Some("flash"),
                    "p14:shred" => Some("shred"),
                    "p14:conveyor" => Some("conveyor"),
                    "p14:pan" => Some("pan"),
                    "p14:window" => Some("window"),
                    "p14:ferris" => Some("ferris"),
                    "p14:flythrough" => Some("flythrough"),
                    "p14:warp" => Some("warp"),
                    "p15:prstTrans" => Some(match e.attr("prst").unwrap_or("fracture") {
                        "crush" => "crush",
                        "peelOff" => "peelOff",
                        "pageCurlDouble" | "pageCurlSingle" => "pageCurl",
                        "airplane" => "airplane",
                        "origami" => "origami",
                        "curtains" => "curtains",
                        "wind" => "wind",
                        "prestige" => "prestige",
                        "drape" => "drape",
                        "fallOver" => "fallOver",
                        _ => "fracture",
                    }),
                    _ => None,
                };
                if let Some(eff) = eff {
                    tr["effect"] = json!(eff);
                    tr["direction"] = json!(dir_name(e.attr("dir")));
                    return tr;
                }
            }
        }
        let Some(e) = t.elements().find(|e| e.name.starts_with("p:") && e.name != "p:sndAc" && e.name != "p:extLst") else {
            return tr;
        };
        let (eff, dir) = match e.name.as_str() {
            "p:fade" => (if e.attr_bool("thruBlk").unwrap_or(false) { "fadeBlack" } else { "fade" }, None),
            "p:push" => ("push", e.attr("dir")),
            "p:wipe" => ("wipe", e.attr("dir")),
            "p:split" => ("split", None),
            "p:cover" => ("cover", e.attr("dir")),
            "p:pull" => ("uncover", e.attr("dir")),
            "p:zoom" | "p:newsflash" => ("zoom", None),
            "p:dissolve" => ("dissolve", None),
            "p:blinds" => ("blinds", None),
            "p:checker" => ("checker", None),
            "p:wheel" => ("clock", None),
            "p:circle" | "p:diamond" | "p:plus" | "p:wedge" => ("shape", None),
            "p:randomBar" | "p:strips" | "p:comb" => ("blinds", None),
            "p:cut" => ("none", None),
            _ => ("fade", None),
        };
        tr["effect"] = json!(eff);
        if dir.is_some() {
            tr["direction"] = json!(dir_name(dir));
        }
        tr
    }

    /// Legacy (p:cmLst) and modern (p188:cmLst) comments of a slide; replies nest under `replies`.
    fn comments_of(&mut self, ctx: &Ctx, authors: &HashMap<String, String>) -> Vec<Value> {
        let mut out: Vec<Value> = Vec::new();
        let mut rels: Vec<Rel> = ctx.rels.values().filter(|r| !r.external && (r.ty == "comments" || r.target.contains("modernComment"))).cloned().collect();
        // a slide with modern comments: the legacy copy (written for older readers) is skipped
        if rels.iter().any(|r| r.target.contains("modernComment")) {
            rels.retain(|r| r.target.contains("modernComment"));
        }
        for r in rels {
            let Some(x) = self.xml(&r.target) else { continue };
            for cm in x.elements() {
                match cm.name.as_str() {
                    "p:cm" => {
                        let pos = cm.child("p:pos");
                        let author = cm.attr("authorId").and_then(|a| authors.get(a)).cloned().unwrap_or_default();
                        let parent = cm.find("p15:parentCm").and_then(|p| p.attr("idx")).map(|s| s.to_string());
                        let c = json!({
                            "id": self.new_id("k"), "author": author, "text": cm.child("p:text").map(|t| t.text()).unwrap_or_default(),
                            "time": cm.attr("dt").unwrap_or(""),
                            "x": (pos.and_then(|p| p.attr_f("x")).unwrap_or(0.0) / 6.0).round(),
                            "y": (pos.and_then(|p| p.attr_f("y")).unwrap_or(0.0) / 6.0).round(),
                            "idx": cm.attr("idx").unwrap_or(""), "replies": []
                        });
                        let host = parent.and_then(|pi| out.iter_mut().find(|o| o.get("idx").and_then(|v| v.as_str()) == Some(pi.as_str())));
                        match host {
                            Some(h) => h["replies"].as_array_mut().unwrap().push(c),
                            None => out.push(c),
                        }
                    }
                    "p188:cm" => {
                        let text_of = |n: &Node| {
                            let mut ps = Vec::new();
                            if let Some(tb) = n.child("p188:txBody") {
                                tb.find_all("a:p", &mut ps);
                            }
                            ps.iter().map(|p| p.text()).collect::<Vec<_>>().join("\n")
                        };
                        let pos = cm.child("p188:pos");
                        let mut c = json!({
                            "id": self.new_id("k"),
                            "author": cm.attr("authorId").and_then(|a| authors.get(a)).cloned().unwrap_or_default(),
                            "text": text_of(cm), "time": cm.attr("created").unwrap_or(""),
                            "x": px(pos.and_then(|p| p.attr_f("x")).unwrap_or(0.0)),
                            "y": px(pos.and_then(|p| p.attr_f("y")).unwrap_or(0.0)),
                            "resolved": cm.attr("status") == Some("resolved"),
                            "target": cm.find("ac:spMk").and_then(|m| m.attr("id")).map(|i| format!("\u{1}spid:{i}")),
                            "replies": []
                        });
                        if let Some(rl) = cm.child("p188:replyLst") {
                            for rp in rl.children_named("p188:reply") {
                                let id = self.new_id("k");
                                c["replies"].as_array_mut().unwrap().push(json!({
                                    "id": id, "author": rp.attr("authorId").and_then(|a| authors.get(a)).cloned().unwrap_or_default(),
                                    "text": text_of(rp), "time": rp.attr("created").unwrap_or("")
                                }));
                            }
                        }
                        out.push(c);
                    }
                    _ => {}
                }
            }
        }
        for o in out.iter_mut() {
            if let Some(m) = o.as_object_mut() {
                m.remove("idx");
                if let Some(Value::Array(rs)) = m.get_mut("replies") {
                    for r in rs.iter_mut() {
                        if let Some(rm) = r.as_object_mut() {
                            rm.remove("idx");
                            rm.remove("replies");
                            rm.remove("x");
                            rm.remove("y");
                        }
                    }
                }
            }
        }
        out
    }

    /// package textmore: the notes as a TextBody (runs, bullets, links) — `slide.notesBody`.
    fn notes_body_of(&self, ctx: &Ctx) -> Option<Value> {
        let rel = ctx.rels.values().find(|r| r.ty == "notesSlide")?;
        let root = self.xml(&rel.target)?;
        let nctx = self.ctx(&rel.target);
        let mut sps = Vec::new();
        root.find_all("p:sp", &mut sps);
        let sp = sps.into_iter().find(|sp| sp.find("p:ph").map(|p| p.attr("type") == Some("body")).unwrap_or(false))?;
        let tx = sp.child("p:txBody")?;
        let base: Lvls = (0..9).map(|_| Lvl { size: Some(12.0), ..Lvl::default() }).collect();
        let mut tb = self.text_body(tx, &nctx, &base, None, "top");
        // the notes' own default (12 pt, no bullets) is left implicit
        if let Some(ps) = tb.get_mut("paragraphs").and_then(|v| v.as_array_mut()) {
            for p in ps.iter_mut() {
                if let Some(rs) = p.get_mut("runs").and_then(|v| v.as_array_mut()) {
                    for r in rs.iter_mut() {
                        if let Some(o) = r.as_object_mut() {
                            if o.get("size").and_then(|v| v.as_f64()) == Some(12.0) {
                                o.remove("size");
                            }
                            for k in ["b", "i", "u", "s"] {
                                if o.get(k) == Some(&json!(false)) {
                                    o.remove(k);
                                }
                            }
                            if o.get("baseline") == Some(&json!(0)) {
                                o.remove("baseline");
                            }
                        }
                    }
                }
            }
            // trailing empty paragraphs (the plain-text notes trim them too)
            while ps.len() > 1 && ps.last().map(|p| arr(p, "runs").iter().all(|r| sd(r, "text", "").is_empty())).unwrap_or(false) {
                ps.pop();
            }
        }
        if let Some(o) = tb.as_object_mut() {
            o.insert("inset".into(), json!({ "l": 0, "t": 0, "r": 0, "b": 0 }));
            o.insert("autofit".into(), json!("none"));
        }
        Some(tb)
    }

    fn notes_of(&self, ctx: &Ctx) -> String {
        let Some(rel) = ctx.rels.values().find(|r| r.ty == "notesSlide") else { return String::new() };
        let Some(root) = self.xml(&rel.target) else { return String::new() };
        let mut sps = Vec::new();
        root.find_all("p:sp", &mut sps);
        for sp in sps {
            let is_body = sp.find("p:ph").map(|p| p.attr("type") == Some("body")).unwrap_or(false);
            if !is_body {
                continue;
            }
            let Some(tx) = sp.child("p:txBody") else { continue };
            let lines: Vec<String> = tx
                .children_named("a:p")
                .map(|p| {
                    let mut s = String::new();
                    for c in p.elements() {
                        match c.name.as_str() {
                            "a:r" | "a:fld" => s.push_str(&c.child("a:t").map(|t| t.text()).unwrap_or_default()),
                            "a:br" => s.push('\n'),
                            _ => {}
                        }
                    }
                    s
                })
                .collect();
            return lines.join("\n").trim_end().to_string();
        }
        String::new()
    }

    fn load_theme(&mut self, master_ctx: &Ctx, master: &Node) {
        let mut t = ThemeInfo::default();
        if let Some(cm) = master.child("p:clrMap") {
            for (k, v) in &cm.attrs {
                t.clrmap.insert(k.clone(), v.clone());
            }
        }
        let theme_path = master_ctx.rels.values().find(|r| r.ty == "theme").map(|r| r.target.clone());
        if let Some(root) = theme_path.and_then(|p| self.xml(&p)) {
            t.name = root.attr("name").unwrap_or("Imported").to_string();
            if let Some(cs) = root.path("a:themeElements/a:clrScheme") {
                for c in cs.elements() {
                    let name = c.name.trim_start_matches("a:").to_string();
                    let hex = c.elements().find_map(|e| match e.name.as_str() {
                        "a:srgbClr" => e.attr("val").map(|v| v.to_ascii_uppercase()),
                        "a:sysClr" => Some(e.attr("lastClr").unwrap_or(if e.attr("val") == Some("window") { "FFFFFF" } else { "000000" }).to_ascii_uppercase()),
                        _ => None,
                    });
                    if let Some(h) = hex {
                        t.scheme.insert(name, h);
                    }
                }
            }
            if let Some(fs) = root.path("a:themeElements/a:fontScheme") {
                t.major = fs.path("a:majorFont/a:latin").and_then(|l| l.attr("typeface")).unwrap_or("Calibri Light").to_string();
                t.minor = fs.path("a:minorFont/a:latin").and_then(|l| l.attr("typeface")).unwrap_or("Calibri").to_string();
            }
            if let Some(bl) = root.path("a:themeElements/a:fmtScheme/a:bgFillStyleLst") {
                t.bg_fills = bl.elements().cloned().collect();
            }
        }
        if t.major.is_empty() {
            t.major = "Calibri Light".into();
        }
        if t.minor.is_empty() {
            t.minor = "Calibri".into();
        }
        if t.name.is_empty() {
            t.name = "Imported".into();
        }
        self.theme = t;
    }

    fn run(&mut self) -> Result<Bundle, String> {
        // content types
        if let Some(ct) = self.xml("[Content_Types].xml") {
            for d in ct.children_named("Default") {
                if let (Some(e), Some(c)) = (d.attr("Extension"), d.attr("ContentType")) {
                    self.ct_default.insert(e.to_ascii_lowercase(), c.to_string());
                }
            }
            for o in ct.children_named("Override") {
                if let (Some(p), Some(c)) = (o.attr("PartName"), o.attr("ContentType")) {
                    self.ct_override.insert(p.to_ascii_lowercase(), c.to_string());
                }
            }
        }
        let root_rels = self.rels("");
        let pres_path = root_rels.values().find(|r| r.ty == "officeDocument").map(|r| r.target.clone()).unwrap_or_else(|| "ppt/presentation.xml".into());
        let pres_bytes = self.zip.get(&pres_path).ok_or("not a PPTX presentation (presentation part is missing)")?;
        let pres = xml::parse(pres_bytes).map_err(|e| format!("presentation.xml is damaged: {e}"))?;
        if pres.name != "p:presentation" {
            return Err("not a PPTX presentation".into());
        }
        let pres_ctx = self.ctx(&pres_path);
        let doc_stash = pres.child("p:extLst").and_then(|l| {
            let w = Node { name: "w".into(), attrs: vec![], children: vec![crate::xml::Child::El(Node { name: "p:nvPr".into(), attrs: vec![], children: vec![crate::xml::Child::El(l.clone())] })] };
            ext::read_own_stash(w.child("p:nvPr"))
        });
        if let Some(ids) = doc_stash.as_ref().and_then(|d| d.get("_mediaIds")).and_then(|m| m.as_object()) {
            for (path, id) in ids {
                if let Some(id) = id.as_str() {
                    self.media_ids.insert(path.clone(), id.to_string());
                }
            }
        }
        if let Some(sz) = pres.child("p:sldSz") {
            self.sw = px(sz.attr_f("cx").unwrap_or(12192000.0)).max(1.0);
            self.sh = px(sz.attr_f("cy").unwrap_or(6858000.0)).max(1.0);
        }
        let ratio = self.sw / self.sh;
        let near = |r: f64| (ratio - r).abs() < 0.01;
        let preset = if near(16.0 / 9.0) {
            "16:9"
        } else if near(4.0 / 3.0) {
            "4:3"
        } else if near(1.6) {
            "16:10"
        } else if near(297.0 / 210.0) {
            "a4"
        } else if near(210.0 / 297.0) {
            "a4-portrait"
        } else if near(11.0 / 8.5) {
            "letter"
        } else if near(8.5 / 11.0) {
            "letter-portrait"
        } else if near(1.0) {
            "1:1"
        } else if near(9.0 / 16.0) {
            "9:16"
        } else {
            "custom"
        };

        // slide order
        let mut slide_parts: Vec<(String, String)> = Vec::new(); // (path, sldId)
        if let Some(lst) = pres.child("p:sldIdLst") {
            for s_ in lst.children_named("p:sldId") {
                if let Some(rel) = s_.attr("r:id").and_then(|r| pres_ctx.rels.get(r)) {
                    if self.zip.get(&rel.target).is_some() {
                        slide_parts.push((rel.target.clone(), s_.attr("id").unwrap_or("").to_string()));
                    }
                }
            }
        }
        let mut sld_id_to_slide = HashMap::new();
        for (path, sid) in &slide_parts {
            let id = self.new_id("s");
            self.slide_ids.insert(path.clone(), id.clone());
            sld_id_to_slide.insert(sid.clone(), id);
        }
        self.sld_id_map = sld_id_to_slide.clone();

        // master + theme (first master)
        let master_path = pres
            .child("p:sldMasterIdLst")
            .and_then(|l| l.child("p:sldMasterId"))
            .and_then(|m| m.attr("r:id"))
            .and_then(|r| pres_ctx.rels.get(r))
            .map(|r| r.target.clone())
            .or_else(|| pres_ctx.rels.values().find(|r| r.ty == "slideMaster").map(|r| r.target.clone()));
        let master = master_path.as_ref().and_then(|p| self.xml(p));
        let master_ctx = self.ctx(master_path.as_deref().unwrap_or("ppt/slideMasters/slideMaster1.xml"));
        if let Some(m) = &master {
            self.load_theme(&master_ctx, m);
        } else {
            self.theme = ThemeInfo { name: "Imported".into(), major: "Calibri Light".into(), minor: "Calibri".into(), ..Default::default() };
        }
        // default text levels: presentation defaultTextStyle, then master otherStyle
        let mut defaults = self.lvls_of(pres.child("p:defaultTextStyle"));
        let (mut title_l, mut body_l, mut other_l) = (empty_lvls(), empty_lvls(), empty_lvls());
        if let Some(m) = &master {
            if let Some(ts) = m.child("p:txStyles") {
                title_l = self.lvls_of(ts.child("p:titleStyle"));
                body_l = self.lvls_of(ts.child("p:bodyStyle"));
                other_l = self.lvls_of(ts.child("p:otherStyle"));
            }
        }
        merge(&mut defaults, &other_l);
        for l in defaults.iter_mut() {
            if l.size.is_none() {
                l.size = Some(18.0);
            }
        }
        self.default_lvls = defaults.clone();
        let mut t2 = defaults.clone();
        merge(&mut t2, &title_l);
        let mut b2 = defaults.clone();
        merge(&mut b2, &body_l);
        let master_tree = master.as_ref().and_then(|m| m.path("p:cSld/p:spTree")).cloned();
        let master_ph = self.ph_defs(master_tree.as_ref());
        let base_inh = Inherit { layout: vec![], master: master_ph.clone(), title: t2, body: b2, other: defaults.clone() };

        // master decoration + background
        let master_bg = self.bg_of(master.as_ref().and_then(|m| m.child("p:cSld")), &master_ctx);
        let mut master_els = Vec::new();
        let mut master_spmap = HashMap::new();
        if let Some(tree) = &master_tree {
            self.elements(tree, &master_ctx, &Xf::identity(), &base_inh, &mut master_els, &mut master_spmap, true);
        }
        Self::fix_connectors(&mut Value::Array(master_els.clone()), &master_spmap);

        // package master: all masters with their layouts; notes and handout masters
        let mst = self.read_masters(&pres, &pres_ctx);
        let notes_master = self.read_page_master(&pres, &pres_ctx, "notes");
        let handout_master = self.read_page_master(&pres, &pres_ctx, "handout");
        let first_theme = self.theme.clone();
        let first_defaults = self.default_lvls.clone();

        // comment authors (legacy commentAuthors.xml and modern authors.xml)
        let mut authors: HashMap<String, String> = HashMap::new();
        for r in pres_ctx.rels.values().filter(|r| r.ty == "commentAuthors" || r.ty == "authors") {
            if let Some(x) = self.xml(&r.target) {
                for a in x.elements() {
                    if let (Some(id), Some(name)) = (a.attr("id"), a.attr("name")) {
                        authors.insert(id.to_string(), name.to_string());
                    }
                }
            }
        }

        // slides
        let mut slides = Vec::new();
        let mut sid_remap: HashMap<String, String> = HashMap::new();
        for (path, _) in slide_parts.clone() {
            let Some(sld) = self.xml(&path) else { continue };
            let ctx = self.ctx(&path);
            let layout_path = ctx.rels.values().find(|r| r.ty == "slideLayout").map(|r| r.target.clone());
            let layout = layout_path.as_ref().and_then(|p| self.xml(p));
            let layout_ctx = self.ctx(layout_path.as_deref().unwrap_or(""));
            let layout_tree = layout.as_ref().and_then(|l| l.path("p:cSld/p:spTree")).cloned();
            let mut inh = base_inh.clone();
            inh.layout = self.ph_defs(layout_tree.as_ref());
            // package master: the slide's master / layout (its shapes are drawn from the layout, not copied)
            let mref = layout_path.as_ref().and_then(|lp| mst.layouts.get(lp));
            if let Some(r) = mref {
                inh = r.inh.clone();
                self.default_lvls = r.defaults.clone();
                self.theme = r.theme.clone();
            } else {
                self.default_lvls = first_defaults.clone();
                self.theme = first_theme.clone();
            }
            let c_sld = sld.child("p:cSld");
            let show_master = sld.attr("showMasterSp") != Some("0");
            let mut els = Vec::new();
            let mut spmap = HashMap::new();
            if mref.is_none() && show_master && layout.as_ref().map(|l| l.attr("showMasterSp") != Some("0")).unwrap_or(true) {
                if let Some(lt) = &layout_tree {
                    let mut lm = HashMap::new();
                    let mut lels = Vec::new();
                    self.elements(lt, &layout_ctx, &Xf::identity(), &inh, &mut lels, &mut lm, true);
                    for e in lels.iter_mut() {
                        e["locked"] = json!(true);
                    }
                    els.extend(lels);
                }
            }
            if let Some(tree) = c_sld.and_then(|c| c.child("p:spTree")) {
                self.elements(tree, &ctx, &Xf::identity(), &inh, &mut els, &mut spmap, false);
            }
            let mut els_v = Value::Array(els);
            Self::fix_connectors(&mut els_v, &spmap);
            let bg = self.bg_of(c_sld, &ctx).or_else(|| self.bg_of(layout.as_ref().and_then(|l| l.child("p:cSld")), &layout_ctx));
            let layout_kind = match layout.as_ref().and_then(|l| l.attr("type")) {
                Some("title") => "title",
                Some("obj") | Some("tx") | Some("txAndObj") | Some("objAndTx") | Some("objOnly") => "title-content",
                Some("twoObj") | Some("twoTxTwoObj") | Some("twoColTx") => "two-content",
                Some("titleOnly") => "title-only",
                Some("secHead") => "section",
                Some("picTx") => "picture-caption",
                Some("blank") => "blank",
                _ => {
                    if spmap.is_empty() {
                        "blank"
                    } else {
                        "title-content"
                    }
                }
            };
            let layout_kind = if layout.as_ref().and_then(|l| l.attr("type")) == Some("twoTxTwoObj") { "comparison" } else { layout_kind };
            let notes = self.notes_of(&ctx);
            let transition = self.transition_of(&sld);
            // the timing may sit in an mc:AlternateContent (p14 media bookmark triggers): take the Choice
            let timing_node = sld.child("p:timing").or_else(|| sld.children_named("mc:AlternateContent").find_map(|a| a.child("mc:Choice").and_then(|c| c.child("p:timing"))));
            let anims = match timing_node {
                Some(t) => {
                    let sp = spmap.clone();
                    let mut ids = Vec::new();
                    let count = {
                        let mut v = Vec::new();
                        t.find_all("p:cTn", &mut v);
                        v.len()
                    };
                    for _ in 0..count {
                        ids.push(self.new_id("a"));
                    }
                    let mut it = ids.into_iter();
                    animations_from(t, &|spid: &str| sp.get(spid).cloned(), &mut || it.next().unwrap_or_default(), self.sw, self.sh)
                }
                None => Vec::new(),
            };
            // bookmark triggers: the bookmark name becomes the media element's bookmark id
            let mut anims = anims;
            fn find_el<'a>(v: &'a Value, id: &str) -> Option<&'a Value> {
                v.as_array()?.iter().find_map(|e| if e.get("id").and_then(|i| i.as_str()) == Some(id) { Some(e) } else { e.get("children").and_then(|c| find_el(c, id)) })
            }
            for a in anims.iter_mut() {
                let Some(name) = a.pointer("/trigger/bookmarkName").and_then(|n| n.as_str()).map(|n| n.to_string()) else { continue };
                let el_id = a.pointer("/trigger/element").and_then(|e| e.as_str()).unwrap_or("").to_string();
                let bid = find_el(&els_v, &el_id).and_then(|e| e.get("bookmarks")).and_then(|b| b.as_array()).and_then(|b| b.iter().find(|x| x.get("name").and_then(|n| n.as_str()) == Some(name.as_str()))).and_then(|x| x.get("id").cloned());
                if let Some(t) = a.get_mut("trigger").and_then(|t| t.as_object_mut()) {
                    t.remove("bookmarkName");
                    if let Some(b) = bid {
                        t.insert("bookmark".into(), b);
                    }
                }
            }
            let id = self.slide_ids.get(&path).cloned().unwrap_or_else(|| "s0".into());
            let mut comments = self.comments_of(&ctx, &authors);
            for c in comments.iter_mut() {
                let t = c.get("target").and_then(|t| t.as_str()).and_then(|t| t.strip_prefix("\u{1}spid:")).map(|t| t.to_string());
                if let Some(sp) = t {
                    c["target"] = spmap.get(&sp).map(|i| json!(i)).unwrap_or(Value::Null);
                }
            }
            let slide_stash = sld.child("p:extLst").and_then(|l| {
                let w = Node { name: "w".into(), attrs: vec![], children: vec![crate::xml::Child::El(Node { name: "p:nvPr".into(), attrs: vec![], children: vec![crate::xml::Child::El(l.clone())] })] };
                ext::read_own_stash(w.child("p:nvPr"))
            });
            let (slide_master, slide_layout) = match mref {
                Some(r) => (json!(r.master), json!(r.layout)),
                None => (Value::Null, json!(layout_kind)),
            };
            slides.push(json!({
                "id": id,
                "master": slide_master,
                "layout": slide_layout,
                "background": bg.unwrap_or(Value::Null),
                "hidden": sld.attr("show") == Some("0"),
                "hideMaster": !show_master,
                "elements": els_v,
                "notes": notes,
                "notesBody": self.notes_body_of(&ctx).filter(|_| !notes.is_empty()),
                "transition": transition,
                "animations": anims,
                "comments": comments
            }));
            if let (Some(st), Some(last)) = (slide_stash, slides.last_mut()) {
                let new_id = s(last, "id").unwrap_or("").to_string();
                ext::apply_stash(last, st);
                // the exported narration shape is the slide's recording, not an element
                if let Some(a) = last.get_mut("elements").and_then(|e| e.as_array_mut()) {
                    a.retain(|e| e.get("id").and_then(|i| i.as_str()) != Some("__narration"));
                }
                if let Some(old) = s(last, "id") {
                    sid_remap.insert(new_id, old.to_string());
                }
            }
        }

        self.theme = first_theme; // package master: the document theme is the first master's
        self.default_lvls = first_defaults;

        // sections
        let mut sections = Vec::new();
        let mut sec_guid: HashMap<String, String> = HashMap::new();
        if let Some(ext) = pres.child("p:extLst") {
            let mut secs = Vec::new();
            ext.find_all("p14:section", &mut secs);
            for sec in secs {
                let first = sec.child("p14:sldIdLst").and_then(|l| l.child("p14:sldId")).and_then(|s| s.attr("id")).and_then(|i| sld_id_to_slide.get(i));
                if let Some(start) = first {
                    let nid = self.new_id("g");
                    sec_guid.insert(sec.attr("id").unwrap_or("").to_string(), nid.clone());
                    sections.push(json!({ "id": nid, "name": sec.attr("name").unwrap_or("Section"), "start": start }));
                }
            }
        }

        // custom shows
        let mut custom_shows = Vec::new();
        if let Some(lst) = pres.child("p:custShowLst") {
            for cs in lst.children_named("p:custShow") {
                let ids: Vec<Value> = cs
                    .child("p:sldLst")
                    .map(|l| l.children_named("p:sld").filter_map(|x| x.attr("r:id").and_then(|r| pres_ctx.rels.get(r)).and_then(|r| self.slide_ids.get(&r.target)).map(|i| json!(i))).collect())
                    .unwrap_or_default();
                custom_shows.push(json!({ "id": self.new_id("c"), "name": cs.attr("name").unwrap_or("Custom Show"), "slides": ids }));
            }
        }
        // package extras: custom-show hyperlinks carry the show's index until the shows have ids
        fn fix_show_links(v: &mut Value, ids: &[String]) {
            match v {
                Value::Object(o) => {
                    if o.get("kind").and_then(|k| k.as_str()) == Some("customShow") {
                        if let Some(i) = o.remove("showIndex").and_then(|i| i.as_u64()) {
                            o.insert("show".into(), ids.get(i as usize).map(|s| json!(s)).unwrap_or(Value::Null));
                        }
                    }
                    for (_, c) in o.iter_mut() {
                        fix_show_links(c, ids);
                    }
                }
                Value::Array(a) => {
                    for c in a {
                        fix_show_links(c, ids);
                    }
                }
                _ => {}
            }
        }
        {
            let ids: Vec<String> = custom_shows.iter().filter_map(|c| s(c, "id").map(|x| x.to_string())).collect();
            for sl in slides.iter_mut() {
                fix_show_links(sl, &ids);
            }
        }
        // section zooms: section GUID → section id
        fn fix_zoom(v: &mut Value, map: &HashMap<String, String>) {
            if let Some(a) = v.as_array_mut() {
                for e in a {
                    if e.get("type").and_then(|t| t.as_str()) == Some("zoom") && e.pointer("/target/kind").and_then(|k| k.as_str()) == Some("section") && e.pointer("/target/id").map(|i| i.is_null()).unwrap_or(false) {
                        let g = e["target"]["guid"].as_str().unwrap_or("").to_string();
                        e["target"] = json!({ "kind": "section", "id": map.get(&g) });
                    }
                    if let Some(c) = e.get_mut("children") {
                        fix_zoom(c, map);
                    }
                }
            }
        }
        for sl in slides.iter_mut() {
            fix_zoom(&mut sl["elements"], &sec_guid);
        }
        // slides that got their original ids back: sections and custom shows follow
        let remap = |v: &mut Value| {
            if let Some(id) = v.as_str().and_then(|i| sid_remap.get(i)) {
                *v = json!(id);
            }
        };
        for sec in sections.iter_mut() {
            remap(&mut sec["start"]);
        }
        for cs in custom_shows.iter_mut() {
            if let Some(a) = cs["slides"].as_array_mut() {
                a.iter_mut().for_each(remap);
            }
        }
        // header / footer flags (master p:hf)
        let header_footer = master.as_ref().and_then(|m| m.child("p:hf")).map(|hf| {
            let f = |k: &str| hf.attr_bool(k).unwrap_or(true);
            json!({ "slideNumber": f("sldNum"), "header": f("hdr"), "footer": f("ftr"), "date": f("dt") })
        });

        // doc props
        let core = self.xml("docProps/core.xml");
        let cp = |k: &str| core.as_ref().and_then(|c| c.child(k)).map(|n| n.text().trim().to_string()).unwrap_or_default();
        let (title, author, created, modified) = (cp("dc:title"), cp("dc:creator"), cp("dcterms:created"), cp("dcterms:modified"));
        // Extension: collab — document properties / protection
        let app = self.xml("docProps/app.xml");
        let ap = |k: &str| app.as_ref().and_then(|c| c.children_named(k).next().or_else(|| c.elements().find(|e| e.name.ends_with(&format!(":{k}")) || e.name == k))).map(|n| n.text().trim().to_string()).unwrap_or_default();
        let mut custom = Vec::new();
        let mut final_ = false;
        if let Some(cx) = self.xml("docProps/custom.xml") {
            for p in cx.elements() {
                let name = p.attr("name").unwrap_or("").to_string();
                let Some(v) = p.elements().next() else { continue };
                let local = v.name.rsplit(':').next().unwrap_or("");
                let val = v.text();
                if name == "_MarkAsFinal" {
                    final_ = val.trim() == "true";
                    continue;
                }
                let (ty, value) = match local {
                    "r8" | "r4" | "i4" | "i8" | "int" | "decimal" => ("number", json!(val.trim().parse::<f64>().unwrap_or(0.0))),
                    "filetime" | "date" => ("date", json!(val.chars().take(10).collect::<String>())),
                    "bool" => ("yesno", json!(val.trim() == "true" || val.trim() == "1")),
                    _ => ("text", json!(val)),
                };
                custom.push(json!({ "name": name, "type": ty, "value": value }));
            }
        }
        let properties = json!({
            "subject": cp("dc:subject"), "manager": ap("Manager"), "company": ap("Company"), "category": cp("cp:category"),
            "keywords": cp("cp:keywords"), "comments": cp("dc:description"), "status": cp("cp:contentStatus"),
            "lastModifiedBy": cp("cp:lastModifiedBy"), "editMinutes": ap("TotalTime").parse::<f64>().unwrap_or(0.0), "custom": custom
        });
        let protection = json!({ "final": final_, "readOnlyRecommended": ap("DocSecurity").parse::<i64>().map(|v| v & 2 != 0).unwrap_or(false), "modify": null });
        let mut settings = json!({ "loop": false, "kiosk": false, "showNotesFont": 18, "usePresenter": true });
        if let Some(pp) = pres_ctx.rels.values().find(|r| r.ty == "presProps").and_then(|r| self.xml(&r.target)) {
            if let Some(sp) = pp.child("p:showPr") {
                settings["loop"] = json!(sp.attr_bool("loop").unwrap_or(false));
                settings["kiosk"] = json!(sp.child("p:kiosk").is_some());
                // package designfile: pen / laser colours (p14:laserClr)
                let hex_of = |n: Option<&Node>| n.and_then(|c| c.child("a:srgbClr")).and_then(|c| c.attr("val")).map(|v| format!("#{}", v.to_ascii_lowercase()));
                if let Some(c) = hex_of(sp.child("p:penClr")) {
                    settings["penColor"] = json!(c);
                }
                if let Some(lst) = sp.child("p:extLst") {
                    for e in lst.children_named("p:ext") {
                        if let Some(c) = hex_of(e.child("p14:laserClr")) {
                            settings["laserColor"] = json!(c);
                        }
                    }
                }
            }
        }

        let th = self.theme.clone();
        let c = |k: &str| format!("#{}", th.hex(k).to_ascii_lowercase());
        let theme_bg = master_bg.clone().unwrap_or_else(|| json!({ "type": "solid", "color": "theme:bg" }));
        let theme = json!({
            "id": "imported", "name": th.name,
            "colors": {
                "bg": c("bg1"), "text": c("tx1"), "title": c("tx2"),
                "accent1": c("accent1"), "accent2": c("accent2"), "accent3": c("accent3"),
                "accent4": c("accent4"), "accent5": c("accent5"), "accent6": c("accent6"),
                "link": c("hlink"),
                "folLink": if th.scheme.contains_key(th.mapped("folHlink")) { c("folHlink") } else { c("hlink") }
            },
            "fonts": { "heading": th.major, "body": th.minor },
            "background": theme_bg
        });
        let doc_id = self.new_id("d");
        let doc = json!({
            "format": "myspeech", "version": 1,
            "id": doc_id, "title": title, "author": author,
            "created": if created.is_empty() { "2026-01-01T00:00:00.000Z".to_string() } else { created },
            "modified": if modified.is_empty() { "2026-01-01T00:00:00.000Z".to_string() } else { modified },
            "size": { "w": self.sw, "h": self.sh, "preset": preset },
            "theme": theme,
            "master": { "background": master_bg.unwrap_or(Value::Null), "elements": master_els },
            "masters": mst.list,
            "sections": sections,
            "slides": slides,
            "media": Value::Object(self.media_meta.clone()),
            "settings": settings,
            "customShows": custom_shows,
            "properties": properties,
            "protection": protection
        });
        let mut doc = doc;
        if let Some(hf) = header_footer {
            doc["headerFooter"] = hf;
        }
        if let Some(nm) = notes_master {
            doc["notesMaster"] = nm;
        }
        if let Some(hm) = handout_master {
            doc["handoutMaster"] = hm;
        }
        if doc["masters"].as_array().map(|a| !a.is_empty()).unwrap_or(false) {
            if let Some(o) = doc.as_object_mut() {
                o.remove("master"); // the first master is masters[0]
            }
        }
        if let Some(mut st) = doc_stash {
            if let Some(o) = st.as_object_mut() {
                o.remove("_mediaIds");
                // media metadata of the original document (names) for the ids that came back
                if let Some(Value::Object(meta)) = o.remove("media") {
                    if let Some(cur) = doc.get_mut("media").and_then(|m| m.as_object_mut()) {
                        for (k, v) in meta {
                            if cur.contains_key(&k) {
                                cur.insert(k, v);
                            }
                        }
                    }
                }
                o.remove("sections");
                o.remove("customShows");
            }
            // package master: a stash without masters (older files) keeps the natively read ones
            let mut keep = vec!["slides", "master", "media", "sections", "customShows"];
            for k in ["masters", "notesMaster", "handoutMaster"] {
                if st.get(k).is_none() {
                    keep.push(k);
                }
            }
            ext::apply_stash_keep(&mut doc, st, &keep);
            // sections / custom shows reference slide ids: keep the stashed ones when the
            // slides kept theirs (stash restored), else the natively read ones
        }
        // package macros: the BASIC macro project (ppt/vbaProject.bin) stays a binary part (media "vbaProject");
        // its modules come from the part, JavaScript macros from the app's stash
        let basic_rel = self.rels(&pres_path).values().find(|r| r.ty == "vbaProject" && !r.external).map(|r| r.target.clone());
        if let Some(bin) = basic_rel.and_then(|t| self.zip.get(&t).map(|b| b.to_vec())) {
            const BASIC_MIME: &str = "application/vnd.ms-office.vbaProject";
            let id = "vbaProject".to_string();
            self.media.retain(|m| m.id != id);
            self.media.push(MediaEntry { id: id.clone(), mime: BASIC_MIME.into(), data: bin.clone() });
            if let Some(o) = doc.get_mut("media").and_then(|m| m.as_object_mut()) {
                o.insert(id.clone(), json!({ "mime": BASIC_MIME, "name": "vbaProject.bin" }));
            }
            let stashed = doc.get("macros").cloned().unwrap_or(Value::Null);
            let js: Vec<Value> = stashed.get("modules").and_then(|m| m.as_array()).map(|a| a.iter().filter(|m| m.get("lang").and_then(|l| l.as_str()) == Some("js")).cloned().collect()).unwrap_or_default();
            let mut m = match super::basic_project::read_project(&bin) {
                Ok(p) => super::basic_project::macros_json(&p, &id),
                Err(e) => json!({ "vbaProject": id, "modules": [], "error": e }),
            };
            if let Some(mods) = m.get_mut("modules").and_then(|x| x.as_array_mut()) {
                mods.extend(js);
            }
            doc["macros"] = m;
        }
        let json = serde_json::to_string(&doc).map_err(|e| e.to_string())?;
        Ok(Bundle { json, media: std::mem::take(&mut self.media) })
    }
}


/// package textmore: an OOXML field type → the app's field (`datetime1`…`datetime13`, `slidenum`).
fn field_of(ty: &str, lang: Option<&str>) -> Option<Value> {
    if ty == "slidenum" {
        return Some(json!({ "kind": "slidenum" }));
    }
    if let Some(n) = ty.strip_prefix("datetime") {
        let k = if n.is_empty() { 1 } else { n.parse::<u32>().ok().filter(|v| (1..=13).contains(v))? };
        let mut f = json!({ "kind": "datetime", "format": format!("datetime{k}") });
        if let Some(l) = lang {
            f["lang"] = json!(l);
        }
        return Some(f);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resolves_relative_targets() {
        assert_eq!(resolve("ppt/slides/slide1.xml", "../media/image1.png"), "ppt/media/image1.png");
        assert_eq!(resolve("ppt/presentation.xml", "slides/slide1.xml"), "ppt/slides/slide1.xml");
        assert_eq!(resolve("", "ppt/presentation.xml"), "ppt/presentation.xml");
        assert_eq!(resolve("ppt/slides/slide1.xml", "/ppt/media/a.png"), "ppt/media/a.png");
        assert_eq!(rels_path("ppt/slides/slide1.xml"), "ppt/slides/_rels/slide1.xml.rels");
        assert_eq!(rels_path(""), "_rels/.rels");
    }
}
