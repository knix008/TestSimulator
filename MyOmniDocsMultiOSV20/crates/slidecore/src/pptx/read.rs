//! pptx / pptm / ppsx / potx input. Placeholder inheritance (master → layout → slide) is resolved:
//! every element carries its final position, and every run its final font, size and colour.

use super::{anim, art, chart, diagram, effects3, ole, trans};
use crate::deck;
use crate::geom;
use crate::model::*;
use crate::util::{self, attr, attr_f, child, children, descendant, elements, Node, Rel, Result, ZipIn};
use std::collections::{BTreeMap, HashMap};

// ───────────────────────── colours

/// A colour as written: its base and transforms, resolved later (phClr needs the shape's style).
#[derive(Clone, Debug, PartialEq)]
enum Base {
    Rgb(String),
    Scheme(String),
    Placeholder,
}

#[derive(Clone, Debug, PartialEq)]
struct ColorSpec {
    base: Base,
    mods: Vec<(String, f64)>,
}

#[derive(Clone, Debug)]
struct Resolved {
    color: String,
    alpha: f64,
    scheme: Option<String>,
}

fn preset_color(name: &str) -> &'static str {
    match name {
        "black" => "#000000",
        "white" => "#ffffff",
        "red" => "#ff0000",
        "green" => "#008000",
        "blue" => "#0000ff",
        "yellow" => "#ffff00",
        "gray" | "grey" => "#808080",
        "darkGray" | "dkGray" => "#a9a9a9",
        "lightGray" | "ltGray" => "#d3d3d3",
        "orange" => "#ffa500",
        "purple" => "#800080",
        "cyan" | "aqua" => "#00ffff",
        "magenta" | "fuchsia" => "#ff00ff",
        "navy" => "#000080",
        "teal" => "#008080",
        "silver" => "#c0c0c0",
        "maroon" => "#800000",
        "olive" => "#808000",
        "lime" => "#00ff00",
        _ => "#000000",
    }
}

/// A colour element (srgbClr, schemeClr, sysClr, prstClr, scrgbClr, hslClr).
fn color_spec(node: Node) -> Option<ColorSpec> {
    let mods: Vec<(String, f64)> = elements(node).filter_map(|m| attr_f(m, "val").map(|v| (m.tag_name().name().to_string(), v)).or_else(|| Some((m.tag_name().name().to_string(), 0.0)))).collect();
    let base = match node.tag_name().name() {
        "srgbClr" => Base::Rgb(util::norm_color(attr(node, "val")?)),
        "schemeClr" => match attr(node, "val")? {
            "phClr" => Base::Placeholder,
            v => Base::Scheme(v.to_string()),
        },
        "sysClr" => Base::Rgb(util::norm_color(attr(node, "lastClr").unwrap_or(if attr(node, "val") == Some("window") { "FFFFFF" } else { "000000" }))),
        "prstClr" => Base::Rgb(preset_color(attr(node, "val").unwrap_or("black")).into()),
        "scrgbClr" => {
            let c = |k: &str| attr_f(node, k).unwrap_or(0.0) / 100_000.0;
            let g = |v: f64| if v <= 0.0031308 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 };
            Base::Rgb(util::hex(g(c("r")), g(c("g")), g(c("b"))))
        }
        "hslClr" => {
            let h = attr_f(node, "hue").unwrap_or(0.0) / 60000.0 / 360.0;
            let s = attr_f(node, "sat").unwrap_or(0.0) / 100_000.0;
            let l = attr_f(node, "lum").unwrap_or(0.0) / 100_000.0;
            let (r, g, b) = util::from_hsl(h, s, l);
            Base::Rgb(util::hex(r, g, b))
        }
        _ => return None,
    };
    Some(ColorSpec { base, mods })
}

/// The colour element inside a solidFill-like parent.
fn color_in(parent: Node) -> Option<ColorSpec> {
    elements(parent).find_map(color_spec)
}

// ───────────────────────── theme

#[derive(Clone, Debug)]
enum FillSpec {
    None,
    Solid(ColorSpec),
    Gradient(Vec<(f64, ColorSpec)>, f64, bool),
    /// Picture fill: the data URL.
    Image(String, bool),
    /// Pattern, foreground, background.
    Pattern(String, ColorSpec, ColorSpec),
    /// grpFill: the group's fill.
    Group,
}

#[derive(Default)]
pub(super) struct ThemeInfo {
    pub(super) theme: Theme,
    fill_styles: Vec<FillSpec>,
    bg_styles: Vec<FillSpec>,
    line_widths: Vec<f64>,
    /// Hangul fonts by script for major / minor.
    major_ea: String,
    minor_ea: String,
}

fn fill_spec(node: Node, rels: &HashMap<String, Rel>, zip: &mut ZipIn) -> Option<FillSpec> {
    Some(match node.tag_name().name() {
        "noFill" => FillSpec::None,
        "solidFill" => FillSpec::Solid(color_in(node)?),
        "gradFill" => {
            let stops: Vec<(f64, ColorSpec)> = child(node, "gsLst").map(|l| children(l, "gs").filter_map(|gs| Some((attr_f(gs, "pos").unwrap_or(0.0) / 100_000.0, color_in(gs)?))).collect()).unwrap_or_default();
            let radial = child(node, "path").is_some();
            let angle = child(node, "lin").and_then(|l| attr_f(l, "ang")).unwrap_or(0.0) / 60000.0;
            FillSpec::Gradient(stops, angle, radial)
        }
        "blipFill" => {
            let id = descendant(node, "blip").and_then(|b| util::attr_ns(b, "relationships", "embed").or_else(|| attr(b, "embed")))?;
            let target = rels.get(id)?.target.clone();
            let bytes = zip.bytes(&target)?;
            FillSpec::Image(util::picture_url(&bytes, &target), child(node, "tile").is_some())
        }
        "pattFill" => {
            let c = |k: &str, d: &str| child(node, k).and_then(color_in).unwrap_or(ColorSpec { base: Base::Rgb(d.into()), mods: vec![] });
            FillSpec::Pattern(attr(node, "prst").unwrap_or("pct50").to_string(), c("fgClr", "#000000"), c("bgClr", "#ffffff"))
        }
        "grpFill" => FillSpec::Group,
        _ => return None,
    })
}

/// The first fill child of a node (spPr, bgPr, tcPr …).
fn fill_of(node: Node, rels: &HashMap<String, Rel>, zip: &mut ZipIn) -> Option<FillSpec> {
    elements(node).find_map(|n| fill_spec(n, rels, zip))
}

pub(super) fn read_theme(xml: &str) -> ThemeInfo {
    let mut info = ThemeInfo { theme: crate::themes::default_theme(), ..Default::default() };
    info.theme.id = "imported".into();
    let Ok(doc) = util::parse_xml(xml) else { return info };
    let root = doc.root_element();
    info.theme.name = attr(root, "name").unwrap_or("Theme").to_string();
    let empty = HashMap::new();
    let mut dummy = ZipIn::open(&empty_zip()).ok();
    if let Some(cs) = descendant(root, "clrScheme") {
        for slot in elements(cs) {
            if let Some(spec) = color_in(slot) {
                if let Base::Rgb(c) = &spec.base {
                    info.theme.colors.set(slot.tag_name().name(), util::apply_mods(c, &spec.mods).0);
                }
            }
        }
    }
    if let Some(fs) = descendant(root, "fontScheme") {
        let face = |kind: &str, tag: &str| child(fs, kind).and_then(|f| child(f, tag)).and_then(|n| attr(n, "typeface")).unwrap_or("").to_string();
        let script = |kind: &str| child(fs, kind).and_then(|f| children(f, "font").find(|n| attr(*n, "script") == Some("Hang"))).and_then(|n| attr(n, "typeface")).unwrap_or("").to_string();
        let major_latin = face("majorFont", "latin");
        let minor_latin = face("minorFont", "latin");
        if !major_latin.is_empty() {
            info.theme.fonts.major_latin = major_latin;
        }
        if !minor_latin.is_empty() {
            info.theme.fonts.minor_latin = minor_latin;
        }
        for (kind, slot) in [("majorFont", 0), ("minorFont", 1)] {
            let ea = face(kind, "ea");
            let hang = script(kind);
            let pick = if !hang.is_empty() { hang } else { ea };
            let pick = if pick.is_empty() { "Malgun Gothic".to_string() } else { normalize_font(&pick) };
            if slot == 0 {
                info.theme.fonts.major = pick.clone();
                info.major_ea = pick;
            } else {
                info.theme.fonts.minor = pick.clone();
                info.minor_ea = pick;
            }
        }
    }
    if let (Some(fmt), Some(zip)) = (descendant(root, "fmtScheme"), dummy.as_mut()) {
        if let Some(l) = child(fmt, "fillStyleLst") {
            info.fill_styles = elements(l).filter_map(|n| fill_spec(n, &empty, zip)).collect();
        }
        if let Some(l) = child(fmt, "bgFillStyleLst") {
            info.bg_styles = elements(l).filter_map(|n| fill_spec(n, &empty, zip)).collect();
        }
        if let Some(l) = child(fmt, "lnStyleLst") {
            info.line_widths = children(l, "ln").map(|n| attr_f(n, "w").unwrap_or(9525.0) / 12700.0).collect();
        }
    }
    info
}

fn empty_zip() -> Vec<u8> {
    util::ZipOut::new().finish().unwrap_or_default()
}

/// Localised font names written in Hangul → the names the page knows.
fn normalize_font(name: &str) -> String {
    match name {
        "맑은 고딕" => "Malgun Gothic".into(),
        "굴림" => "Gulim".into(),
        "돋움" => "Dotum".into(),
        "바탕" => "Batang".into(),
        "궁서" => "Gungsuh".into(),
        "나눔고딕" => "NanumGothic".into(),
        _ => name.to_string(),
    }
}

// ───────────────────────── text properties (layered)

#[derive(Clone, Debug, Default)]
struct RunP {
    size: Option<f64>,
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    strike: Option<bool>,
    color: Option<ColorSpec>,
    latin: Option<String>,
    ea: Option<String>,
    caps: Option<bool>,
    spacing: Option<f64>,
    baseline: Option<f64>,
    highlight: Option<ColorSpec>,
    /// The relationship and the action of a link.
    link: Option<(String, String)>,
    underline_kind: Option<String>,
    underline_color: Option<ColorSpec>,
    double_strike: Option<bool>,
    small_caps: Option<bool>,
    effect: Vec<(String, ColorSpec, Vec<f64>)>,
}

impl RunP {
    fn merge(&mut self, o: &RunP) {
        macro_rules! m {
            ($($f:ident),*) => { $( if o.$f.is_some() { self.$f = o.$f.clone(); } )* };
        }
        m!(size, bold, italic, underline, strike, color, latin, ea, caps, spacing, baseline, highlight, link, underline_kind, underline_color, double_strike, small_caps);
        if !o.effect.is_empty() {
            self.effect = o.effect.clone();
        }
    }
}

#[derive(Clone, Debug)]
enum Spacing {
    Pct(f64),
    Pts(f64),
}

#[derive(Clone, Debug)]
enum BulletP {
    None,
    Char(String),
    Auto(String, u32),
    /// A picture's relationship.
    Blip(String),
}

#[derive(Clone, Debug, Default)]
struct ParaP {
    align: Option<String>,
    mar_l: Option<f64>,
    indent: Option<f64>,
    ln_spc: Option<Spacing>,
    spc_bef: Option<Spacing>,
    spc_aft: Option<Spacing>,
    bullet: Option<BulletP>,
    bu_color: Option<Option<ColorSpec>>,
    bu_size: Option<f64>,
    bu_font: Option<String>,
    tabs: Option<Vec<TabStop>>,
    run: RunP,
}

impl ParaP {
    fn merge(&mut self, o: &ParaP) {
        macro_rules! m {
            ($($f:ident),*) => { $( if o.$f.is_some() { self.$f = o.$f.clone(); } )* };
        }
        m!(align, mar_l, indent, ln_spc, spc_bef, spc_aft, bullet, bu_color, bu_size, bu_font, tabs);
        self.run.merge(&o.run);
    }
}

type Levels = Vec<ParaP>;

fn run_props(node: Node) -> RunP {
    let mut r = RunP { size: attr_f(node, "sz").map(|v| v / 100.0), bold: util::attr_bool(node, "b"), italic: util::attr_bool(node, "i"), ..Default::default() };
    if let Some(u) = attr(node, "u") {
        r.underline = Some(u != "none");
        r.underline_kind = Some(super::dml::underline_from(u).into());
    }
    if let Some(s) = attr(node, "strike") {
        r.strike = Some(s != "noStrike");
        r.double_strike = Some(s == "dblStrike");
    }
    if let Some(c) = attr(node, "cap") {
        r.caps = Some(c == "all");
        r.small_caps = Some(c == "small");
    }
    r.spacing = attr_f(node, "spc").map(|v| v / 100.0);
    r.baseline = attr_f(node, "baseline").map(|v| v / 1000.0);
    for c in elements(node) {
        match c.tag_name().name() {
            "solidFill" => r.color = color_in(c),
            "gradFill" => r.color = descendant(c, "gs").and_then(color_in),
            "noFill" => {}
            "ln" => {
                if let Some(spec) = child(c, "solidFill").and_then(color_in) {
                    r.effect.push(("outline".into(), spec, vec![attr_f(c, "w").unwrap_or(9525.0) / 12700.0]));
                }
            }
            "effectLst" => {
                if let Some((sh, spec)) = child(c, "outerShdw").and_then(|s| Some((s, color_in(s)?))) {
                    let dist = attr_f(sh, "dist").unwrap_or(0.0) / 12700.0;
                    let dir = (attr_f(sh, "dir").unwrap_or(0.0) / 60000.0).to_radians();
                    r.effect.push(("shadow".into(), spec, vec![dist * dir.cos(), dist * dir.sin(), attr_f(sh, "blurRad").unwrap_or(0.0) / 12700.0]));
                }
                if let Some((g, spec)) = child(c, "glow").and_then(|s| Some((s, color_in(s)?))) {
                    r.effect.push(("glow".into(), spec, vec![attr_f(g, "rad").unwrap_or(0.0) / 12700.0]));
                }
            }
            "highlight" => r.highlight = color_in(c),
            "latin" => r.latin = attr(c, "typeface").map(String::from),
            "ea" => r.ea = attr(c, "typeface").filter(|t| !t.is_empty()).map(String::from),
            "uFill" => r.underline_color = child(c, "solidFill").and_then(color_in),
            "uLn" => r.underline_color = child(c, "solidFill").and_then(color_in).or(r.underline_color.take()),
            "hlinkClick" => r.link = Some((util::attr_ns(c, "relationships", "id").unwrap_or("").to_string(), attr(c, "action").unwrap_or("").to_string())),
            _ => {}
        }
    }
    r
}

fn spacing(node: Option<Node>) -> Option<Spacing> {
    let node = node?;
    if let Some(p) = child(node, "spcPct") {
        return Some(Spacing::Pct(attr_f(p, "val").unwrap_or(100_000.0) / 100_000.0));
    }
    child(node, "spcPts").map(|p| Spacing::Pts(attr_f(p, "val").unwrap_or(0.0) / 100.0))
}

fn para_props(node: Node) -> ParaP {
    let mut p = ParaP { align: attr(node, "algn").map(String::from), mar_l: attr_f(node, "marL").map(|v| v / 12700.0), indent: attr_f(node, "indent").map(|v| v / 12700.0), ..Default::default() };
    p.ln_spc = spacing(child(node, "lnSpc"));
    p.spc_bef = spacing(child(node, "spcBef"));
    p.spc_aft = spacing(child(node, "spcAft"));
    for c in elements(node) {
        match c.tag_name().name() {
            "buNone" => p.bullet = Some(BulletP::None),
            "buChar" => p.bullet = Some(BulletP::Char(attr(c, "char").unwrap_or("•").to_string())),
            "buAutoNum" => p.bullet = Some(BulletP::Auto(attr(c, "type").unwrap_or("arabicPeriod").to_string(), attr(c, "startAt").and_then(|v| v.parse().ok()).unwrap_or(1))),
            "buBlip" => p.bullet = Some(BulletP::Blip(descendant(c, "blip").and_then(|b| util::attr_ns(b, "relationships", "embed")).unwrap_or("").into())),
            "tabLst" => {
                p.tabs = Some(
                    children(c, "tab")
                        .map(|t| TabStop {
                            pos: util::round2(attr_f(t, "pos").unwrap_or(0.0) / 12700.0),
                            align: match attr(t, "algn") {
                                Some("ctr") => "center",
                                Some("r") => "right",
                                Some("dec") => "decimal",
                                _ => "left",
                            }
                            .into(),
                        })
                        .collect(),
                )
            }
            "buClr" => p.bu_color = Some(color_in(c)),
            "buClrTx" => p.bu_color = Some(None),
            "buSzPct" => p.bu_size = attr_f(c, "val").map(|v| v / 100_000.0),
            "buFont" => p.bu_font = attr(c, "typeface").map(String::from),
            "defRPr" => p.run = run_props(c),
            _ => {}
        }
    }
    p
}

/// lstStyle / txStyles levels (index 0 = defPPr merged under every level).
fn levels(node: Option<Node>) -> Levels {
    let mut out = vec![ParaP::default(); 9];
    let Some(node) = node else { return out };
    let def = child(node, "defPPr").map(para_props);
    for (i, lvl) in out.iter_mut().enumerate() {
        if let Some(d) = &def {
            lvl.merge(d);
        }
        if let Some(n) = child(node, &format!("lvl{}pPr", i + 1)) {
            lvl.merge(&para_props(n));
        }
    }
    out
}

#[derive(Clone, Debug, Default)]
struct BodyP {
    insets: [Option<f64>; 4],
    anchor: Option<String>,
    wrap: Option<bool>,
    /// "" for across, else the way the text stands ("eaVert", "vert270", …).
    vert: Option<String>,
    gap: Option<f64>,
    autofit: Option<(String, f64)>,
    cols: Option<u32>,
}

impl BodyP {
    fn from(node: Option<Node>) -> BodyP {
        let Some(n) = node else { return BodyP::default() };
        let ins = |k: &str| attr_f(n, k).map(|v| v / 12700.0);
        let mut b = BodyP { insets: [ins("lIns"), ins("tIns"), ins("rIns"), ins("bIns")], anchor: attr(n, "anchor").map(String::from), ..Default::default() };
        b.wrap = attr(n, "wrap").map(|w| w != "none");
        b.vert = attr(n, "vert").map(|v| if v == "horz" { String::new() } else { v.to_string() });
        b.gap = attr_f(n, "spcCol").map(|v| v / 12700.0);
        b.cols = attr(n, "numCol").and_then(|v| v.parse().ok());
        if let Some(a) = child(n, "normAutofit") {
            b.autofit = Some(("shrink".into(), attr_f(a, "fontScale").map_or(1.0, |v| v / 100_000.0)));
        } else if child(n, "spAutoFit").is_some() {
            b.autofit = Some(("resize".into(), 1.0));
        } else if child(n, "noAutofit").is_some() {
            b.autofit = Some(("none".into(), 1.0));
        }
        b
    }
    fn merge(&mut self, o: &BodyP) {
        for i in 0..4 {
            if o.insets[i].is_some() {
                self.insets[i] = o.insets[i];
            }
        }
        if o.anchor.is_some() {
            self.anchor = o.anchor.clone();
        }
        if o.wrap.is_some() {
            self.wrap = o.wrap;
        }
        if o.vert.is_some() {
            self.vert = o.vert.clone();
        }
        if o.autofit.is_some() {
            self.autofit = o.autofit.clone();
        }
        if o.gap.is_some() {
            self.gap = o.gap;
        }
        if o.cols.is_some() {
            self.cols = o.cols;
        }
    }
}

// ───────────────────────── reading context

struct Part<'d, 'i> {
    root: Node<'d, 'i>,
    rels: HashMap<String, Rel>,
}

struct Ctx<'a, 'd, 'i> {
    theme: &'a ThemeInfo,
    clr_map: HashMap<String, String>,
    zip: &'a mut ZipIn,
    rels: HashMap<String, Rel>,
    master: Option<&'a Part<'d, 'i>>,
    layout: Option<&'a Part<'d, 'i>>,
    default_style: Levels,
    charts: usize,
}

impl Ctx<'_, '_, '_> {
    fn resolve(&self, spec: &ColorSpec, ph: Option<&Resolved>) -> Resolved {
        match &spec.base {
            Base::Rgb(c) => {
                let (color, alpha) = util::apply_mods(c, &spec.mods);
                Resolved { color, alpha, scheme: None }
            }
            Base::Placeholder => match ph {
                Some(p) => {
                    let (color, alpha) = util::apply_mods(&p.color, &spec.mods);
                    let scheme = p.scheme.as_ref().map(|s| {
                        let (slot, mut mods) = util::parse_scheme(s);
                        mods.extend(spec.mods.iter().filter(|m| m.0 != "alpha").cloned());
                        util::format_scheme(&slot, &mods)
                    });
                    Resolved { color, alpha: alpha * p.alpha, scheme }
                }
                None => Resolved { color: "#000000".into(), alpha: 1.0, scheme: None },
            },
            Base::Scheme(name) => {
                // Through the colour map to a theme slot.
                let mapped = self.clr_map.get(name.as_str()).cloned().unwrap_or_else(|| name.clone());
                let base = self.theme.theme.colors.slot(&mapped).unwrap_or("#000000").to_string();
                let (color, alpha) = util::apply_mods(&base, &spec.mods);
                // Keep tx1/bg1/… when our dark flag maps them the same way, else the direct slot.
                let keep = if crate::themes::map_slot(self.theme.theme.dark, name) == mapped { name.clone() } else { mapped };
                Resolved { color, alpha, scheme: Some(util::format_scheme(&keep, &spec.mods)) }
            }
        }
    }

    fn fill(&self, spec: &FillSpec, ph: Option<&Resolved>) -> Fill {
        match spec {
            FillSpec::None | FillSpec::Group => Fill::None,
            FillSpec::Solid(c) => {
                let r = self.resolve(c, ph);
                Fill::Solid { color: r.color, alpha: util::round2(r.alpha), scheme: r.scheme }
            }
            FillSpec::Gradient(stops, angle, radial) => Fill::Gradient {
                stops: stops
                    .iter()
                    .map(|(pos, c)| {
                        let r = self.resolve(c, ph);
                        Stop { pos: util::round2(*pos), color: r.color, alpha: util::round2(r.alpha), scheme: r.scheme }
                    })
                    .collect(),
                angle: util::round2(*angle),
                radial: *radial,
            },
            FillSpec::Pattern(p, fg, bg) => Fill::Pattern { pattern: p.clone(), color: self.resolve(fg, ph).color, back: self.resolve(bg, ph).color },
            FillSpec::Image(src, tile) => Fill::Image { src: src.clone(), fit: Some(if *tile { "tile" } else { "stretch" }.into()) },
        }
    }

    fn fill_of(&mut self, node: Node) -> Option<FillSpec> {
        let rels = std::mem::take(&mut self.rels);
        let f = fill_of(node, &rels, self.zip);
        self.rels = rels;
        f
    }
}

/// A placeholder reference on a slide / layout.
#[derive(Clone, Debug)]
struct PhRef {
    kind: String,
    idx: Option<u32>,
}

fn ph_of(node: Node) -> Option<PhRef> {
    let nv = elements(node).find(|n| n.tag_name().name().starts_with("nv"))?;
    let ph = child(child(nv, "nvPr")?, "ph")?;
    Some(PhRef { kind: attr(ph, "type").unwrap_or("obj").to_string(), idx: attr(ph, "idx").and_then(|v| v.parse().ok()) })
}

fn master_kind(kind: &str) -> &str {
    match kind {
        "ctrTitle" | "title" => "title",
        "dt" | "ftr" | "sldNum" => kind,
        _ => "body",
    }
}

fn find_ph<'d, 'i>(part: &Part<'d, 'i>, ph: &PhRef, master: bool) -> Option<Node<'d, 'i>> {
    let tree = descendant(part.root, "spTree")?;
    let shapes: Vec<Node> = tree.descendants().filter(|n| matches!(n.tag_name().name(), "sp" | "pic" | "graphicFrame") && ph_of(*n).is_some()).collect();
    if master {
        let want = master_kind(&ph.kind);
        return shapes.into_iter().find(|n| ph_of(*n).is_some_and(|p| master_kind(&p.kind) == want));
    }
    if let Some(idx) = ph.idx.filter(|i| *i > 0) {
        if let Some(n) = shapes.iter().find(|n| ph_of(**n).and_then(|p| p.idx) == Some(idx)) {
            return Some(*n);
        }
    }
    let same = |a: &str, b: &str| a == b || (master_kind(a) == "title" && master_kind(b) == "title");
    shapes.into_iter().find(|n| ph_of(*n).is_some_and(|p| same(&p.kind, &ph.kind) && (ph.idx.unwrap_or(0) == 0 || p.idx.is_none() || p.kind != "obj")))
}

#[derive(Clone, Copy, Debug, Default)]
struct Frame {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    rot: f64,
    flip_h: bool,
    flip_v: bool,
}

fn xfrm_of(node: Node) -> Option<Frame> {
    let x = node.children().find(|n| n.is_element() && n.tag_name().name() == "xfrm").or_else(|| child(node, "spPr").and_then(|sp| child(sp, "xfrm"))).or_else(|| child(node, "grpSpPr").and_then(|sp| child(sp, "xfrm")))?;
    let off = child(x, "off")?;
    let ext = child(x, "ext")?;
    Some(Frame {
        x: attr_f(off, "x").unwrap_or(0.0) / 12700.0,
        y: attr_f(off, "y").unwrap_or(0.0) / 12700.0,
        w: attr_f(ext, "cx").unwrap_or(0.0) / 12700.0,
        h: attr_f(ext, "cy").unwrap_or(0.0) / 12700.0,
        rot: attr_f(x, "rot").unwrap_or(0.0) / 60000.0,
        flip_h: util::attr_bool(x, "flipH").unwrap_or(false),
        flip_v: util::attr_bool(x, "flipV").unwrap_or(false),
    })
}

impl<'a, 'd, 'i> Ctx<'a, 'd, 'i> {
    /// The placeholder chain of a shape: (layout node, master node).
    fn chain(&self, ph: &Option<PhRef>) -> (Option<Node<'d, 'i>>, Option<Node<'d, 'i>>) {
        let Some(ph) = ph else { return (None, None) };
        let layout = self.layout.and_then(|l| find_ph(l, ph, false));
        let lph = layout.and_then(ph_of).unwrap_or_else(|| ph.clone());
        let master = self.master.and_then(|m| find_ph(m, &lph, true));
        (layout, master)
    }

    /// The text style layers under a shape (lowest first).
    fn text_layers(&self, ph: &Option<PhRef>, chain: (Option<Node>, Option<Node>)) -> Vec<Levels> {
        let mut layers = vec![self.default_style.clone()];
        let tx = self.master.and_then(|m| child(m.root, "txStyles"));
        match ph {
            Some(p) => {
                let style = match master_kind(&p.kind) {
                    "title" => "titleStyle",
                    "body" => "bodyStyle",
                    _ => "otherStyle",
                };
                layers.push(levels(tx.and_then(|t| child(t, style))));
                for n in [chain.1, chain.0].into_iter().flatten() {
                    layers.push(levels(child(n, "txBody").and_then(|b| child(b, "lstStyle"))));
                }
            }
            None => layers.push(levels(tx.and_then(|t| child(t, "otherStyle")))),
        }
        layers
    }

    fn body_layers(&self, chain: (Option<Node>, Option<Node>)) -> BodyP {
        let mut b = BodyP::default();
        for n in [chain.1, chain.0].into_iter().flatten() {
            b.merge(&BodyP::from(child(n, "txBody").and_then(|t| child(t, "bodyPr"))));
        }
        b
    }

    fn font(&self, face: &str, major_default: bool) -> String {
        let t = &self.theme.theme.fonts;
        match face {
            "+mj-lt" => t.major_latin.clone(),
            "+mn-lt" => t.minor_latin.clone(),
            "+mj-ea" | "+mj-cs" => t.major.clone(),
            "+mn-ea" | "+mn-cs" => t.minor.clone(),
            "" => {
                if major_default {
                    t.major_latin.clone()
                } else {
                    t.minor_latin.clone()
                }
            }
            other => normalize_font(other),
        }
    }

    fn make_run(&self, text: String, p: &RunP, font_color: Option<&Resolved>, major: bool) -> Run {
        let color = match &p.color {
            Some(c) => self.resolve(c, font_color),
            None => match font_color {
                Some(f) => f.clone(),
                None => self.resolve(&ColorSpec { base: Base::Scheme("tx1".into()), mods: vec![] }, None),
            },
        };
        let font = self.font(p.latin.as_deref().unwrap_or(if major { "+mj-lt" } else { "+mn-lt" }), major);
        let ea = self.font(p.ea.as_deref().unwrap_or(if major { "+mj-ea" } else { "+mn-ea" }), major);
        Run {
            text,
            font_ea: if ea != font { ea } else { String::new() },
            font,
            size: util::round2(p.size.unwrap_or(18.0)),
            bold: p.bold.unwrap_or(false),
            italic: p.italic.unwrap_or(false),
            underline: p.underline.unwrap_or(false),
            strike: p.strike.unwrap_or(false),
            color: color.color,
            color_scheme: color.scheme,
            highlight: p.highlight.as_ref().map(|h| self.resolve(h, None).color),
            baseline: p.baseline.unwrap_or(0.0),
            link: p.link.as_ref().and_then(|(id, action)| link_target(id, action, &self.rels)),
            underline_kind: p.underline_kind.clone().unwrap_or_default(),
            underline_color: p.underline_color.as_ref().map(|c| self.resolve(c, None).color).unwrap_or_default(),
            double_strike: p.double_strike.unwrap_or(false),
            small_caps: p.small_caps.unwrap_or(false),
            caps: p.caps.unwrap_or(false),
            spacing: p.spacing.unwrap_or(0.0),
            field: None,
            effect: p.effect.iter().map(|(k, c, v)| format!("{k}:{}{}", self.resolve(c, None).color, v.iter().map(|n| format!(":{}", util::fmt(util::round2(*n)))).collect::<String>())).collect::<Vec<_>>().join(";"),
        }
    }

    /// A text body with its inheritance layers resolved.
    fn text_body(&self, body: Node, layers: &[Levels], base_body: BodyP, font_color: Option<&Resolved>, major: bool, extra: Option<&ParaP>) -> TextBody {
        let mut bp = base_body;
        bp.merge(&BodyP::from(child(body, "bodyPr")));
        let own = levels(child(body, "lstStyle"));
        let mut tb = TextBody {
            v_align: match bp.anchor.as_deref() {
                Some("ctr") => "middle",
                Some("b") => "bottom",
                _ => "top",
            }
            .into(),
            insets: [bp.insets[0].unwrap_or(7.2), bp.insets[1].unwrap_or(3.6), bp.insets[2].unwrap_or(7.2), bp.insets[3].unwrap_or(3.6)].map(util::round2),
            wrap: bp.wrap.unwrap_or(true),
            vertical: bp.vert.as_ref().is_some_and(|v| !v.is_empty()),
            turn: match bp.vert.as_deref() {
                Some("vert") => "90",
                Some("vert270") => "270",
                Some("wordArtVert" | "wordArtVertRtl") => "stacked",
                _ => "",
            }
            .into(),
            // (A gap between columns that are not there says nothing.)
            column_gap: util::round2(bp.gap.filter(|_| bp.cols.unwrap_or(1) > 1).unwrap_or(0.0)),
            columns: bp.cols.unwrap_or(1),
            ..Default::default()
        };
        if let Some((kind, scale)) = &bp.autofit {
            tb.autofit = kind.clone();
            tb.font_scale = util::round2(*scale);
        }
        for p in children(body, "p") {
            let ppr = child(p, "pPr");
            let level = ppr.and_then(|n| attr_f(n, "lvl")).unwrap_or(0.0).clamp(0.0, 8.0) as usize;
            let mut props = ParaP::default();
            for l in layers {
                props.merge(&l[level]);
            }
            if let Some(e) = extra {
                props.merge(e);
            }
            props.merge(&own[level]);
            if let Some(n) = ppr {
                let mut own_p = para_props(n);
                // A paragraph's defRPr does not format its runs.
                own_p.run = RunP::default();
                props.merge(&own_p);
            }
            let mut para = Para { level: level as u32, align: match props.align.as_deref() {
                Some("ctr") => "center",
                Some("r") => "right",
                Some("just") | Some("justLow") => "justify",
                Some("dist") | Some("thaiDist") => "distributed",
                _ => "left",
            }.into(), tabs: props.tabs.clone().unwrap_or_default(), margin_left: util::round2(props.mar_l.unwrap_or(0.0)), indent: util::round2(props.indent.unwrap_or(0.0)), ..Default::default() };
            let mut first_size = None;
            for r in elements(p) {
                let name = r.tag_name().name();
                if !matches!(name, "r" | "br" | "fld") {
                    continue;
                }
                let mut rp = props.run.clone();
                if let Some(rpr) = child(r, "rPr") {
                    rp.merge(&run_props(rpr));
                }
                let text = match name {
                    "br" => "\n".to_string(),
                    _ => child(r, "t").map(util::all_text).unwrap_or_default(),
                };
                let mut run = self.make_run(text, &rp, font_color, major);
                if name == "fld" {
                    run.field = attr(r, "type").map(|t| if t == "slidenum" { "slidenum".to_string() } else if t == "datetime1" { "datetime".to_string() } else { t.to_string() });
                }
                if first_size.is_none() {
                    first_size = Some(run.size);
                }
                // Merge a line break into the previous run.
                if name == "br" {
                    if let Some(last) = para.runs.last_mut() {
                        last.text.push('\n');
                        continue;
                    }
                }
                para.runs.push(run);
            }
            if para.runs.is_empty() {
                // An empty paragraph keeps its mark's size.
                let mut rp = props.run.clone();
                if let Some(end) = child(p, "endParaRPr") {
                    rp.merge(&run_props(end));
                }
                para.runs.push(self.make_run(String::new(), &rp, font_color, major));
            }
            let size = first_size.unwrap_or(para.runs[0].size);
            let to_pts = |s: &Spacing| match s {
                Spacing::Pts(v) => *v,
                Spacing::Pct(v) => v * size * 1.2,
            };
            para.line_spacing = util::round2(match &props.ln_spc {
                Some(Spacing::Pct(v)) => *v,
                Some(Spacing::Pts(v)) => v / (size * 1.2).max(1.0),
                None => 1.0,
            });
            if let Some(Spacing::Pts(v)) = &props.ln_spc {
                para.line_exact = *v;
            }
            para.space_before = util::round2(props.spc_bef.as_ref().map_or(0.0, to_pts));
            para.space_after = util::round2(props.spc_aft.as_ref().map_or(0.0, to_pts));
            para.bullet = match &props.bullet {
                Some(BulletP::Char(c)) => Some(Bullet {
                    char: c.clone(),
                    color: self.bullet_color(&props),
                    font: props.bu_font.clone().filter(|f| !f.starts_with('+')),
                    size: util::round2(props.bu_size.unwrap_or(1.0)),
                    ..Default::default()
                }),
                Some(BulletP::Auto(scheme, start)) => Some(Bullet { kind: "number".into(), scheme: scheme.clone(), start_at: *start, color: self.bullet_color(&props), size: util::round2(props.bu_size.unwrap_or(1.0)), ..Default::default() }),
                Some(BulletP::Blip(id)) => {
                    // (The picture itself comes in `common_props`.)
                    let src = self.rels.get(id).map(|r| r.target.clone()).unwrap_or_default();
                    Some(Bullet { kind: "picture".into(), char: "•".into(), src, size: util::round2(props.bu_size.unwrap_or(1.0)), ..Default::default() })
                }
                _ => None,
            };
            tb.paragraphs.push(para);
        }
        tb
    }

    fn bullet_color(&self, p: &ParaP) -> Option<String> {
        match &p.bu_color {
            Some(Some(c)) => Some(self.resolve(c, None).color),
            _ => None,
        }
    }
}

// ───────────────────────── shapes

struct StyleRefs {
    fill: Option<Resolved>,
    fill_idx: usize,
    line: Option<Resolved>,
    line_idx: usize,
    font: Option<Resolved>,
}

fn style_refs(ctx: &Ctx, node: Node) -> StyleRefs {
    let style = child(node, "style");
    let get = |name: &str| -> (Option<Resolved>, usize) {
        let Some(r) = style.and_then(|s| child(s, name)) else { return (None, 0) };
        let idx = attr(r, "idx").and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
        (color_in(r).map(|c| ctx.resolve(&c, None)), idx)
    };
    let (fill, fill_idx) = get("fillRef");
    let (line, line_idx) = get("lnRef");
    let (font, _) = get("fontRef");
    StyleRefs { fill, fill_idx, line, line_idx, font }
}

fn line_of(ctx: &mut Ctx, ln: Node, ph_color: Option<&Resolved>, default_width: f64) -> Option<Line> {
    let spec = ctx.fill_of(ln);
    let color = match spec {
        Some(FillSpec::None) => return None,
        Some(FillSpec::Solid(c)) => ctx.resolve(&c, ph_color),
        Some(FillSpec::Gradient(stops, ..)) => stops.first().map(|s| ctx.resolve(&s.1, ph_color)).unwrap_or(Resolved { color: "#000000".into(), alpha: 1.0, scheme: None }),
        _ => match ph_color {
            Some(c) => c.clone(),
            None => return None,
        },
    };
    let dash = match child(ln, "prstDash").and_then(|d| attr(d, "val")).unwrap_or("solid") {
        "dash" | "sysDash" => "dash",
        "dot" | "sysDot" => "dot",
        "dashDot" | "sysDashDot" | "sysDashDotDot" | "lgDashDotDot" => "dashDot",
        "lgDash" => "longDash",
        "lgDashDot" => "longDashDot",
        _ => "solid",
    };
    Some(Line { color: color.color, width: util::round2(attr_f(ln, "w").map_or(default_width, |w| w / 12700.0)), dash: dash.into(), alpha: util::round2(color.alpha), scheme: color.scheme })
}

fn arrow_of(ln: Option<Node>) -> Option<Arrow> {
    let ln = ln?;
    let end = |name: &str| child(ln, name).and_then(|e| attr(e, "type")).unwrap_or("none").to_string();
    let a = Arrow { tail: end("headEnd"), head: end("tailEnd") };
    if a.head == "none" && a.tail == "none" {
        None
    } else {
        Some(a)
    }
}

fn shadow_of(ctx: &Ctx, sp_pr: Node) -> Option<Shadow> {
    let sh = child(sp_pr, "effectLst").and_then(|e| child(e, "outerShdw"))?;
    let c = color_in(sh).map(|c| ctx.resolve(&c, None)).unwrap_or(Resolved { color: "#000000".into(), alpha: 0.4, scheme: None });
    let dist = attr_f(sh, "dist").unwrap_or(0.0) / 12700.0;
    let dir = (attr_f(sh, "dir").unwrap_or(0.0) / 60000.0).to_radians();
    Some(Shadow { color: c.color, blur: util::round2(attr_f(sh, "blurRad").unwrap_or(0.0) / 12700.0), dx: util::round2(dist * dir.cos()), dy: util::round2(dist * dir.sin()), alpha: util::round2(c.alpha) })
}

fn effects_of(ctx: &Ctx, sp_pr: Node) -> Option<Effects> {
    effects3::read(sp_pr, &|n| color_in(n).map(|c| ctx.resolve(&c, None)).map_or(("#000000".into(), 0.5), |r| (r.color, util::round2(r.alpha))))
}

fn geometry(el: &mut El, sp_pr: Node, w: f64, h: f64) {
    if let Some(p) = child(sp_pr, "prstGeom") {
        let prst = attr(p, "prst").unwrap_or("rect").to_string();
        let adj: BTreeMap<String, f64> = child(p, "avLst")
            .map(|l| children(l, "gd").filter_map(|g| Some((attr(g, "name")?.to_string(), attr(g, "fmla")?.strip_prefix("val ")?.trim().parse().ok()?))).collect())
            .unwrap_or_default();
        if !adj.is_empty() {
            el.adj = Some(adj);
        }
        el.shape = Some(if geom::exists(&prst) { prst } else { "rect".into() });
    } else if let Some(c) = child(sp_pr, "custGeom") {
        let def = geom::custom_from_xml(c);
        // A small outline (inside a group with units of its own) keeps its detail on a larger grid.
        let k = if w.max(h) < 200.0 { 400.0 / w.max(h).max(0.01) } else { 1.0 };
        let (w, h) = (w * k, h * k);
        let g = geom::eval(&def, w.max(0.01), h.max(0.01), &BTreeMap::new());
        let path = g.paths.iter().map(|p| p.d.as_str()).collect::<Vec<_>>().join(" ");
        if !path.is_empty() {
            el.custom = Some(CustomGeom { w: util::round2(w), h: util::round2(h), path });
        }
        el.shape = Some("rect".into());
    }
}

/// What every kind of element can have: hidden, its link's tip, what pointing at it does, sounds, decoration.
fn common_props(ctx: &mut Ctx, node: Node, el: &mut El) {
    let Some(c) = elements(node).find(|n| n.tag_name().name().starts_with("nv")).and_then(|n| child(n, "cNvPr")) else { return };
    el.invisible = matches!(attr(c, "hidden"), Some("1" | "true"));
    if let Some(h) = child(c, "hlinkClick") {
        el.link_tip = attr(h, "tooltip").unwrap_or("").into();
        if let Some(s) = child(h, "snd") {
            let src = util::attr_ns(s, "relationships", "embed").map(String::from).and_then(|id| ctx.sound(&id)).unwrap_or_default();
            el.click_sound = Some(Sound { name: attr(s, "name").unwrap_or("").into(), src, ..Default::default() });
        }
    }
    el.hover = child(c, "hlinkHover").and_then(|h| link_of(h, ctx));
    el.decorative = c.descendants().any(|n| n.tag_name().name() == "decorative" && attr(n, "val") != Some("0"));
    let cells = el.table.iter_mut().flat_map(|t| &mut t.rows).flatten().map(|c| &mut c.text);
    for b in el.text.iter_mut().chain(cells).flat_map(|t| &mut t.paragraphs).filter_map(|p| p.bullet.as_mut()).filter(|b| b.kind == "picture" && !b.src.starts_with("data:")) {
        match ctx.zip.bytes(&b.src) {
            Some(bytes) => b.src = util::picture_url(&bytes, &b.src),
            None => *b = Bullet::char("•"),
        }
    }
    let own = own_data(node);
    el.zoom_back = own.get("zoomBack").is_some();
    el.zoom_end = own.get("zoomEnd").and_then(|v| v.as_str()).map(String::from);
}

impl Ctx<'_, '_, '_> {
    /// The sound of a relationship, as a data URL.
    fn sound(&mut self, id: &str) -> Option<String> {
        let part = self.rels.get(id).filter(|r| !r.external)?.target.clone();
        let bytes = self.zip.bytes(&part)?;
        Some(format!("data:{};base64,{}", clip_mime(&part), util::b64_encode(&bytes)))
    }
}

/// Reads one shape-tree child; `group_fill`: the enclosing group's fill for grpFill.
fn read_node(ctx: &mut Ctx, node: Node, group_fill: Option<&Fill>, out: &mut Vec<El>) {
    let first = out.len();
    read_shape(ctx, node, group_fill, out);
    if matches!(node.tag_name().name(), "sp" | "cxnSp" | "pic" | "graphicFrame" | "grpSp") {
        if let Some(el) = out.get_mut(first) {
            common_props(ctx, node, el);
            let nv = elements(node).find(|n| n.tag_name().name().starts_with("nv"));
            el.tags = nv.and_then(|n| child(n, "nvPr")).map(|n| tags_of(n, &ctx.rels, ctx.zip)).unwrap_or_default();
        }
    }
}

/// The tags a list of custom data names.
fn tags_of(parent: Node, rels: &HashMap<String, Rel>, zip: &mut ZipIn) -> Vec<[String; 2]> {
    let part = || {
        let rid = util::attr_ns(child(child(parent, "custDataLst")?, "tags")?, "relationships", "id")?;
        rels.get(rid).map(|r| r.target.clone())
    };
    let Some(xml) = part().and_then(|p| zip.text(&p)) else { return Vec::new() };
    let Ok(doc) = roxmltree::Document::parse(&xml) else { return Vec::new() };
    children(doc.root_element(), "tag").filter_map(|t| Some([attr(t, "name")?.to_string(), attr(t, "val").unwrap_or("").to_string()])).collect()
}

fn read_shape(ctx: &mut Ctx, node: Node, group_fill: Option<&Fill>, out: &mut Vec<El>) {
    match node.tag_name().name() {
        "sp" | "cxnSp" => {
            if let Some(el) = read_sp(ctx, node, group_fill) {
                out.push(el);
            }
        }
        "pic" => {
            if let Some(el) = read_pic(ctx, node) {
                out.push(el);
            }
        }
        "graphicFrame" => {
            if let Some(list) = read_zooms(ctx, node) {
                out.extend(list);
            } else if let Some(el) = read_model(ctx, node) {
                out.push(el);
            } else if let Some(el) = read_frame(ctx, node) {
                out.push(el);
            }
        }
        "grpSp" => {
            if let Some(el) = read_group(ctx, node, group_fill) {
                out.push(el);
            }
        }
        "AlternateContent" if child(node, "Choice").is_some_and(|c| elements(c).any(|n| n.tag_name().name() == "contentPart")) => {
            // Ink: a part with the strokes; else its picture.
            match child(node, "Choice").and_then(|c| child(c, "contentPart")).and_then(|c| read_ink_part(ctx, c)) {
                Some(el) => out.push(el),
                None => {
                    for n in child(node, "Fallback").into_iter().flat_map(elements) {
                        read_node(ctx, n, group_fill, out);
                    }
                }
            }
        }
        "AlternateContent" => {
            // The first branch we understand.
            let branch = child(node, "Choice").filter(|c| elements(*c).any(|n| matches!(n.tag_name().name(), "sp" | "pic" | "graphicFrame" | "grpSp" | "cxnSp"))).or_else(|| child(node, "Fallback"));
            if let Some(b) = branch {
                for n in elements(b) {
                    read_node(ctx, n, group_fill, out);
                }
            }
        }
        _ => {}
    }
}

fn nv_info(node: Node, ctx: &Ctx) -> (String, u32, String, Option<String>) {
    let nv = elements(node).find(|n| n.tag_name().name().starts_with("nv"));
    let c = nv.and_then(|n| child(n, "cNvPr"));
    let name = c.and_then(|c| attr(c, "name")).unwrap_or("").to_string();
    let id = c.and_then(|c| attr(c, "id")).and_then(|v| v.parse().ok()).unwrap_or(0);
    let descr = c.and_then(|c| attr(c, "descr")).unwrap_or("").to_string();
    let link = c.and_then(|c| child(c, "hlinkClick")).and_then(|h| link_of(h, ctx));
    (name, id, descr, link)
}

fn link_of(h: Node, ctx: &Ctx) -> Option<String> {
    link_target(util::attr_ns(h, "relationships", "id").unwrap_or(""), attr(h, "action").unwrap_or(""), &ctx.rels)
}

/// A link: a web address, or a place in the show ("#next", "#part=<slide part>" until slides have ids).
fn link_target(id: &str, action: &str, rels: &HashMap<String, Rel>) -> Option<String> {
    if let Some(j) = action.strip_prefix("ppaction://hlinkshowjump?jump=") {
        return Some(
            match j {
                "nextslide" => "#next",
                "previousslide" => "#prev",
                "firstslide" => "#first",
                "lastslide" => "#last",
                "lastslideviewed" => "#back",
                "endshow" => "#end",
                _ => return None,
            }
            .to_string(),
        );
    }
    if let Some(name) = action.strip_prefix("ppaction://macro?name=") {
        return Some(format!("#macro={name}"));
    }
    if let Some(n) = action.strip_prefix("ppaction://customshow?id=") {
        return Some(format!("#show={}", n.split('&').next().unwrap_or("0")));
    }
    let r = rels.get(id)?;
    if action.starts_with("ppaction://hlinksldjump") || (!r.external && r.kind == "slide") {
        return Some(format!("#part={}", r.target));
    }
    r.external.then(|| r.target.clone())
}

/// Our own marker in a shape's extension list (`urn:myomnidocs:slide`).
fn own_ext<'a, 'i>(node: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    let nv = elements(node).find(|n| n.tag_name().name().starts_with("nv"))?;
    let ext_lst = child(nv, "nvPr").and_then(|p| child(p, "extLst"))?;
    children(ext_lst, "ext").filter(|e| attr(*e, "uri") == Some("urn:myomnidocs:slide")).find_map(|e| child(e, name))
}

/// Our own properties of an element (see the writer's `own_data`).
fn own_data(node: Node) -> serde_json::Value {
    let find = || {
        let nv = elements(node).find(|n| n.tag_name().name().starts_with("nv"))?;
        let list = child(nv, "cNvPr").and_then(|c| child(c, "extLst"))?;
        let data = children(list, "ext").filter(|e| attr(*e, "uri") == Some("urn:myomnidocs:slide")).find_map(|e| child(e, "data"))?;
        serde_json::from_str(&util::all_text(data)).ok()
    };
    find().unwrap_or_default()
}

fn read_ink_part(ctx: &mut Ctx, node: Node) -> Option<El> {
    let rid = util::attr_ns(node, "relationships", "id")?;
    let target = ctx.rels.get(rid)?.target.clone();
    let xml = ctx.zip.text(&target)?;
    let f = xfrm_of(node)?;
    let ink = crate::ink::from_inkml(&xml, f.w, f.h)?;
    let (name, spid, descr, _) = nv_info(node, ctx);
    Some(El { id: format!("sp{spid}"), name, alt: descr, rot: util::round2(f.rot), ink: Some(ink), ..El::new("ink", f.x, f.y, f.w, f.h) })
}

/// The shapes a connector is glued to ("sp" + shape id; the side when the site is one of the four).
fn conn_of(node: Node) -> Option<Conn> {
    let c = elements(node).find(|n| n.tag_name().name() == "nvCxnSpPr").and_then(|n| child(n, "cNvCxnSpPr"))?;
    let get = |k: &str| child(c, k).and_then(|e| Some(Glue { id: format!("sp{}", attr(e, "id")?), site: attr(e, "idx")?.parse().ok()? }));
    let conn = Conn { start: get("stCxn"), end: get("endCxn") };
    (conn.start.is_some() || conn.end.is_some()).then_some(conn)
}

/// Connection sites of the glued shapes as sides; ends glued to nothing come off.
fn settle_conns(els: &mut [El]) {
    let mut shapes: HashMap<String, String> = HashMap::new();
    for e in els.iter() {
        e.walk(&mut |e| {
            shapes.insert(e.id.clone(), e.shape.clone().unwrap_or_default());
        });
    }
    for e in els.iter_mut() {
        e.walk_mut(&mut |e| {
            let Some(c) = &mut e.conn else { return };
            for g in [&mut c.start, &mut c.end] {
                match g.as_ref().and_then(|g| shapes.get(&g.id)) {
                    Some(shape) => {
                        if let Some(g) = g {
                            let sites = super::write::side_sites(shape);
                            g.site = sites.iter().position(|s| *s == g.site).map_or(g.site.min(3), |i| i as u32);
                        }
                    }
                    None => *g = None,
                }
            }
            if c.start.is_none() && c.end.is_none() {
                e.conn = None;
            }
        });
    }
}

fn clip_mime(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "ogv" => "video/ogg",
        "mov" => "video/quicktime",
        "avi" => "video/x-msvideo",
        "wmv" => "video/x-ms-wmv",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" | "oga" => "audio/ogg",
        "m4a" => "audio/mp4",
        "weba" => "audio/webm",
        "flac" => "audio/flac",
        "wma" => "audio/x-ms-wma",
        "mid" | "midi" => "audio/midi",
        _ => "application/octet-stream",
    }
}

fn ph_name(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "title" | "ctrTitle" => "title",
        "subTitle" => "subtitle",
        "body" | "obj" | "tbl" | "chart" | "clipArt" | "dgm" | "media" => "body",
        "pic" => "picture",
        "ftr" => "footer",
        "sldNum" => "slideNumber",
        "dt" => "date",
        _ => return None,
    })
}

fn read_sp(ctx: &mut Ctx, node: Node, group_fill: Option<&Fill>) -> Option<El> {
    let (name, spid, descr, link) = nv_info(node, ctx);
    let ph = ph_of(node);
    let chain = ctx.chain(&ph);
    let frame = xfrm_of(node).or_else(|| chain.0.and_then(xfrm_of)).or_else(|| chain.1.and_then(xfrm_of)).unwrap_or_default();
    let sp_pr = child(node, "spPr");
    let refs = style_refs(ctx, node);
    let is_cxn = node.tag_name().name() == "cxnSp";
    let prst = sp_pr.and_then(|s| child(s, "prstGeom")).and_then(|p| attr(p, "prst")).unwrap_or("");
    let is_line = is_cxn || matches!(prst, "line" | "straightConnector1" | "lineInv") || prst.starts_with("bentConnector") || prst.starts_with("curvedConnector");
    let txbox = elements(node).find(|n| n.tag_name().name() == "nvSpPr").and_then(|n| child(n, "cNvSpPr")).and_then(|c| attr(c, "txBox")).is_some_and(|v| v == "1");
    let mut el = El::new(if is_line { "line" } else if txbox || ph.is_some() { "text" } else { "shape" }, frame.x, frame.y, frame.w, frame.h);
    el.rot = util::round2(frame.rot);
    el.flip_h = frame.flip_h;
    el.flip_v = frame.flip_v;
    el.name = name;
    el.alt = descr;
    el.link = link;
    el.id = format!("sp{spid}");
    el.placeholder = ph.as_ref().and_then(|p| ph_name(&p.kind)).map(String::from);
    // Geometry.
    if let Some(sp) = sp_pr {
        geometry(&mut el, sp, frame.w, frame.h);
    }
    if el.shape.is_none() {
        el.shape = Some("rect".into());
    }
    // Fill: own, then the placeholder chain, then the style.
    let mut fill_spec = sp_pr.and_then(|s| ctx.fill_of(s));
    if fill_spec.is_none() {
        for n in [chain.0, chain.1].into_iter().flatten() {
            if let Some(f) = child(n, "spPr").and_then(|s| ctx.fill_of(s)) {
                fill_spec = Some(f);
                break;
            }
        }
    }
    el.fill = match fill_spec {
        Some(FillSpec::Group) => group_fill.cloned(),
        Some(f) => Some(ctx.fill(&f, None)),
        None if refs.fill_idx > 0 && !is_line => {
            let style = ctx.theme.fill_styles.get(refs.fill_idx - 1).cloned().unwrap_or(FillSpec::Solid(ColorSpec { base: Base::Placeholder, mods: vec![] }));
            Some(ctx.fill(&style, refs.fill.as_ref()))
        }
        None => None,
    };
    if matches!(el.fill, Some(Fill::None)) {
        el.fill = None;
    }
    // Line.
    let ln = sp_pr.and_then(|s| child(s, "ln")).or_else(|| [chain.0, chain.1].into_iter().flatten().find_map(|n| child(n, "spPr").and_then(|s| child(s, "ln"))));
    let style_width = if refs.line_idx > 0 { ctx.theme.line_widths.get(refs.line_idx - 1).copied().unwrap_or(0.75) } else { 0.75 };
    el.line = match ln {
        Some(l) => line_of(ctx, l, refs.line.as_ref(), style_width),
        None if refs.line_idx > 0 => refs.line.clone().map(|c| Line { color: c.color, width: util::round2(style_width), alpha: util::round2(c.alpha), scheme: c.scheme, ..Default::default() }),
        None => None,
    };
    el.arrow = arrow_of(ln);
    if is_line {
        el.conn = conn_of(node);
        if el.line.is_none() && ln.is_none() {
            el.line = Some(Line::default());
        }
    }
    if let Some(sp) = sp_pr {
        el.shadow = shadow_of(ctx, sp);
        el.effects = effects_of(ctx, sp);
        if let Some(a) = child(sp, "blipFill").and_then(|b| child(b, "blip")).and_then(|b| child(b, "alphaModFix")).and_then(|a| attr_f(a, "amt")).filter(|a| *a < 100_000.0) {
            el.effects.get_or_insert_default().fill_alpha = Some(util::round2(a / 100_000.0));
        }
    }
    // Text.
    if let Some(body) = child(node, "txBody") {
        let layers = ctx.text_layers(&ph, chain);
        let base = ctx.body_layers(chain);
        let major = ph.as_ref().is_some_and(|p| master_kind(&p.kind) == "title");
        let tb = ctx.text_body(body, &layers, base, refs.font.as_ref(), major, None);
        let empty = tb.paragraphs.iter().all(|p| p.runs.iter().all(|r| r.text.is_empty()));
        if !(is_line && empty) {
            el.text = Some(tb);
        }
    } else if ph.is_some() {
        el.text = Some(TextBody::default());
    }
    let own = own_data(node);
    el.locked = own.get("locked").is_some();
    // Decorative text: ours (with the text as it is now), or another program's warped text.
    if let (Some(body), Some(text), None) = (child(node, "txBody"), &el.text, &el.fill) {
        let now = text.paragraphs.iter().map(Para::plain).collect::<Vec<_>>().join("\n");
        let art = match own.get("art") {
            Some(a) => {
                let mut a = a.clone();
                a["text"] = now.into();
                Some(a)
            }
            None => art::read(body, text, &|n| color_in(n).map(|c| ctx.resolve(&c, None)).map(|r| (r.color, util::round2(r.alpha)))),
        };
        if art.is_some() {
            el.kind = "wordart".into();
            el.art = art;
            el.text = None;
            el.shape = None;
        }
    }
    // An equation (a formula paragraph).
    if let Some(m) = child(node, "txBody").and_then(|b| descendant(b, "oMath")) {
        let latex = docscore::math::omml_to_tex(m);
        let rpr = m.descendants().find(|n| n.tag_name().name() == "rPr" && attr(*n, "sz").is_some());
        let size = rpr.and_then(|r| attr_f(r, "sz")).map_or(28.0, |v| v / 100.0);
        let color = rpr.and_then(|r| descendant(r, "srgbClr")).and_then(|c| attr(c, "val")).map(|v| format!("#{}", v.to_ascii_lowercase())).unwrap_or_default();
        el.kind = "math".into();
        el.text = None;
        el.fill = None;
        el.line = None;
        el.math = Some(MathObj { mathml: docscore::math::to_mathml(&latex, true), latex, size, color });
    }
    // A zoom (ours): the slide it goes to.
    if own_ext(node, "zoom").is_some() {
        if let Some(target) = el.link.take().filter(|l| l.starts_with("#part=")) {
            el.kind = "zoom".into();
            el.zoom = Some(target);
            el.text = None;
        }
    }
    Some(el)
}

fn read_pic(ctx: &mut Ctx, node: Node) -> Option<El> {
    let (name, spid, descr, link) = nv_info(node, ctx);
    let ph = ph_of(node);
    let chain = ctx.chain(&ph);
    let frame = xfrm_of(node).or_else(|| chain.0.and_then(xfrm_of)).or_else(|| chain.1.and_then(xfrm_of)).unwrap_or_default();
    let blip_fill = child(node, "blipFill")?;
    let blip = child(blip_fill, "blip")?;
    let rid = util::attr_ns(blip, "relationships", "embed").or_else(|| util::attr_ns(blip, "relationships", "link"))?;
    let target = ctx.rels.get(rid)?.target.clone();
    let bytes = ctx.zip.bytes(&target)?;
    let mut el = El::new("image", frame.x, frame.y, frame.w, frame.h);
    el.id = format!("sp{spid}");
    el.rot = util::round2(frame.rot);
    el.flip_h = frame.flip_h;
    el.flip_v = frame.flip_v;
    el.name = name;
    el.alt = descr;
    el.link = link;
    el.placeholder = ph.as_ref().and_then(|p| ph_name(&p.kind)).map(String::from);
    el.src = Some(util::picture_url(&bytes, &target));
    el.locked = own_data(node).get("locked").is_some();
    // Adjustments.
    let recolor = effects3::read_recolor(blip, &|n| color_spec(n).map(|c| ctx.resolve(&c, None).color));
    if let Some(a) = child(blip, "alphaModFix").and_then(|a| attr_f(a, "amt")) {
        el.opacity = util::round2((a / 100_000.0).clamp(0.0, 1.0));
    }
    if let Some(l) = child(blip, "lum") {
        el.bright = util::round2(attr_f(l, "bright").unwrap_or(0.0) / 100_000.0);
        el.contrast = util::round2(attr_f(l, "contrast").unwrap_or(0.0) / 100_000.0);
    } else if let Some(bc) = descendant(blip, "brightnessContrast") {
        el.bright = util::round2(attr_f(bc, "bright").unwrap_or(0.0) / 100_000.0);
        el.contrast = util::round2(attr_f(bc, "contrast").unwrap_or(0.0) / 100_000.0);
    }
    // Sound or video: the clip (the picture is its poster).
    let nv_pr = elements(node).find(|n| n.tag_name().name() == "nvPicPr").and_then(|n| child(n, "nvPr"));
    if let Some(file) = nv_pr.and_then(|p| elements(p).find(|n| matches!(n.tag_name().name(), "videoFile" | "audioFile" | "wavAudioFile" | "quickTimeFile"))) {
        let kind = if matches!(file.tag_name().name(), "videoFile" | "quickTimeFile") { "video" } else { "audio" };
        if let Some(url) = util::attr_ns(file, "relationships", "link").and_then(|id| ctx.rels.get(id)).filter(|r| r.external && r.target.starts_with("http")).map(|r| r.target.clone()) {
            el.kind = "media".into();
            let poster = el.src.replace(url).filter(|p| !p.ends_with(BLANK_PICTURE));
            el.media = Some(MediaInfo { kind: "online".into(), poster, ..Default::default() });
            return Some(el);
        }
        let embed = nv_pr.and_then(|p| p.descendants().find(|n| n.tag_name().name() == "media")).and_then(|m| util::attr_ns(m, "relationships", "embed"));
        let rel = embed.or_else(|| util::attr_ns(file, "relationships", "link")).or_else(|| util::attr_ns(file, "relationships", "embed")).and_then(|id| ctx.rels.get(id)).filter(|r| !r.external).cloned();
        if let Some(clip) = rel.as_ref().and_then(|r| ctx.zip.bytes(&r.target)) {
            let own = own_ext(node, "media");
            let mime = own.and_then(|o| attr(o, "mime")).map(String::from).unwrap_or_else(|| clip_mime(&rel.as_ref().map(|r| r.target.clone()).unwrap_or_default()).to_string());
            let flag = |k: &str| own.and_then(|o| attr(o, k)).is_some_and(|v| v == "1" || v == "true");
            // (Our stand-in picture when the clip had none.)
            let poster = el.src.take().filter(|p| !p.ends_with(BLANK_PICTURE));
            el.kind = "media".into();
            el.src = Some(format!("data:{mime};base64,{}", util::b64_encode(&clip)));
            let num = |k: &str| own.and_then(|o| attr_f(o, k)).unwrap_or(0.0);
            let captions = match own {
                Some(o) => children(o, "track").map(|t| Caption { label: attr(t, "label").unwrap_or("").into(), lang: attr(t, "lang").unwrap_or("").into(), vtt: util::all_text(t) }).collect(),
                None => nv_pr.map(|p| caption_parts(ctx, p)).unwrap_or_default(),
            };
            // Cut by another program: only the start is an absolute time.
            let st = nv_pr.and_then(|p| descendant(p, "trim")).and_then(|t| attr_f(t, "st")).unwrap_or(0.0) / 1000.0;
            let trim_start = if own.is_some() { num("start") } else { st };
            el.media = Some(MediaInfo { kind: kind.into(), mime, autoplay: flag("autoplay"), looping: flag("loop"), poster, trim_start, trim_end: num("end"), duration: num("length"), captions, ..Default::default() });
            if let Some(m) = nv_pr.and_then(|p| p.descendants().find(|n| n.tag_name().name() == "media" && n.parent().is_some_and(|e| attr(e, "uri") != Some("urn:myomnidocs:slide")))) {
                let info = el.media.get_or_insert_with(Default::default);
                let ms = |n: Node, k: &str| attr_f(n, k).unwrap_or(0.0) / 1000.0;
                if let Some(f) = child(m, "fade") {
                    (info.fade_in, info.fade_out) = (ms(f, "in"), ms(f, "out"));
                }
                info.bookmarks = child(m, "bmkLst").map(|l| children(l, "bmk").map(|b| Bookmark { name: attr(b, "name").unwrap_or("").into(), time: ms(b, "time") }).collect()).unwrap_or_default();
            }
            return Some(el);
        }
    }
    if let Some(r) = child(blip_fill, "srcRect") {
        let f = |k: &str| util::round2(attr_f(r, k).unwrap_or(0.0) / 100_000.0);
        let c = Crop { l: f("l"), t: f("t"), r: f("r"), b: f("b") };
        if c != Crop::default() {
            el.crop = Some(c);
        }
    }
    let sp_pr = child(node, "spPr");
    if let Some(sp) = sp_pr {
        geometry(&mut el, sp, frame.w, frame.h);
        if el.shape.as_deref() == Some("rect") && el.custom.is_none() {
            el.shape = None;
        }
        if let Some(l) = child(sp, "ln") {
            el.line = line_of(ctx, l, None, 0.75);
        }
        el.shadow = shadow_of(ctx, sp);
        el.effects = effects_of(ctx, sp);
    }
    if !recolor.is_empty() {
        el.effects.get_or_insert_default().recolor = recolor;
    }
    Some(el)
}

/// What stands in for a clip's picture when it has none.
const BLANK_PICTURE: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/// Subtitle parts of a clip (a list of tracks, each its own WebVTT part).
fn caption_parts(ctx: &mut Ctx, nv_pr: Node) -> Vec<Caption> {
    let tracks: Vec<(String, String, String)> = nv_pr
        .descendants()
        .filter(|n| n.tag_name().name() == "track")
        .filter_map(|n| Some((attr(n, "label").unwrap_or("").to_string(), attr(n, "lang").unwrap_or("").to_string(), ctx.rels.get(util::attr_ns(n, "relationships", "embed")?)?.target.clone())))
        .collect();
    tracks.into_iter().filter_map(|(label, lang, part)| ctx.zip.text(&part).map(|vtt| Caption { label, lang, vtt })).collect()
}

/// Slide, section and summary zoom frames: one zoom each (a summary: one per section), going to "#sld=<slide number>"
/// or "#sec=<section id>" until slides have ids.
fn read_zooms(ctx: &mut Ctx, node: Node) -> Option<Vec<El>> {
    let data = descendant(node, "graphicData")?;
    let uri = attr(data, "uri").unwrap_or("");
    let summary = uri.ends_with("/summaryzoom");
    if !(summary || uri.ends_with("/slidezoom") || uri.ends_with("/sectionzoom")) {
        return None;
    }
    let (name, spid, descr, _) = nv_info(node, ctx);
    let frame = xfrm_of(node).unwrap_or_default();
    let mut out = Vec::new();
    for (k, obj) in data.descendants().filter(|n| n.tag_name().name().ends_with("ZmObj")).enumerate() {
        let props = child(obj, "zmPr");
        let sp = props.and_then(|p| elements(p).find(|n| n.tag_name().name() == "spPr"));
        let xf = sp.and_then(|s| child(s, "xfrm"));
        let num = |n: Option<Node>, k: &str| n.and_then(|n| attr_f(n, k)).map(|v| util::round2(v / 12700.0));
        let (off, ext) = (xf.and_then(|x| child(x, "off")), xf.and_then(|x| child(x, "ext")));
        let (x, y, w, h) = if summary {
            (frame.x + num(off, "x").unwrap_or(0.0), frame.y + num(off, "y").unwrap_or(0.0), num(ext, "cx").unwrap_or(frame.w), num(ext, "cy").unwrap_or(frame.h))
        } else {
            (frame.x, frame.y, frame.w, frame.h)
        };
        let mut el = El::new("zoom", x, y, w, h);
        el.id = if summary { format!("sp{spid}z{k}") } else { format!("sp{spid}") };
        if !summary {
            el.name = name.clone();
            el.alt = descr.clone();
        }
        el.zoom = attr(obj, "sldId").map(|v| format!("#sld={v}")).or_else(|| attr(obj, "sectionId").map(|v| format!("#sec={v}")));
        el.zoom_back = props.and_then(|p| attr(p, "returnToParent")).is_some_and(|v| v == "1" || v == "true");
        el.zoom_summary = summary;
        el.line = sp.and_then(|s| child(s, "ln")).and_then(|ln| line_of(ctx, ln, None, 0.75));
        out.push(el);
    }
    (!out.is_empty()).then_some(out)
}

/// A 3D model frame: the model part, its turn and its picture.
fn read_model(ctx: &mut Ctx, node: Node) -> Option<El> {
    let (m, rid, poster) = super::am3d::read(node)?;
    let (name, spid, descr, link) = nv_info(node, ctx);
    let frame = xfrm_of(node).unwrap_or_default();
    let target = ctx.rels.get(&rid)?.target.clone();
    let bytes = ctx.zip.bytes(&target)?;
    let mut el = El::new("model3d", frame.x, frame.y, frame.w, frame.h);
    el.rot = frame.rot;
    el.id = format!("sp{spid}");
    (el.name, el.alt, el.link) = (name, descr, link);
    el.src = Some(format!("data:{};base64,{}", super::am3d::CT_GLB, util::b64_encode(&bytes)));
    let picture = poster.and_then(|p| ctx.rels.get(&p).map(|r| r.target.clone())).and_then(|t| ctx.zip.bytes(&t).map(|b| util::data_url(&b, &t)));
    el.model3d = Some(Model3d { format: "glb".into(), poster: picture, ..m });
    Some(el)
}

fn read_frame(ctx: &mut Ctx, node: Node) -> Option<El> {
    let (name, spid, descr, _) = nv_info(node, ctx);
    let frame = xfrm_of(node).unwrap_or_default();
    let data = descendant(node, "graphicData")?;
    let uri = attr(data, "uri").unwrap_or("");
    let mut el = El::new("shape", frame.x, frame.y, frame.w, frame.h);
    el.id = format!("sp{spid}");
    el.name = name;
    el.alt = descr;
    if let Some(tbl) = child(data, "tbl") {
        el.kind = "table".into();
        el.table = Some(read_table(ctx, tbl));
        return Some(el);
    }
    if uri.ends_with("/chart") || uri == chart::NS_CX {
        let c = child(data, "chart")?;
        let rid = util::attr_ns(c, "relationships", "id")?;
        let target = ctx.rels.get(rid)?.target.clone();
        let xml = ctx.zip.text(&target)?;
        let resolve = |n: Node| color_spec(n).map(|c| ctx.resolve(&c, None).color);
        let chart = if uri == chart::NS_CX { chart::read_newer(&xml, &resolve)? } else { chart::read(&xml, &resolve)? };
        ctx.charts += 1;
        el.kind = "chart".into();
        el.chart = Some(chart);
        return Some(el);
    }
    if uri.ends_with("/diagram") {
        if let Some(d) = read_diagram(ctx, data, &el) {
            return Some(d);
        }
    }
    // A file put on the slide.
    if let Some(o) = descendant(data, "oleObj") {
        let part = util::attr_ns(o, "relationships", "id").and_then(|id| ctx.rels.get(id)).filter(|r| !r.external).map(|r| r.target.clone());
        if let Some((part, bytes)) = part.and_then(|p| ctx.zip.bytes(&p).map(|b| (p, b))) {
            let ext = part.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
            let title = attr(o, "name").unwrap_or("").to_string();
            let file = match ext.as_str() {
                "bin" => ole::unwrap(&bytes),
                "xls" | "doc" | "ppt" | "xlsx" | "xlsm" | "docx" | "docm" | "pptx" | "pptm" => Some((if title.to_ascii_lowercase().ends_with(&format!(".{ext}")) { title.clone() } else { format!("{}.{ext}", if title.is_empty() { "object" } else { &title }) }, bytes)),
                _ => None,
            };
            if let Some((name, data)) = file {
                let picture = descendant(node, "pic").and_then(|p| read_pic(ctx, p));
                el.line = picture.as_ref().and_then(|p| p.line.clone());
                let poster = picture.and_then(|p| p.src);
                el.kind = "object".into();
                el.src = Some(format!("data:application/octet-stream;base64,{}", util::b64_encode(&data)));
                el.file = name;
                el.media = Some(MediaInfo { kind: "object".into(), poster, ..Default::default() });
                return Some(el);
            }
        }
    }
    // Diagrams, OLE objects and other frames: their fallback picture when there is one.
    if let Some(pic) = descendant(node, "pic") {
        if let Some(mut p) = read_pic(ctx, pic) {
            p.x = el.x;
            p.y = el.y;
            p.w = el.w;
            p.h = el.h;
            return Some(p);
        }
    }
    None
}

/// A diagram: its outline (data part) and the shapes as laid out (drawing part, relative to the frame).
fn read_diagram(ctx: &mut Ctx, data: Node, frame: &El) -> Option<El> {
    let ids = child(data, "relIds")?;
    let dm = util::attr_ns(ids, "relationships", "dm").and_then(|id| ctx.rels.get(id)).map(|r| r.target.clone());
    let data_xml = dm.as_ref().and_then(|p| ctx.zip.text(p));
    let outline = data_xml.as_deref().and_then(diagram::read_data);
    // The drawing: named by the data part, else the slide's only drawing relationship.
    let drawing_rel = data_xml.as_deref().and_then(|x| {
        let doc = util::parse_xml(x).ok()?;
        let ext = doc.descendants().find(|n| n.tag_name().name() == "dataModelExt")?;
        attr(ext, "relId").map(String::from)
    });
    let drawing = drawing_rel.and_then(|id| ctx.rels.get(&id).map(|r| r.target.clone())).or_else(|| {
        let all: Vec<&Rel> = ctx.rels.values().filter(|r| r.kind == "diagramDrawing").collect();
        (all.len() == 1).then(|| all[0].target.clone())
    });
    let mut kids = Vec::new();
    if let Some(path) = drawing {
        if let Some(xml) = ctx.zip.text(&path) {
            if let Ok(doc) = util::parse_xml(&xml) {
                if let Some(tree) = descendant(doc.root_element(), "spTree") {
                    let saved = std::mem::replace(&mut ctx.rels, util::relationships(ctx.zip, &path));
                    for n in elements(tree) {
                        read_node(ctx, n, None, &mut kids);
                    }
                    ctx.rels = saved;
                }
            }
        }
    }
    if outline.is_none() && kids.is_empty() {
        return None;
    }
    for k in &mut kids {
        k.walk_mut(&mut |e| {
            e.x += frame.x;
            e.y += frame.y;
            e.id.clear();
        });
    }
    // Node pictures come back as pictures, and into their nodes.
    let mut outline = outline;
    for k in &mut kids {
        let Some(i) = k.name.strip_prefix("node:").and_then(|n| n.parse::<usize>().ok()) else { continue };
        if let Some(Fill::Image { src, .. }) = k.fill.clone() {
            if let Some(node) = outline.as_mut().and_then(|d| d.nodes.get_mut(i)) {
                node.pic = Some(src.clone());
            }
            k.kind = "image".into();
            k.src = Some(src);
            k.fill = None;
            if k.shape.as_deref() == Some("rect") {
                k.shape = None;
            }
        }
    }
    let mut el = frame.clone();
    el.kind = if outline.is_some() { "diagram".into() } else { "group".into() };
    el.diagram = outline;
    el.children = kids;
    Some(el)
}

fn table_style_name(ctx: &mut Ctx, id: &str) -> String {
    if let Some(n) = crate::tablestyles::from_guid(id) {
        return n;
    }
    // A style defined in the package: by its name.
    if let Some(xml) = ctx.zip.text("ppt/tableStyles.xml") {
        if let Ok(doc) = util::parse_xml(&xml) {
            if let Some(st) = doc.descendants().find(|n| n.tag_name().name() == "tblStyle" && attr(*n, "styleId").is_some_and(|s| s.eq_ignore_ascii_case(id))) {
                if let Some(n) = crate::tablestyles::from_name(attr(st, "styleName").unwrap_or("")) {
                    return n;
                }
            }
        }
    }
    "medium2-accent1".into()
}

fn read_table(ctx: &mut Ctx, tbl: Node) -> Table {
    let mut t = Table::default();
    let pr = child(tbl, "tblPr");
    let flag = |k: &str| pr.and_then(|p| util::attr_bool(p, k)).unwrap_or(false);
    t.first_row = flag("firstRow");
    t.band_rows = flag("bandRow");
    t.first_col = flag("firstCol");
    t.last_row = flag("lastRow");
    t.last_col = flag("lastCol");
    t.band_cols = flag("bandCol");
    t.style = match pr.and_then(|p| child(p, "tableStyleId")).and_then(|s| s.text()) {
        Some(id) => table_style_name(ctx, id.trim()),
        None => {
            if pr.is_some_and(|p| elements(p).any(|c| c.tag_name().name().ends_with("Fill"))) {
                "none".into()
            } else {
                "medium2-accent1".into()
            }
        }
    };
    t.col_widths = child(tbl, "tblGrid").map(|g| children(g, "gridCol").map(|c| util::round2(attr_f(c, "w").unwrap_or(0.0) / 12700.0)).collect()).unwrap_or_default();
    let theme = ctx.theme.theme.clone();
    let row_count = children(tbl, "tr").count();
    let col_count = t.col_widths.len().max(1);
    let layers = vec![ctx.default_style.clone()];
    for (ri, tr) in children(tbl, "tr").enumerate() {
        t.row_heights.push(util::round2(attr_f(tr, "h").unwrap_or(0.0) / 12700.0));
        let mut row = Vec::new();
        for tc in children(tr, "tc") {
            let mut cell = Cell { grid_span: attr(tc, "gridSpan").and_then(|v| v.parse().ok()).unwrap_or(1), row_span: attr(tc, "rowSpan").and_then(|v| v.parse().ok()).unwrap_or(1), ..Default::default() };
            cell.h_merge = util::attr_bool(tc, "hMerge").unwrap_or(false);
            cell.v_merge = util::attr_bool(tc, "vMerge").unwrap_or(false);
            // What the style gives the cell's text: bold in the header parts, its colour where it is not the usual dark text.
            let ci = row.len();
            let look = crate::tablestyles::cell_look(&t, &theme, ri, ci, ri + cell.row_span.max(1) as usize - 1, ci + cell.grid_span.max(1) as usize - 1, row_count, col_count);
            let color = look.text_slot.filter(|s| look.bold || !matches!(s.as_str(), "dk1" | "tx1")).map(|s| ColorSpec { base: Base::Scheme(s), mods: vec![] });
            let header = (look.bold || color.is_some()).then(|| ParaP { run: RunP { bold: look.bold.then_some(true), color, ..Default::default() }, ..Default::default() });
            if let Some(body) = child(tc, "txBody") {
                cell.text = ctx.text_body(body, &layers, BodyP::default(), None, false, header.as_ref());
            }
            let tcpr = child(tc, "tcPr");
            let mar = |k: &str, d: f64| tcpr.and_then(|p| attr_f(p, k)).map_or(d, |v| util::round2(v / 12700.0));
            cell.text.insets = [mar("marL", 7.2), mar("marT", 3.6), mar("marR", 7.2), mar("marB", 3.6)];
            cell.text.v_align = match tcpr.and_then(|p| attr(p, "anchor")) {
                Some("ctr") => "middle",
                Some("b") => "bottom",
                _ => "top",
            }
            .into();
            if let Some(p) = tcpr {
                if let Some(f) = ctx.fill_of(p) {
                    let f = ctx.fill(&f, None);
                    cell.fill = Some(f);
                }
                let mut b = Borders::default();
                let mut any = false;
                for (tag, slot) in [("lnL", &mut b.l), ("lnR", &mut b.r), ("lnT", &mut b.t), ("lnB", &mut b.b), ("lnTlToBr", &mut b.down), ("lnBlToTr", &mut b.up)] {
                    if let Some(l) = child(p, tag) {
                        any = true;
                        *slot = line_of(ctx, l, None, 1.0);
                    }
                }
                if any {
                    cell.borders = Some(b);
                }
            }
            row.push(cell);
        }
        t.rows.push(row);
    }
    t
}

/// Maps a group's children (in its child space) to the parent's space.
fn map_into_group(el: &mut El, gx: &Frame, ch_off: (f64, f64), ch_ext: (f64, f64)) {
    let sx = if ch_ext.0.abs() > 1e-9 { gx.w / ch_ext.0 } else { 1.0 };
    let sy = if ch_ext.1.abs() > 1e-9 { gx.h / ch_ext.1 } else { 1.0 };
    let (gcx, gcy) = (gx.x + gx.w / 2.0, gx.y + gx.h / 2.0);
    el.walk_mut(&mut |e| {
        // Scale into the group's box.
        let mut cx = gx.x + (e.x + e.w / 2.0 - ch_off.0) * sx;
        let mut cy = gx.y + (e.y + e.h / 2.0 - ch_off.1) * sy;
        let (w, h) = (e.w * sx, e.h * sy);
        if gx.flip_h {
            cx = 2.0 * gcx - cx;
            e.flip_h = !e.flip_h;
            e.rot = (360.0 - e.rot).rem_euclid(360.0);
        }
        if gx.flip_v {
            cy = 2.0 * gcy - cy;
            e.flip_v = !e.flip_v;
            e.rot = (360.0 - e.rot).rem_euclid(360.0);
        }
        if gx.rot != 0.0 {
            let a = gx.rot.to_radians();
            let (dx, dy) = (cx - gcx, cy - gcy);
            cx = gcx + dx * a.cos() - dy * a.sin();
            cy = gcy + dx * a.sin() + dy * a.cos();
            e.rot = (e.rot + gx.rot).rem_euclid(360.0);
        }
        e.x = cx - w / 2.0;
        e.y = cy - h / 2.0;
        e.w = w;
        e.h = h;
        e.rot = util::round2(e.rot);
        // Text inside scaled groups keeps its size (as the presentation program shows it).
    });
}

fn bbox(children: &[El]) -> Option<(f64, f64, f64, f64)> {
    let mut b: Option<(f64, f64, f64, f64)> = None;
    for c in children {
        let r = (c.x, c.y, c.x + c.w, c.y + c.h);
        b = Some(match b {
            None => r,
            Some(o) => (o.0.min(r.0), o.1.min(r.1), o.2.max(r.2), o.3.max(r.3)),
        });
    }
    b
}

fn read_group(ctx: &mut Ctx, node: Node, outer_fill: Option<&Fill>) -> Option<El> {
    let (name, spid, descr, link) = nv_info(node, ctx);
    let pr = child(node, "grpSpPr");
    let x = pr.and_then(|p| child(p, "xfrm"));
    let frame = xfrm_of(node).unwrap_or_default();
    let ch_off = x.and_then(|x| child(x, "chOff")).map(|o| (attr_f(o, "x").unwrap_or(0.0) / 12700.0, attr_f(o, "y").unwrap_or(0.0) / 12700.0)).unwrap_or((frame.x, frame.y));
    let ch_ext = x.and_then(|x| child(x, "chExt")).map(|o| (attr_f(o, "cx").unwrap_or(0.0) / 12700.0, attr_f(o, "cy").unwrap_or(0.0) / 12700.0)).unwrap_or((frame.w, frame.h));
    let own_fill = pr.and_then(|p| ctx.fill_of(p)).map(|f| match f {
        FillSpec::Group => outer_fill.cloned().unwrap_or(Fill::None),
        f => ctx.fill(&f, None),
    });
    let fill_for_children = own_fill.clone().or_else(|| outer_fill.cloned());
    let mut kids = Vec::new();
    for c in elements(node) {
        read_node(ctx, c, fill_for_children.as_ref(), &mut kids);
    }
    if kids.is_empty() {
        return None;
    }
    let mut group = El::new("group", 0.0, 0.0, 0.0, 0.0);
    group.children = kids;
    for c in &mut group.children {
        map_into_group(c, &frame, ch_off, ch_ext);
    }
    let (x0, y0, x1, y1) = bbox(&group.children)?;
    group.x = x0;
    group.y = y0;
    group.w = x1 - x0;
    group.h = y1 - y0;
    group.id = format!("sp{spid}");
    group.name = name;
    group.alt = descr;
    group.link = link;
    let own = own_data(node);
    group.locked = own.get("locked").is_some();
    // Our ink: the strokes.
    if let (Some(ink), Some(was)) = (own.get("ink").and_then(|v| serde_json::from_value(v.clone()).ok()), own.get("box").and_then(|b| serde_json::from_value(b.clone()).ok())) {
        return Some(crate::ink::restore(&group, ink, was));
    }
    Some(group)
}

/// Nested groups: recompute their boxes from their children (after the outer mapping). Places are
/// rounded only now: groups with small units of their own lose their shapes otherwise.
fn fix_group_boxes(el: &mut El) {
    boxes(el);
    el.walk_mut(&mut |e| {
        for v in [&mut e.x, &mut e.y, &mut e.w, &mut e.h] {
            *v = util::round2(*v);
        }
    });
}

fn boxes(el: &mut El) {
    for c in &mut el.children {
        boxes(c);
    }
    if el.kind == "group" {
        if let Some((x0, y0, x1, y1)) = bbox(&el.children) {
            el.x = x0;
            el.y = y0;
            el.w = x1 - x0;
            el.h = y1 - y0;
            el.rot = 0.0;
            el.flip_h = false;
            el.flip_v = false;
        }
    }
}

fn background(ctx: &mut Ctx, c_sld: Node) -> Option<Fill> {
    let bg = child(c_sld, "bg")?;
    if let Some(pr) = child(bg, "bgPr") {
        let f = ctx.fill_of(pr)?;
        return Some(ctx.fill(&f, None));
    }
    let r = child(bg, "bgRef")?;
    let idx: usize = attr(r, "idx").and_then(|v| v.parse().ok()).unwrap_or(0);
    let color = color_in(r).map(|c| ctx.resolve(&c, None));
    let style = if idx >= 1001 { ctx.theme.bg_styles.get(idx - 1001).cloned() } else if idx > 0 { ctx.theme.fill_styles.get(idx - 1).cloned() } else { None };
    Some(match style {
        Some(s) => ctx.fill(&s, color.as_ref()),
        None => color.map(|c| Fill::Solid { color: c.color, alpha: 1.0, scheme: c.scheme }).unwrap_or_default(),
    })
}

/// What is in a master or layout: its drawing and its placeholders with their text styles.
fn part_elements(ctx: &mut Ctx, part: Node) -> Vec<El> {
    let mut out = Vec::new();
    let Some(tree) = descendant(part, "spTree") else { return out };
    for n in elements(tree) {
        read_node(ctx, n, None, &mut out);
    }
    for e in &mut out {
        fix_group_boxes(e);
    }
    out.retain(|e| !e.invisible);
    settle_conns(&mut out);
    out
}

/// A notes page's text with its formatting, when it has any.
fn notes_body(ctx: &Ctx, body: Node) -> Option<TextBody> {
    let mut style = levels(None);
    for l in &mut style {
        l.run.size = Some(12.0);
    }
    let t = ctx.text_body(body, &[style], BodyP::default(), None, false, None);
    let dk = ctx.theme.theme.colors.slot(ctx.clr_map.get("tx1").map_or("dk1", String::as_str)).unwrap_or("#000000").to_string();
    let rich = t.paragraphs.iter().any(|p| p.bullet.is_some() || p.level > 0 || p.align != "left" || p.runs.iter().any(|r| r.bold || r.italic || r.underline || r.strike || r.highlight.is_some() || r.link.is_some() || (r.size - 12.0).abs() > 0.1 || r.color != dk));
    rich.then_some(t)
}

fn clr_map(node: Option<Node>) -> HashMap<String, String> {
    let mut m: HashMap<String, String> = [("bg1", "lt1"), ("tx1", "dk1"), ("bg2", "lt2"), ("tx2", "dk2")].iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
    if let Some(n) = node {
        for a in n.attributes() {
            m.insert(a.name().to_string(), a.value().to_string());
        }
    }
    m
}

fn read_core(zip: &mut ZipIn, meta: &mut Meta) {
    let Some(xml) = zip.text("docProps/core.xml") else { return };
    let Ok(doc) = util::parse_xml(&xml) else { return };
    for n in doc.root_element().children().filter(|n| n.is_element()) {
        let v = util::all_text(n).trim().to_string();
        match n.tag_name().name() {
            "title" => meta.title = v,
            "creator" => meta.author = v,
            "subject" => meta.subject = v,
            "keywords" => meta.keywords = v,
            "description" => meta.comments = v,
            "category" => meta.category = v,
            "contentStatus" => meta.status = v,
            "created" => meta.created = v,
            "modified" => meta.modified = v,
            _ => {}
        }
    }
}

/// Company, manager, the author's own properties; whether the presentation is marked as final.
fn read_props(zip: &mut ZipIn, meta: &mut Meta) -> bool {
    if let Some(xml) = zip.text("docProps/app.xml") {
        if let Ok(doc) = util::parse_xml(&xml) {
            let get = |k: &str| child(doc.root_element(), k).map(util::all_text).unwrap_or_default();
            meta.company = get("Company");
            meta.manager = get("Manager");
        }
    }
    let mut finished = false;
    if let Some(xml) = zip.text("docProps/custom.xml") {
        if let Ok(doc) = util::parse_xml(&xml) {
            for p in children(doc.root_element(), "property") {
                let Some(v) = elements(p).next() else { continue };
                let name = attr(p, "name").unwrap_or("").to_string();
                let value = util::all_text(v);
                if name == "_MarkAsFinal" {
                    finished = value.trim() == "true" || value.trim() == "1";
                    continue;
                }
                let kind = match v.tag_name().name() {
                    "bool" => "yes",
                    "filetime" | "date" => "date",
                    "i1" | "i2" | "i4" | "i8" | "int" | "r4" | "r8" | "decimal" | "ui4" => "number",
                    _ => "",
                };
                let value = if kind == "date" { value.chars().take(10).collect() } else { value };
                meta.custom.push(Property { name, kind: kind.into(), value });
            }
        }
    }
    finished
}

/// Reads the shapes of a spreadsheet's drawing parts (xdr: elements; names are matched without prefixes).
pub struct DrawingReader {
    zip: ZipIn,
    theme: ThemeInfo,
    rels: HashMap<String, Rel>,
}

impl DrawingReader {
    /// `theme_part`: the workbook's theme (xl/theme/theme1.xml), when it has one.
    pub fn new(bytes: &[u8], theme_part: Option<&str>) -> Result<DrawingReader> {
        let mut zip = ZipIn::open(bytes)?;
        let theme = match theme_part.and_then(|p| zip.text(p)) {
            Some(xml) => read_theme(&xml),
            None => ThemeInfo { theme: crate::themes::default_theme(), ..Default::default() },
        };
        Ok(DrawingReader { zip, theme, rels: HashMap::new() })
    }

    /// The drawing part the next elements are from.
    pub fn part(&mut self, path: &str) {
        self.rels = util::relationships(&mut self.zip, path);
    }

    /// The shapes of an anchor (several only inside alternate content). Ids are "sp" + the shape's id.
    pub fn read(&mut self, anchor: Node) -> Vec<El> {
        let mut default_style = levels(None);
        for l in &mut default_style {
            l.run.size = Some(11.0);
        }
        let mut ctx = Ctx { theme: &self.theme, clr_map: clr_map(None), zip: &mut self.zip, rels: self.rels.clone(), master: None, layout: None, default_style, charts: 0 };
        let mut out = Vec::new();
        for n in elements(anchor) {
            read_node(&mut ctx, n, None, &mut out);
        }
        for e in &mut out {
            fix_group_boxes(e);
        }
        out
    }

    /// After every anchor of the part: connector ends as sides of shapes.
    pub fn settle(els: &mut [El]) {
        settle_conns(els);
    }
}

pub fn read(bytes: &[u8]) -> Result<Pres> {
    let mut zip = ZipIn::open(bytes)?;
    let root_rels = util::relationships(&mut zip, "_rels/.rels");
    let main = util::rel_of_kind(&root_rels, "officeDocument").filter(|p| zip.has(p)).unwrap_or_else(|| "ppt/presentation.xml".into());
    let pres_text = zip.text(&main).ok_or("the presentation part is missing")?;
    let pres_doc = util::parse_xml(&pres_text)?;
    let pres_root = pres_doc.root_element();
    let pres_rels = util::relationships(&mut zip, &main);
    let mut pres = Pres::default();
    if let Some(sz) = child(pres_root, "sldSz") {
        pres.width = util::round2(attr_f(sz, "cx").unwrap_or(12_192_000.0) / 12700.0);
        pres.height = util::round2(attr_f(sz, "cy").unwrap_or(6_858_000.0) / 12700.0);
    }
    // Fonts kept in the file.
    for ef in child(pres_root, "embeddedFontLst").into_iter().flat_map(|l| children(l, "embeddedFont")) {
        let name = child(ef, "font").and_then(|n| attr(n, "typeface")).unwrap_or("").to_string();
        for (tag, bold, italic) in [("regular", false, false), ("bold", true, false), ("italic", false, true), ("boldItalic", true, true)] {
            let Some(rel) = child(ef, tag).and_then(|n| util::attr_ns(n, "relationships", "id")).and_then(|id| pres_rels.get(id)) else { continue };
            let Some(data) = zip.bytes(&rel.target) else { continue };
            if let Some(mut f) = crate::fonts::unwrap(&data) {
                (f.bold, f.italic) = (bold, italic);
                if !name.is_empty() {
                    f.name = name.clone();
                }
                pres.fonts.push(f);
            }
        }
    }
    if !pres.fonts.is_empty() {
        pres.embed_fonts = "used".into();
    }
    read_core(&mut zip, &mut pres.meta);
    pres.finished = read_props(&mut zip, &mut pres.meta);
    // Slides in order, with their sldId numbers (sections refer to those).
    let mut slide_list: Vec<(String, String)> = Vec::new();
    if let Some(list) = child(pres_root, "sldIdLst") {
        for s in children(list, "sldId") {
            let Some(rid) = util::attr_ns(s, "relationships", "id") else { continue };
            if let Some(r) = pres_rels.get(rid) {
                slide_list.push((attr(s, "id").unwrap_or("").to_string(), r.target.clone()));
            }
        }
    }
    // Sections (an extension list).
    let mut sections = Vec::new();
    // Section ids → the parts of their first and last slides (section zooms name them).
    let mut section_parts: HashMap<String, (String, String)> = HashMap::new();
    for sec in pres_root.descendants().filter(|n| n.tag_name().name() == "section") {
        let part = |id: Option<&str>| id.and_then(|id| slide_list.iter().find(|(sid, _)| sid == id)).map(|s| s.1.clone());
        let ids: Vec<&str> = sec.descendants().filter(|n| n.tag_name().name() == "sldId").filter_map(|n| attr(n, "id")).collect();
        if let (Some(id), Some(a), Some(b)) = (attr(sec, "id"), part(ids.first().copied()), part(ids.last().copied())) {
            section_parts.insert(id.to_string(), (a, b));
        }
        let first = descendant(sec, "sldId").and_then(|s| attr(s, "id"));
        let start = first.and_then(|id| slide_list.iter().position(|(sid, _)| sid == id));
        let name = attr(sec, "name").unwrap_or("").to_string();
        match start {
            Some(start) => sections.push(Section { name, start }),
            None if first.is_none() => {}
            None => {}
        }
    }
    sections.sort_by_key(|s| s.start);
    pres.sections = sections;
    let default_style = levels(child(pres_root, "defaultTextStyle"));

    // Load every layout / master / theme text first (the parsed trees borrow them).
    let mut texts: HashMap<String, String> = HashMap::new();
    let mut slide_layout: Vec<Option<String>> = Vec::new();
    let mut layout_master: HashMap<String, String> = HashMap::new();
    let mut master_theme: HashMap<String, String> = HashMap::new();
    for (_, path) in &slide_list {
        let rels = util::relationships(&mut zip, path);
        let layout = util::rel_of_kind(&rels, "slideLayout");
        if let Some(l) = &layout {
            if !texts.contains_key(l) {
                if let Some(t) = zip.text(l) {
                    texts.insert(l.clone(), t);
                }
                let lrels = util::relationships(&mut zip, l);
                if let Some(m) = util::rel_of_kind(&lrels, "slideMaster") {
                    layout_master.insert(l.clone(), m.clone());
                    if !texts.contains_key(&m) {
                        if let Some(t) = zip.text(&m) {
                            texts.insert(m.clone(), t);
                        }
                        let mrels = util::relationships(&mut zip, &m);
                        if let Some(th) = util::rel_of_kind(&mrels, "theme") {
                            master_theme.insert(m.clone(), th);
                        }
                    }
                }
            }
        }
        slide_layout.push(layout);
    }
    // Every master with its layouts, in order (those no slide has are still the presentation's).
    let mut master_list: Vec<(String, Vec<String>)> = Vec::new();
    for id in child(pres_root, "sldMasterIdLst").into_iter().flat_map(|l| children(l, "sldMasterId")) {
        let Some(m) = util::attr_ns(id, "relationships", "id").and_then(|id| pres_rels.get(id)).map(|r| r.target.clone()) else { continue };
        if !texts.contains_key(&m) {
            let Some(t) = zip.text(&m) else { continue };
            texts.insert(m.clone(), t);
        }
        let mrels = util::relationships(&mut zip, &m);
        if let Some(th) = util::rel_of_kind(&mrels, "theme") {
            master_theme.insert(m.clone(), th);
        }
        let ids: Vec<String> = util::parse_xml(&texts[&m])
            .ok()
            .and_then(|d| child(d.root_element(), "sldLayoutIdLst").map(|l| children(l, "sldLayoutId").filter_map(|i| mrels.get(util::attr_ns(i, "relationships", "id")?).map(|r| r.target.clone())).collect()))
            .unwrap_or_default();
        for l in &ids {
            if !texts.contains_key(l) {
                if let Some(t) = zip.text(l) {
                    texts.insert(l.clone(), t);
                }
            }
            layout_master.insert(l.clone(), m.clone());
        }
        master_list.push((m, ids));
    }
    // A package without slides (a template): the first master still gives the theme.
    if master_theme.is_empty() {
        if let Some(m) = util::rel_of_kind(&pres_rels, "slideMaster") {
            if let Some(t) = zip.text(&m) {
                texts.insert(m.clone(), t);
            }
            let mrels = util::relationships(&mut zip, &m);
            if let Some(th) = util::rel_of_kind(&mrels, "theme") {
                master_theme.insert(m, th);
            }
        }
    }
    let mut themes: HashMap<String, ThemeInfo> = HashMap::new();
    for th in master_theme.values() {
        if !themes.contains_key(th) {
            let info = zip.text(th).map(|t| read_theme(&t)).unwrap_or_default();
            themes.insert(th.clone(), info);
        }
    }
    let docs: HashMap<String, roxmltree::Document> = texts.iter().filter_map(|(k, v)| util::parse_xml(v).ok().map(|d| (k.clone(), d))).collect();
    let mut parts: HashMap<String, Part> = HashMap::new();
    for (k, d) in &docs {
        parts.insert(k.clone(), Part { root: d.root_element(), rels: util::relationships(&mut zip, k) });
    }

    // The presentation's theme: the first master's.
    let first_master = slide_layout.iter().flatten().next().and_then(|l| layout_master.get(l)).cloned().or_else(|| master_list.first().map(|m| m.0.clone())).or_else(|| master_theme.keys().next().cloned());
    // (Dark masters say so in their colour map.)
    for (m, th) in &master_theme {
        let map = clr_map(parts.get(m).and_then(|p| child(p.root, "clrMap")));
        if let (Some(info), Some("dk1")) = (themes.get_mut(th), map.get("bg1").map(String::as_str)) {
            info.theme.dark = true;
        }
    }
    let fallback_theme = ThemeInfo { theme: crate::themes::default_theme(), ..Default::default() };
    if let Some(m) = &first_master {
        let map = clr_map(parts.get(m).and_then(|p| child(p.root, "clrMap")));
        let dark = map.get("bg1").map(String::as_str) == Some("dk1");
        if let Some(info) = master_theme.get(m).and_then(|t| themes.get_mut(t)) {
            info.theme.dark = dark;
        }
        if let Some(info) = master_theme.get(m).and_then(|t| themes.get(t)) {
            pres.theme = info.theme.clone();
        }
        // The theme's background is the master's.
        if let Some(part) = parts.get(m) {
            let info = master_theme.get(m).and_then(|t| themes.get(t)).unwrap_or(&fallback_theme);
            let mut ctx = Ctx { theme: info, clr_map: map.clone(), zip: &mut zip, rels: part.rels.clone(), master: Some(part), layout: None, default_style: default_style.clone(), charts: 0 };
            if let Some(bg) = child(part.root, "cSld").and_then(|c| background(&mut ctx, c)) {
                pres.theme.background = bg;
            }
            // What is on the master (behind the slides that show it).
            let d = part_elements(&mut ctx, part.root);
            if !d.is_empty() {
                let name = child(part.root, "cSld").and_then(|c| attr(c, "name")).unwrap_or("").to_string();
                pres.master = Some(Master { elements: d, name, ..Default::default() });
            }
        }
    }

    // The layouts, the first master's first; then the further masters'.
    master_list.sort_by_key(|m| Some(&m.0) != first_master.as_ref());
    let mut layout_ids: HashMap<String, String> = HashMap::new();
    for (mi, (m, ids)) in master_list.iter().enumerate() {
        let Some(part) = parts.get(m) else { continue };
        let info = master_theme.get(m).and_then(|t| themes.get(t)).unwrap_or(&fallback_theme);
        let map = clr_map(child(part.root, "clrMap"));
        let mid = if mi == 0 { String::new() } else { format!("m{mi}") };
        if mi > 0 {
            let mut ctx = Ctx { theme: info, clr_map: map.clone(), zip: &mut zip, rels: part.rels.clone(), master: Some(part), layout: None, default_style: default_style.clone(), charts: 0 };
            let mut theme = info.theme.clone();
            if let Some(bg) = child(part.root, "cSld").and_then(|c| background(&mut ctx, c)) {
                theme.background = bg;
            }
            let name = child(part.root, "cSld").and_then(|c| attr(c, "name")).unwrap_or(&info.theme.name).to_string();
            pres.masters.push(Master { elements: part_elements(&mut ctx, part.root), id: mid.clone(), name, theme: Some(theme) });
        }
        for l in ids {
            let Some(lp) = parts.get(l) else { continue };
            let mut ctx = Ctx { theme: info, clr_map: map.clone(), zip: &mut zip, rels: lp.rels.clone(), master: Some(part), layout: None, default_style: default_style.clone(), charts: 0 };
            let base = super::layout_from_type(attr(lp.root, "type").unwrap_or("")).to_string();
            let typed = attr(lp.root, "type").is_some();
            let id = if typed && !pres.layouts.iter().any(|d| d.id == base) { base.clone() } else { format!("l{}", pres.layouts.len() + 1) };
            let c_sld = child(lp.root, "cSld");
            let def = LayoutDef {
                id: id.clone(),
                name: c_sld.and_then(|c| attr(c, "name")).unwrap_or("").to_string(),
                background: c_sld.and_then(|c| background(&mut ctx, c)),
                elements: part_elements(&mut ctx, lp.root),
                hide_master: matches!(attr(lp.root, "showMasterSp"), Some("0" | "false")),
                base: if typed { base } else { guess_base(lp.root).into() },
                master: mid.clone(),
            };
            layout_ids.insert(l.clone(), id);
            pres.layouts.push(def);
        }
    }
    // The built-in set needs no keeping.
    if pres.masters.is_empty() && deck::is_built_in(&pres.layouts, pres.width, pres.height, &pres.theme) {
        pres.layouts.clear();
        if let Some(m) = &mut pres.master {
            m.elements.retain(|e| e.placeholder.is_none());
            if m.elements.is_empty() {
                pres.master = None;
            }
        }
    }

    let authors = read_authors(&mut zip, &pres_rels);
    let mut slide_paths: Vec<String> = Vec::new();
    for (i, (_, path)) in slide_list.iter().enumerate() {
        let Some(text) = zip.text(path) else { continue };
        let Ok(doc) = util::parse_xml(&text) else { continue };
        let root = doc.root_element();
        let rels = util::relationships(&mut zip, path);
        let layout_path = slide_layout[i].clone();
        let layout = layout_path.as_ref().and_then(|l| parts.get(l));
        let master_path = layout_path.as_ref().and_then(|l| layout_master.get(l));
        let master = master_path.and_then(|m| parts.get(m));
        let info = master_path.and_then(|m| master_theme.get(m)).and_then(|t| themes.get(t)).unwrap_or(&fallback_theme);
        let mut map = clr_map(master.and_then(|m| child(m.root, "clrMap")));
        if let Some(ov) = child(root, "clrMapOvr").and_then(|o| child(o, "overrideClrMapping")) {
            map = clr_map(Some(ov));
        }
        let mut slide = Slide { hidden: matches!(attr(root, "show"), Some("0" | "false")), ..Default::default() };
        slide.layout = layout_path.as_ref().and_then(|l| layout_ids.get(l)).cloned().unwrap_or_else(|| super::layout_from_type(layout.and_then(|l| attr(l.root, "type")).unwrap_or("obj")).into());
        let c_sld = child(root, "cSld");
        slide.name = c_sld.and_then(|c| attr(c, "name")).unwrap_or("").to_string();

        let mut ctx = Ctx { theme: info, clr_map: map, zip: &mut zip, rels: rels.clone(), master, layout, default_style: default_style.clone(), charts: 0 };
        slide.background = c_sld.and_then(|c| background(&mut ctx, c));
        // (The master's and the layout's drawing is the presentation's: drawn behind.)
        slide.hide_master = matches!(attr(root, "showMasterSp"), Some("0" | "false"));
        if let Some(tree) = c_sld.and_then(|c| child(c, "spTree")) {
            let mut els = Vec::new();
            for n in elements(tree) {
                read_node(&mut ctx, n, None, &mut els);
            }
            slide.elements.append(&mut els);
        }
        for e in &mut slide.elements {
            fix_group_boxes(e);
        }
        // Notes.
        if let Some(np) = util::rel_of_kind(&rels, "notesSlide") {
            if let Some(nt) = ctx.zip.text(&np) {
                if let Ok(nd) = util::parse_xml(&nt) {
                    let body = nd.descendants().find(|n| n.tag_name().name() == "sp" && ph_of(*n).is_some_and(|p| p.kind == "body"));
                    if let Some(b) = body.and_then(|b| child(b, "txBody")) {
                        slide.notes = children(b, "p")
                            .map(|p| p.descendants().filter(|n| matches!(n.tag_name().name(), "t" | "br")).map(|n| if n.tag_name().name() == "br" { "\n".to_string() } else { util::all_text(n) }).collect::<String>())
                            .collect::<Vec<_>>()
                            .join("\n")
                            .trim_end()
                            .to_string();
                        if !slide.notes.is_empty() {
                            let nrels = util::relationships(ctx.zip, &np);
                            ctx.rels = nrels;
                            slide.notes_body = notes_body(&ctx, b);
                            if let Some(nb) = &mut slide.notes_body {
                                slide.notes = nb.plain();
                            }
                            ctx.rels = rels.clone();
                        }
                    }
                }
            }
        }
        // Transition (possibly inside a compatibility wrapper).
        if let Some(t) = elements(root).find(|n| n.tag_name().name() == "transition" || (n.tag_name().name() == "AlternateContent" && descendant(*n, "transition").is_some())) {
            slide.transition = trans::read(t, &mut |id| ctx.sound(id)).filter(|t| t.kind != "none" || t.sound.is_some() || t.advance_after.is_some() || !t.advance_on_click);
        }
        // Animations.
        let timing = child(root, "timing").or_else(|| elements(root).filter(|n| n.tag_name().name() == "AlternateContent").find_map(|n| descendant(n, "timing")));
        let mut clicked = false;
        if let Some(timing) = timing {
            let mut lines: HashMap<String, Vec<(u32, u32)>> = HashMap::new();
            for e in &slide.elements {
                e.walk(&mut |e| {
                    if let Some(t) = &e.text {
                        lines.insert(e.id.trim_start_matches("sp").to_string(), crate::builds::lines(t));
                    }
                });
            }
            let t = anim::read(timing, (pres.width, pres.height), &|id| lines.get(id).cloned().unwrap_or_default(), &mut |id| ctx.sound(id));
            for e in &mut slide.elements {
                e.walk_mut(&mut |e| {
                    let is = |id: &str| e.id.strip_prefix("sp") == Some(id);
                    for (_, a) in t.anims.iter().filter(|a| is(&a.0)) {
                        clicked |= !a.on_click.is_empty();
                        e.anim.push(a.clone());
                    }
                    if let Some(m) = &mut e.media {
                        if let Some((_, c)) = t.clips.iter().find(|c| is(&c.0)) {
                            m.volume = c.volume;
                            m.across = c.across;
                            m.hide = c.hide;
                            m.rewind = c.rewind;
                            m.full_screen = c.full_screen;
                            m.narration = c.narration;
                            m.looping |= c.looping;
                        }
                        m.autoplay |= t.auto.iter().any(|a| is(a));
                    }
                });
            }
        }
        slide.tags = child(root, "cSld").map(|c| tags_of(c, &rels, ctx.zip)).unwrap_or_default();
        settle_conns(&mut slide.elements);
        let mut glued = clicked;
        for e in &slide.elements {
            e.walk(&mut |e| glued |= e.conn.is_some());
        }
        let n = pres.slides.len() + 1;
        for e in &mut slide.elements {
            e.walk_mut(&mut |e| {
                if !glued {
                    e.id.clear();
                    return;
                }
                // Glued connectors name their shapes: ids that are the slide's own.
                e.id = format!("s{n}{}", e.id);
                for g in e.conn.iter_mut().flat_map(|c| [&mut c.start, &mut c.end]).flatten() {
                    g.id = format!("s{n}{}", g.id);
                }
                for a in e.anim.iter_mut().filter(|a| !a.on_click.is_empty()) {
                    a.on_click = format!("s{n}{}", a.on_click);
                }
            });
        }
        // Comments.
        let mut parts: Vec<&Rel> = rels.values().filter(|r| r.kind == "comments" && !r.external).collect();
        // The threaded comments when there are both (the older list repeats them).
        parts.sort_by_key(|r| !r.target.contains("modernComment"));
        if let Some(cp) = parts.first().map(|r| r.target.clone()) {
            if let Some(xml) = ctx.zip.text(&cp) {
                slide.comments = read_comments(&xml, &authors);
            }
        }
        slide_paths.push(path.clone());
        pres.slides.push(slide);
    }
    pres.assign_ids();
    // Links to slides: from their parts to their ids.
    let ids: HashMap<String, String> = slide_paths.iter().cloned().zip(pres.slides.iter().map(|s| s.id.clone())).collect();
    pres.tags = tags_of(pres_root, &pres_rels, &mut zip);
    // Shows of chosen slides.
    let mut show_names: Vec<(u32, String)> = Vec::new();
    for c in child(pres_root, "custShowLst").into_iter().flat_map(|l| children(l, "custShow")) {
        let name = attr(c, "name").unwrap_or("").to_string();
        show_names.push((attr(c, "id").and_then(|v| v.parse().ok()).unwrap_or(0), name.clone()));
        let slides = c.descendants().filter(|n| n.tag_name().name() == "sld").filter_map(|s| ids.get(&pres_rels.get(util::attr_ns(s, "relationships", "id")?)?.target).cloned()).collect();
        pres.custom_shows.push(CustomShow { name, slides });
    }
    // Zooms name slides by number and sections by id: their parts first.
    let by_number: HashMap<String, String> = slide_list.iter().cloned().collect();
    for e in pres.slides.iter_mut().flat_map(|s| &mut s.elements) {
        if e.kind != "zoom" {
            continue;
        }
        if let Some(n) = e.zoom.as_deref().and_then(|z| z.strip_prefix("#sld=")) {
            e.zoom = by_number.get(n).map(|p| format!("#part={p}"));
        } else if let Some(id) = e.zoom.as_deref().and_then(|z| z.strip_prefix("#sec=")) {
            let found = section_parts.get(id).cloned();
            e.zoom = found.as_ref().map(|f| format!("#part={}", f.0));
            e.zoom_end = found.map(|f| format!("#part={}", f.1));
        }
    }
    let fix = |v: &mut Option<String>| {
        if let Some(part) = v.as_deref().and_then(|l| l.strip_prefix("#part=")) {
            *v = ids.get(part).map(|id| format!("#slide={id}"));
        } else if let Some(n) = v.as_deref().and_then(|l| l.strip_prefix("#show=")).and_then(|n| n.parse::<u32>().ok()) {
            *v = show_names.iter().find(|s| s.0 == n).map(|s| format!("#show={}", s.1));
        }
    };
    let mut fix_el = |e: &mut El| {
        fix(&mut e.link);
        fix(&mut e.zoom);
        fix(&mut e.hover);
        for r in e.text.iter_mut().flat_map(|t| &mut t.paragraphs).flat_map(|p| &mut p.runs) {
            fix(&mut r.link);
        }
        for r in e.table.iter_mut().flat_map(|t| &mut t.rows).flatten().flat_map(|c| &mut c.text.paragraphs).flat_map(|p| &mut p.runs) {
            fix(&mut r.link);
        }
        if let Some(z) = e.zoom.take() {
            e.zoom = z.strip_prefix("#slide=").map(String::from);
        }
        if e.zoom_end.as_deref().is_some_and(|z| z.starts_with("#part=")) {
            fix(&mut e.zoom_end);
            e.zoom_end = e.zoom_end.take().and_then(|z| z.strip_prefix("#slide=").map(String::from));
        }
        if e.kind == "zoom" && e.zoom.is_none() {
            e.kind = "shape".into();
        }
    };
    for slide in &mut pres.slides {
        for e in &mut slide.elements {
            e.walk_mut(&mut fix_el);
        }
    }
    let more = pres.masters.iter_mut().map(|m| &mut m.elements).chain(pres.layouts.iter_mut().map(|l| &mut l.elements));
    for list in pres.master.iter_mut().map(|m| &mut m.elements).chain(more) {
        for e in list {
            e.walk_mut(&mut fix_el);
        }
    }
    // How the show runs, the pages for paper, and the editor's guides.
    let mut handouts_per = 0;
    if let Some(xml) = util::rel_of_kind(&pres_rels, "presProps").and_then(|p| zip.text(&p)) {
        if let Ok(doc) = util::parse_xml(&xml) {
            if let Some(per) = descendant(doc.root_element(), "prnPr").and_then(|p| attr(p, "prnWhat")).and_then(|w| w.strip_prefix("handouts")).and_then(|n| n.parse().ok()) {
                handouts_per = per;
            }
            if let Some(sp) = descendant(doc.root_element(), "showPr") {
                let on = |k: &str, d: bool| attr(sp, k).map_or(d, |v| v == "1" || v == "true");
                let color = |n: Option<Node>| n.and_then(color_in).map(|c| match &c.base {
                    Base::Rgb(v) => util::apply_mods(v, &c.mods).0,
                    Base::Scheme(s) => pres.theme.colors.slot(crate::themes::map_slot(pres.theme.dark, s)).map(String::from).unwrap_or_default(),
                    Base::Placeholder => String::new(),
                });
                let range = child(sp, "sldRg");
                let num = |k: &str| range.and_then(|r| attr(r, k)).and_then(|v| v.parse().ok()).unwrap_or(0);
                let show = ShowSettings {
                    looping: on("loop", false),
                    use_timings: on("useTimings", true),
                    kind: if child(sp, "kiosk").is_some() {
                        "kiosk".into()
                    } else if child(sp, "browse").is_some() {
                        "window".into()
                    } else {
                        String::new()
                    },
                    custom: child(sp, "custShow").and_then(|c| attr(c, "id")).and_then(|v| v.parse::<u32>().ok()).and_then(|id| show_names.iter().find(|s| s.0 == id)).map(|s| s.1.clone()).unwrap_or_default(),
                    from: num("st"),
                    to: num("end"),
                    no_narration: !on("showNarration", true),
                    no_animation: !on("showAnimation", true),
                    pen_color: color(child(sp, "penClr")).unwrap_or_default(),
                    laser_color: color(descendant(sp, "laserClr")).unwrap_or_default(),
                    media_controls: descendant(sp, "showMediaCtrls").and_then(|n| attr(n, "val")) != Some("0"),
                    presenter: false,
                };
                if show != ShowSettings::default() {
                    pres.show = Some(show);
                }
            }
        }
    }
    let landscape = child(pres_root, "notesSz").is_some_and(|s| attr_f(s, "cx") > attr_f(s, "cy"));
    pres.notes_master = read_page_master(&mut zip, &pres_rels, "notesMaster", landscape);
    pres.handout_master = read_page_master(&mut zip, &pres_rels, "handoutMaster", landscape);
    if let Some(m) = &mut pres.handout_master {
        m.per = handouts_per;
    }
    if let Some(xml) = util::rel_of_kind(&pres_rels, "viewProps").and_then(|p| zip.text(&p)) {
        if let Ok(doc) = util::parse_xml(&xml) {
            if let Some(sv) = descendant(doc.root_element(), "slideViewPr") {
                for g in sv.descendants().filter(|n| n.tag_name().name() == "guide") {
                    let dir = if attr(g, "orient") == Some("horz") { "h" } else { "v" };
                    pres.guides.push(Guide { dir: dir.into(), pos: util::round2(attr_f(g, "pos").unwrap_or(0.0) / 8.0) });
                }
            }
        }
    }
    Ok(pres)
}

/// What a layout without a type is like, by its placeholders.
fn guess_base(layout: Node) -> &'static str {
    let phs: Vec<String> = descendant(layout, "spTree").map(|t| t.descendants().filter_map(|n| ph_of(n)).map(|p| p.kind).filter(|k| !matches!(k.as_str(), "dt" | "ftr" | "sldNum")).collect()).unwrap_or_default();
    let title = phs.iter().any(|k| k == "title" || k == "ctrTitle");
    let pic = phs.iter().any(|k| k == "pic");
    let rest = phs.len() - usize::from(title);
    match (title, rest) {
        (_, _) if phs.iter().any(|k| k == "ctrTitle" || k == "subTitle") => "title",
        (true, 0) => "titleOnly",
        (false, 0) => "blank",
        _ if pic => "pictureCaption",
        (true, 2) => "twoContent",
        (true, 4) => "comparison",
        _ => "titleContent",
    }
}

/// The notes or handout master: header, footer, date, number, their drawing.
fn read_page_master(zip: &mut ZipIn, pres_rels: &HashMap<String, Rel>, kind: &str, landscape: bool) -> Option<PageMaster> {
    let path = util::rel_of_kind(pres_rels, kind)?;
    let xml = zip.text(&path)?;
    let doc = util::parse_xml(&xml).ok()?;
    let root = doc.root_element();
    let rels = util::relationships(zip, &path);
    let info = util::rel_of_kind(&rels, "theme").and_then(|t| zip.text(&t)).map(|t| read_theme(&t)).unwrap_or(ThemeInfo { theme: crate::themes::default_theme(), ..Default::default() });
    let mut ctx = Ctx { theme: &info, clr_map: clr_map(child(root, "clrMap")), zip, rels, master: None, layout: None, default_style: levels(None), charts: 0 };
    let all = part_elements(&mut ctx, root);
    // The places for the header, the slide and so on are the page's, not drawing.
    let places: Vec<&str> = root.descendants().filter(|n| n.tag_name().name() == "sp" && ph_of(*n).is_some()).filter_map(|n| descendant(n, "cNvPr").and_then(|c| attr(c, "name"))).collect();
    let hf = child(root, "hf");
    let on = |k: &str| !matches!(hf.and_then(|h| attr(h, k)), Some("0" | "false"));
    let sps: Vec<(String, String, bool)> = root.descendants().filter(|n| n.tag_name().name() == "sp").filter_map(|n| Some((ph_of(n)?.kind, n.descendants().filter(|t| t.tag_name().name() == "t").map(util::all_text).collect(), descendant(n, "fld").is_some()))).collect();
    let text = |k: &str| sps.iter().find(|s| s.0 == k).map(|s| s.1.trim().to_string()).unwrap_or_default();
    let has = |k: &str| sps.iter().any(|s| s.0 == k);
    let auto_date = sps.iter().find(|s| s.0 == "dt").is_none_or(|s| s.2);
    let m = PageMaster {
        header: if on("hdr") { text("hdr") } else { String::new() },
        footer: if on("ftr") { text("ftr") } else { String::new() },
        date: has("dt") && on("dt"),
        date_text: if auto_date { String::new() } else { text("dt") },
        number: has("sldNum") && on("sldNum"),
        landscape,
        per: 0,
        background: child(root, "cSld").and_then(|c| child(c, "bg")).and_then(|b| child(b, "bgPr")).and_then(|p| ctx.fill_of(p)).map(|f| ctx.fill(&f, None)),
        elements: all.into_iter().filter(|e| !places.contains(&e.name.as_str())).collect(),
    };
    // Nothing that differs from a plain page: not kept (the writer makes one when there are notes).
    let plain = m.header.is_empty() && m.footer.is_empty() && m.background.is_none() && m.elements.is_empty() && !landscape;
    (!(plain && (kind == "notesMaster" || !has("dt") && !has("sldNum")))).then_some(m)
}

/// The people who wrote comments: id → (name, initials).
fn read_authors(zip: &mut ZipIn, pres_rels: &HashMap<String, Rel>) -> HashMap<String, (String, String)> {
    let mut out = HashMap::new();
    for r in pres_rels.values().filter(|r| matches!(r.kind.as_str(), "commentAuthors" | "authors")) {
        let Some(xml) = zip.text(&r.target) else { continue };
        let Ok(doc) = util::parse_xml(&xml) else { continue };
        for a in doc.descendants().filter(|n| matches!(n.tag_name().name(), "cmAuthor" | "author")) {
            if let Some(id) = attr(a, "id") {
                out.insert(id.to_string(), (attr(a, "name").unwrap_or("").to_string(), attr(a, "initials").unwrap_or("").to_string()));
            }
        }
    }
    out
}

fn read_comments(xml: &str, authors: &HashMap<String, (String, String)>) -> Vec<Comment> {
    let Ok(doc) = util::parse_xml(xml) else { return Vec::new() };
    let mut out: Vec<Comment> = Vec::new();
    let mut keys: Vec<(String, String)> = Vec::new();
    let words = |n: Node| match child(n, "text") {
        Some(t) => util::all_text(t),
        None => child(n, "txBody").map(|b| children(b, "p").map(|p| p.descendants().filter(|n| n.tag_name().name() == "t").map(util::all_text).collect::<String>()).collect::<Vec<_>>().join("\n")).unwrap_or_default(),
    };
    for (i, cm) in doc.root_element().children().filter(|n| n.tag_name().name() == "cm").enumerate() {
        let who = |n: Node| attr(n, "authorId").and_then(|a| authors.get(a)).cloned().unwrap_or_default();
        let (author, initials) = who(cm);
        let pos = descendant(cm, "pos");
        // Threaded comments place themselves in EMU, the older ones in eighths of a point.
        let unit = if doc.root_element().tag_name().namespace().is_some_and(|n| n.contains("/2018/")) { 12700.0 } else { 8.0 };
        let at = |k: &str| pos.and_then(|p| attr_f(p, k)).map_or(0.0, |v| util::round2(v / unit));
        let date = |n: Node| attr(n, "dt").or_else(|| attr(n, "created")).unwrap_or("").to_string();
        let key = (attr(cm, "authorId").unwrap_or("").to_string(), attr(cm, "idx").unwrap_or("").to_string());
        let mut c = Comment { id: format!("c{}", i + 1), author, initials, text: words(cm), date: date(cm), x: at("x"), y: at("y"), resolved: attr(cm, "status") == Some("resolved") || descendant(cm, "resolved").is_some(), ..Default::default() };
        for r in child(cm, "replyLst").into_iter().flat_map(|l| children(l, "reply")) {
            let (author, initials) = who(r);
            c.replies.push(Comment { id: format!("{}r{}", c.id, c.replies.len() + 1), author, initials, text: words(r), date: date(r), ..Default::default() });
        }
        // An answer names the comment it belongs to.
        let parent = descendant(cm, "parentCm").map(|p| (attr(p, "authorId").unwrap_or("").to_string(), attr(p, "idx").unwrap_or("").to_string()));
        match parent.and_then(|p| keys.iter().position(|k| *k == p)) {
            Some(k) => {
                c.x = 0.0;
                c.y = 0.0;
                c.id = format!("{}r{}", out[k].id, out[k].replies.len() + 1);
                out[k].replies.push(c);
            }
            None => {
                out.push(c);
                keys.push(key);
            }
        }
    }
    out
}
