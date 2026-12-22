//! Preset geometries: the shape definitions of ECMA-376 Part 1 (Annex D, presetShapeDefinitions),
//! kept in a compact line format (presets.txt) and evaluated here into SVG paths.
//!
//! presets.txt: `@name` starts a shape; `a name fmla` adjust default; `g name fmla` guide;
//! `r l t r b` text rectangle; `p w h fill stroke` a path (`-` = none); then path commands
//! `m x y`, `l x y`, `c x1 y1 x2 y2 x3 y3`, `q x1 y1 x2 y2`, `A wR hR stAng swAng`, `z`.
//! Every SVG path produced uses only M, L, C and Z (arcs become cubic curves), so the same
//! string also serves ODF's draw:enhanced-path.

use std::collections::{BTreeMap, HashMap};
use std::f64::consts::PI;
use std::sync::OnceLock;

const SOURCE: &str = include_str!("presets.txt");

#[derive(Debug, Clone)]
struct Formula {
    op: String,
    args: Vec<String>,
}

#[derive(Debug, Clone)]
enum Cmd {
    Move(String, String),
    Line(Vec<(String, String)>),
    Cubic(Vec<(String, String)>),
    Quad(Vec<(String, String)>),
    Arc(String, String, String, String),
    Close,
}

#[derive(Debug, Clone)]
struct PathDef {
    w: Option<f64>,
    h: Option<f64>,
    fill: String,
    stroke: bool,
    cmds: Vec<Cmd>,
}

#[derive(Debug, Clone, Default)]
pub struct Def {
    av: Vec<(String, Formula)>,
    gd: Vec<(String, Formula)>,
    rect: Option<[String; 4]>,
    paths: Vec<PathDef>,
}

struct Table {
    order: Vec<String>,
    defs: HashMap<String, Def>,
}

fn table() -> &'static Table {
    static TABLE: OnceLock<Table> = OnceLock::new();
    TABLE.get_or_init(|| {
        let mut order = Vec::new();
        let mut defs: HashMap<String, Def> = HashMap::new();
        let mut current: Option<(String, Def)> = None;
        for line in SOURCE.lines() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            if let Some(name) = line.strip_prefix('@') {
                if let Some((n, d)) = current.take() {
                    defs.insert(n, d);
                }
                order.push(name.to_string());
                current = Some((name.to_string(), Def::default()));
                continue;
            }
            let Some((_, def)) = current.as_mut() else { continue };
            let mut parts = line.split_whitespace();
            let tag = parts.next().unwrap_or("");
            let rest: Vec<String> = parts.map(String::from).collect();
            let pairs = |v: &[String]| v.chunks(2).filter(|c| c.len() == 2).map(|c| (c[0].clone(), c[1].clone())).collect::<Vec<_>>();
            match tag {
                "a" | "g" if rest.len() >= 2 => {
                    let f = Formula { op: rest[1].clone(), args: rest[2..].to_vec() };
                    if tag == "a" {
                        def.av.push((rest[0].clone(), f));
                    } else {
                        def.gd.push((rest[0].clone(), f));
                    }
                }
                "r" if rest.len() == 4 => def.rect = Some([rest[0].clone(), rest[1].clone(), rest[2].clone(), rest[3].clone()]),
                "p" if rest.len() == 4 => def.paths.push(PathDef {
                    w: rest[0].parse().ok(),
                    h: rest[1].parse().ok(),
                    fill: rest[2].clone(),
                    stroke: rest[3] != "false" && rest[3] != "0",
                    cmds: Vec::new(),
                }),
                _ => {
                    let Some(path) = def.paths.last_mut() else { continue };
                    let cmd = match tag {
                        "m" if rest.len() >= 2 => Cmd::Move(rest[0].clone(), rest[1].clone()),
                        "l" => Cmd::Line(pairs(&rest)),
                        "c" => Cmd::Cubic(pairs(&rest)),
                        "q" => Cmd::Quad(pairs(&rest)),
                        "A" if rest.len() == 4 => Cmd::Arc(rest[0].clone(), rest[1].clone(), rest[2].clone(), rest[3].clone()),
                        "z" => Cmd::Close,
                        _ => continue,
                    };
                    path.cmds.push(cmd);
                }
            }
        }
        if let Some((n, d)) = current.take() {
            defs.insert(n, d);
        }
        Table { order, defs }
    })
}

/// Every preset name, in the table's order.
pub fn names() -> Vec<&'static str> {
    table().order.iter().map(|s| s.as_str()).collect()
}

pub fn exists(name: &str) -> bool {
    table().defs.contains_key(name)
}

/// The adjust values a preset takes with their defaults.
pub fn adjust_defaults(name: &str) -> Vec<(String, f64)> {
    let Some(def) = table().defs.get(name) else { return Vec::new() };
    def.av.iter().map(|(n, f)| (n.clone(), f.args.first().and_then(|a| a.parse().ok()).unwrap_or(0.0))).collect()
}

/// The palette group a preset belongs to.
///
/// Some shapes go to the group they look like, so that every group fills its rows of six in the pickers;
/// `hidden` (a chart helper) is drawn in files but not offered.
pub fn group(name: &str) -> &'static str {
    match name {
        "chartPlus" => return "hidden",
        "arc" => return "lines",
        "leftBrace" | "rightBrace" | "leftBracket" | "rightBracket" | "bracePair" | "bracketPair" => return "math",
        "frame" | "plaque" | "foldedCorner" | "halfFrame" | "corner" | "bevel" | "diagStripe" | "squareTabs" | "plaqueTabs" => return "rects",
        "sun" | "moon" | "lightningBolt" => return "stars",
        "cloud" => return "callouts",
        "can" => return "flowchart",
        _ => {}
    }
    if name.starts_with("actionButton") {
        "action"
    } else if name.starts_with("flowChart") {
        "flowchart"
    } else if name.starts_with("math") {
        "math"
    } else if name.contains("Callout") || name.starts_with("callout") || name.starts_with("borderCallout") || name.starts_with("accentCallout") {
        "callouts"
    } else if name.ends_with("Connector2") || name.ends_with("Connector3") || name.ends_with("Connector4") || name.ends_with("Connector5") || matches!(name, "line" | "lineInv" | "straightConnector1") {
        "lines"
    } else if name.contains("Arrow") || matches!(name, "chevron" | "homePlate") {
        "arrows"
    } else if name.starts_with("star") || name.starts_with("irregularSeal") || name.contains("Ribbon") || name.starts_with("ribbon") || name.contains("Wave") || name == "wave" || name.ends_with("Scroll") {
        "stars"
    } else if matches!(name, "rect" | "roundRect" | "round1Rect" | "round2SameRect" | "round2DiagRect" | "snip1Rect" | "snip2SameRect" | "snip2DiagRect" | "snipRoundRect") {
        "rects"
    } else {
        "basic"
    }
}

/// One drawn piece of a shape: an SVG path and how it is painted.
#[derive(Debug, Clone, serde::Serialize)]
pub struct SubPath {
    pub d: String,
    /// norm | none | lighten | lightenLess | darken | darkenLess
    pub fill: String,
    pub stroke: bool,
}

#[derive(Debug, Clone)]
pub struct Geometry {
    pub paths: Vec<SubPath>,
    /// [x, y, w, h]
    pub text_rect: [f64; 4],
}

impl Geometry {
    /// One path for the outline: the stroked pieces (or every piece when none is stroked).
    pub fn outline(&self) -> String {
        let stroked: Vec<&str> = self.paths.iter().filter(|p| p.stroke).map(|p| p.d.as_str()).collect();
        if stroked.is_empty() {
            self.paths.iter().map(|p| p.d.as_str()).collect::<Vec<_>>().join(" ")
        } else {
            stroked.join(" ")
        }
    }
    /// One path for the fill: the filled pieces.
    pub fn fill_path(&self) -> String {
        self.paths.iter().filter(|p| p.fill != "none").map(|p| p.d.as_str()).collect::<Vec<_>>().join(" ")
    }
}

fn builtin(name: &str, w: f64, h: f64) -> Option<f64> {
    let ss = w.min(h);
    let ls = w.max(h);
    Some(match name {
        "w" | "r" => w,
        "h" | "b" => h,
        "l" | "t" => 0.0,
        "hc" => w / 2.0,
        "vc" => h / 2.0,
        "ss" => ss,
        "ls" => ls,
        "cd2" => 10_800_000.0,
        "cd4" => 5_400_000.0,
        "cd8" => 2_700_000.0,
        "3cd4" => 16_200_000.0,
        "3cd8" => 8_100_000.0,
        "5cd8" => 13_500_000.0,
        "7cd8" => 18_900_000.0,
        _ => {
            for (prefix, base) in [("wd", w), ("hd", h), ("ssd", ss)] {
                if let Some(n) = name.strip_prefix(prefix).and_then(|n| n.parse::<f64>().ok()) {
                    return Some(base / n);
                }
            }
            return None;
        }
    })
}

struct Ctx {
    w: f64,
    h: f64,
    vars: HashMap<String, f64>,
}

impl Ctx {
    fn get(&self, token: &str) -> f64 {
        if let Some(v) = self.vars.get(token) {
            return *v;
        }
        if let Ok(v) = token.parse::<f64>() {
            return v;
        }
        builtin(token, self.w, self.h).unwrap_or(0.0)
    }

    fn eval(&self, f: &Formula) -> f64 {
        let a = |i: usize| f.args.get(i).map(|t| self.get(t)).unwrap_or(0.0);
        let deg = |v: f64| v / 60000.0 * PI / 180.0;
        match f.op.as_str() {
            "val" => a(0),
            "*/" => {
                let z = a(2);
                if z == 0.0 {
                    0.0
                } else {
                    a(0) * a(1) / z
                }
            }
            "+-" => a(0) + a(1) - a(2),
            "+/" => {
                let z = a(2);
                if z == 0.0 {
                    0.0
                } else {
                    (a(0) + a(1)) / z
                }
            }
            "?:" => {
                if a(0) > 0.0 {
                    a(1)
                } else {
                    a(2)
                }
            }
            "abs" => a(0).abs(),
            "at2" => a(1).atan2(a(0)) * 180.0 / PI * 60000.0,
            "cat2" => a(0) * a(2).atan2(a(1)).cos(),
            "sat2" => a(0) * a(2).atan2(a(1)).sin(),
            "cos" => a(0) * deg(a(1)).cos(),
            "sin" => a(0) * deg(a(1)).sin(),
            "tan" => a(0) * deg(a(1)).tan(),
            "max" => a(0).max(a(1)),
            "min" => a(0).min(a(1)),
            "mod" => (a(0) * a(0) + a(1) * a(1) + a(2) * a(2)).sqrt(),
            "pin" => {
                let (lo, v, hi) = (a(0), a(1), a(2));
                if v < lo {
                    lo
                } else if v > hi {
                    hi
                } else {
                    v
                }
            }
            "sqrt" => a(0).max(0.0).sqrt(),
            _ => 0.0,
        }
    }
}

fn num(v: f64) -> String {
    let r = (v * 100.0).round() / 100.0;
    let r = if r == 0.0 { 0.0 } else { r };
    let s = format!("{r:.2}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    s.to_string()
}

struct PathBuilder {
    out: Vec<String>,
    cur: (f64, f64),
    start: (f64, f64),
}

impl PathBuilder {
    fn move_to(&mut self, p: (f64, f64)) {
        self.out.push(format!("M{} {}", num(p.0), num(p.1)));
        self.cur = p;
        self.start = p;
    }
    fn line_to(&mut self, p: (f64, f64)) {
        if self.out.is_empty() {
            self.move_to(p);
            return;
        }
        self.out.push(format!("L{} {}", num(p.0), num(p.1)));
        self.cur = p;
    }
    fn cubic(&mut self, c1: (f64, f64), c2: (f64, f64), p: (f64, f64)) {
        if self.out.is_empty() {
            self.move_to(self.cur);
        }
        self.out.push(format!("C{} {} {} {} {} {}", num(c1.0), num(c1.1), num(c2.0), num(c2.1), num(p.0), num(p.1)));
        self.cur = p;
    }
    fn close(&mut self) {
        if !self.out.is_empty() {
            self.out.push("Z".into());
        }
        self.cur = self.start;
    }
    /// An elliptical arc from the current point (angles in degrees, visual, clockwise).
    fn arc(&mut self, wr: f64, hr: f64, st: f64, sw: f64) {
        if wr.abs() < 1e-9 || hr.abs() < 1e-9 {
            return;
        }
        let param = |a: f64| {
            let r = a.to_radians();
            (wr * r.sin()).atan2(hr * r.cos())
        };
        let t0 = param(st);
        let mut dt = param(st + sw) - t0;
        if sw.abs() >= 359.999 {
            dt = 2.0 * PI * sw.signum();
        } else {
            while sw > 0.0 && dt < 0.0 {
                dt += 2.0 * PI;
            }
            while sw < 0.0 && dt > 0.0 {
                dt -= 2.0 * PI;
            }
            if sw.abs() < 1e-9 {
                dt = 0.0;
            }
        }
        let cx = self.cur.0 - wr * t0.cos();
        let cy = self.cur.1 - hr * t0.sin();
        if dt.abs() < 1e-9 {
            return;
        }
        let n = (dt.abs() / (PI / 2.0)).ceil().max(1.0) as usize;
        let seg = dt / n as f64;
        let k = 4.0 / 3.0 * (seg / 4.0).tan();
        let mut t = t0;
        for _ in 0..n {
            let t1 = t + seg;
            let (c0, s0, c1, s1) = (t.cos(), t.sin(), t1.cos(), t1.sin());
            let p0 = (cx + wr * c0, cy + hr * s0);
            let p1 = (cx + wr * c1, cy + hr * s1);
            let q0 = (p0.0 - k * wr * s0, p0.1 + k * hr * c0);
            let q1 = (p1.0 + k * wr * s1, p1.1 - k * hr * c1);
            if self.out.is_empty() {
                self.move_to(p0);
            }
            self.cubic(q0, q1, p1);
            t = t1;
        }
    }
}

/// Evaluates a preset at a size with adjust values (missing ones take the defaults).
pub fn preset(name: &str, w: f64, h: f64, adj: &BTreeMap<String, f64>) -> Option<Geometry> {
    let def = table().defs.get(name)?;
    Some(eval(def, w, h, adj))
}

/// A DrawingML custom geometry (a:custGeom) as a definition.
pub fn custom_from_xml(node: roxmltree::Node) -> Def {
    fn el<'a, 'i>(n: &roxmltree::Node<'a, 'i>, name: &str) -> Option<roxmltree::Node<'a, 'i>> {
        n.children().find(|c| c.is_element() && c.tag_name().name() == name)
    }
    let formula = |g: roxmltree::Node| {
        let f = g.attribute("fmla").unwrap_or("val 0");
        let mut parts = f.split_whitespace();
        let op = parts.next().unwrap_or("val").to_string();
        (g.attribute("name").unwrap_or("").to_string(), Formula { op, args: parts.map(String::from).collect() })
    };
    let mut def = Def::default();
    if let Some(av) = el(&node, "avLst") {
        def.av = av.children().filter(|c| c.is_element()).map(formula).collect();
    }
    if let Some(gd) = el(&node, "gdLst") {
        def.gd = gd.children().filter(|c| c.is_element()).map(formula).collect();
    }
    if let Some(r) = el(&node, "rect") {
        let a = |k: &str| r.attribute(k).unwrap_or("0").to_string();
        def.rect = Some([a("l"), a("t"), a("r"), a("b")]);
    }
    let pt = |n: roxmltree::Node| -> Vec<(String, String)> {
        n.children().filter(|c| c.is_element()).map(|c| (c.attribute("x").unwrap_or("0").to_string(), c.attribute("y").unwrap_or("0").to_string())).collect()
    };
    if let Some(pl) = el(&node, "pathLst") {
        for p in pl.children().filter(|c| c.is_element()) {
            let mut path = PathDef {
                w: p.attribute("w").and_then(|v| v.parse().ok()),
                h: p.attribute("h").and_then(|v| v.parse().ok()),
                fill: p.attribute("fill").unwrap_or("norm").to_string(),
                stroke: !matches!(p.attribute("stroke"), Some("0" | "false")),
                cmds: Vec::new(),
            };
            for c in p.children().filter(|c| c.is_element()) {
                let cmd = match c.tag_name().name() {
                    "moveTo" => pt(c).into_iter().next().map(|(x, y)| Cmd::Move(x, y)),
                    "lnTo" => Some(Cmd::Line(pt(c))),
                    "cubicBezTo" => Some(Cmd::Cubic(pt(c))),
                    "quadBezTo" => Some(Cmd::Quad(pt(c))),
                    "arcTo" => {
                        let a = |k: &str| c.attribute(k).unwrap_or("0").to_string();
                        Some(Cmd::Arc(a("wR"), a("hR"), a("stAng"), a("swAng")))
                    }
                    "close" => Some(Cmd::Close),
                    _ => None,
                };
                if let Some(cmd) = cmd {
                    path.cmds.push(cmd);
                }
            }
            def.paths.push(path);
        }
    }
    def
}

/// Evaluates a definition at a size.
pub fn eval(def: &Def, w: f64, h: f64, adj: &BTreeMap<String, f64>) -> Geometry {
    let mut ctx = Ctx { w, h, vars: HashMap::new() };
    for (n, f) in &def.av {
        let v = match adj.get(n) {
            Some(v) => *v,
            // A lone "adj" given for a shape with adj1 (and the other way round).
            None if n == "adj1" && adj.contains_key("adj") => adj["adj"],
            None if n == "adj" && adj.contains_key("adj1") => adj["adj1"],
            None => ctx.eval(f),
        };
        ctx.vars.insert(n.clone(), v);
    }
    for (n, f) in &def.gd {
        let v = ctx.eval(f);
        ctx.vars.insert(n.clone(), v);
    }
    let mut paths = Vec::new();
    for p in &def.paths {
        let sx = p.w.filter(|v| *v > 0.0).map_or(1.0, |pw| w / pw);
        let sy = p.h.filter(|v| *v > 0.0).map_or(1.0, |ph| h / ph);
        let pt = |x: &str, y: &str| (ctx.get(x) * sx, ctx.get(y) * sy);
        let mut b = PathBuilder { out: Vec::new(), cur: (0.0, 0.0), start: (0.0, 0.0) };
        for cmd in &p.cmds {
            match cmd {
                Cmd::Move(x, y) => b.move_to(pt(x, y)),
                Cmd::Line(pts) => {
                    for (x, y) in pts {
                        b.line_to(pt(x, y));
                    }
                }
                Cmd::Cubic(pts) if pts.len() == 3 => b.cubic(pt(&pts[0].0, &pts[0].1), pt(&pts[1].0, &pts[1].1), pt(&pts[2].0, &pts[2].1)),
                Cmd::Quad(pts) if pts.len() == 2 => {
                    let p0 = b.cur;
                    let q = pt(&pts[0].0, &pts[0].1);
                    let p2 = pt(&pts[1].0, &pts[1].1);
                    let c1 = (p0.0 + 2.0 / 3.0 * (q.0 - p0.0), p0.1 + 2.0 / 3.0 * (q.1 - p0.1));
                    let c2 = (p2.0 + 2.0 / 3.0 * (q.0 - p2.0), p2.1 + 2.0 / 3.0 * (q.1 - p2.1));
                    b.cubic(c1, c2, p2);
                }
                Cmd::Arc(wr, hr, st, sw) => b.arc(ctx.get(wr) * sx, ctx.get(hr) * sy, ctx.get(st) / 60000.0, ctx.get(sw) / 60000.0),
                Cmd::Close => b.close(),
                _ => {}
            }
        }
        if !b.out.is_empty() {
            paths.push(SubPath { d: b.out.join(" "), fill: p.fill.clone(), stroke: p.stroke });
        }
    }
    let text_rect = match &def.rect {
        Some([l, t, r, bt]) => {
            let (l, t, r, bt) = (ctx.get(l), ctx.get(t), ctx.get(r), ctx.get(bt));
            [round2(l), round2(t), round2(r - l), round2(bt - t)]
        }
        None => [0.0, 0.0, round2(w), round2(h)],
    };
    Geometry { paths, text_rect }
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// A preset or, for an unknown name, the rectangle.
pub fn preset_or_rect(name: &str, w: f64, h: f64, adj: &BTreeMap<String, f64>) -> Geometry {
    preset(name, w, h, adj).or_else(|| preset("rect", w, h, adj)).unwrap_or(Geometry { paths: Vec::new(), text_rect: [0.0, 0.0, w, h] })
}

/// Parses a path made of M/L/C/Q/Z (absolute) into commands with points.
pub fn parse_svg_path(d: &str) -> Vec<(char, Vec<f64>)> {
    let mut out: Vec<(char, Vec<f64>)> = Vec::new();
    let mut token = String::new();
    let flush = |token: &mut String, out: &mut Vec<(char, Vec<f64>)>| {
        if !token.is_empty() {
            if let (Ok(v), Some(last)) = (token.parse::<f64>(), out.last_mut()) {
                last.1.push(v);
            }
            token.clear();
        }
    };
    for c in d.chars() {
        if c.is_ascii_alphabetic() && c != 'e' && c != 'E' {
            flush(&mut token, &mut out);
            out.push((c, Vec::new()));
        } else if c == ' ' || c == ',' || c == '\n' || c == '\t' {
            flush(&mut token, &mut out);
        } else if c == '-' && !token.is_empty() && !token.ends_with('e') && !token.ends_with('E') {
            flush(&mut token, &mut out);
            token.push(c);
        } else {
            token.push(c);
        }
    }
    flush(&mut token, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_presets_evaluate() {
        let names = names();
        assert!(names.len() >= 180, "{}", names.len());
        for n in names {
            let g = preset(n, 100.0, 60.0, &BTreeMap::new()).unwrap();
            assert!(!g.paths.is_empty(), "{n}");
            for p in &g.paths {
                assert!(p.d.starts_with('M'), "{n}: {}", p.d);
                assert!(!p.d.contains("NaN") && !p.d.contains("inf"), "{n}: {}", p.d);
            }
            assert!(g.text_rect[2] >= 0.0 || n.contains("Callout") || n.starts_with("callout"), "{n}");
        }
    }

    #[test]
    fn rect_and_ellipse() {
        let g = preset("rect", 100.0, 50.0, &BTreeMap::new()).unwrap();
        assert_eq!(g.paths[0].d, "M0 0 L100 0 L100 50 L0 50 Z");
        assert_eq!(g.text_rect, [0.0, 0.0, 100.0, 50.0]);
        let e = preset("ellipse", 100.0, 100.0, &BTreeMap::new()).unwrap();
        // Four quarter curves, through the four sides.
        assert_eq!(e.paths[0].d.matches('C').count(), 4);
        assert!(e.paths[0].d.starts_with("M0 50"));
        assert!(e.paths[0].d.contains("50 0") && e.paths[0].d.contains("100 50") && e.paths[0].d.contains("50 100"));
    }

    #[test]
    fn adjust_values_change_the_shape() {
        let mut adj = BTreeMap::new();
        let a = preset("roundRect", 100.0, 100.0, &adj).unwrap().paths[0].d.clone();
        adj.insert("adj".to_string(), 50000.0);
        let b = preset("roundRect", 100.0, 100.0, &adj).unwrap().paths[0].d.clone();
        assert_ne!(a, b);
        assert!(a.starts_with("M0 16.67"));
        assert!(b.starts_with("M0 50"));
        assert_eq!(adjust_defaults("roundRect"), vec![("adj".to_string(), 16667.0)]);
    }

    #[test]
    fn svg_path_parser() {
        let p = parse_svg_path("M0 0 L10.5 -2 C1 2 3 4 5 6 Z");
        assert_eq!(p.len(), 4);
        assert_eq!(p[1], ('L', vec![10.5, -2.0]));
        assert_eq!(p[3].0, 'Z');
    }
}
