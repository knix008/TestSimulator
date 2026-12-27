//! DXF files: reads text files of every release and binary ones, writes release 2000.
use crate::geom::*;
use crate::model::*;
use std::collections::{BTreeMap, HashMap};
use std::f64::consts::TAU;
use std::fmt::Write;
use std::rc::Rc;

// ───────────── colours

/// The 255 numbered colours: 1–9 fixed, 10–249 a wheel of 24 hues in 5 depths and 2 strengths, then greys.
pub fn index_color(i: i64) -> String {
    let c = match i {
        1 => [255, 0, 0], 2 => [255, 255, 0], 3 => [0, 255, 0], 4 => [0, 255, 255], 5 => [0, 0, 255], 6 => [255, 0, 255], 7 => [0, 0, 0], 8 => [128, 128, 128], 9 => [192, 192, 192],
        10..=249 => {
            let (hue, shade) = (f64::from(((i - 10) / 10) as i32) * 15.0, (i % 10) as usize);
            let v = [1.0, 0.65, 0.5, 0.3, 0.15][shade / 2];
            let pale = if shade % 2 == 1 { 0.5 } else { 0.0 };
            let part = |shift: f64| { let h = (hue + shift).rem_euclid(360.0); let k = if h < 60.0 { h / 60.0 } else if h < 180.0 { 1.0 } else if h < 240.0 { (240.0 - h) / 60.0 } else { 0.0 }; ((pale + (1.0 - pale) * k) * v * 255.0).round() as u8 };
            [part(120.0), part(0.0), part(240.0)]
        }
        250..=255 => { let g = [51, 91, 132, 173, 214, 255][(i - 250) as usize]; [g, g, g] }
        _ => [0, 0, 0],
    };
    format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2])
}
fn rgb(c: &str) -> i64 {
    i64::from_str_radix(c.trim_start_matches('#'), 16).unwrap_or(0) & 0xff_ffff
}
pub fn nearest_index(c: &str) -> i64 {
    let v = rgb(c);
    if v == 0xff_ffff { return 7 }
    let far = |i: &i64| { let w = rgb(&index_color(*i)); [16, 8, 0].iter().map(|s| (((v >> s) & 255) - ((w >> s) & 255)).pow(2)).sum::<i64>() };
    (1..=255).min_by_key(far).unwrap_or(7)
}

// ───────────── reading

type Pair = (i32, String);

fn pairs(data: &[u8]) -> Result<Vec<Pair>, String> {
    if data.starts_with(b"AutoCAD Binary DXF") { return binary(data) }
    let text = match std::str::from_utf8(data) { Ok(t) => t.to_string(), Err(_) => data.iter().map(|b| *b as char).collect() };
    let mut out = vec![];
    let mut it = text.trim_start_matches('\u{feff}').lines();
    while let (Some(c), Some(v)) = (it.next(), it.next()) {
        out.push((c.trim().parse().map_err(|_| format!("line {}: not a group code", out.len() * 2 + 1))?, unicode(v.trim_end_matches('\r'))));
    }
    Ok(out)
}
/// \U+XXXX as letters; two of them may make one.
fn unicode(t: &str) -> String {
    let mut out = String::new();
    let mut parts = t.split("\\U+");
    out.push_str(parts.next().unwrap_or(""));
    let mut high = None;
    for p in parts {
        let Some(x) = p.get(..4).and_then(|h| u16::from_str_radix(h, 16).ok()) else { out.push_str("\\U+"); out.push_str(p); continue };
        let units: Vec<u16> = high.take().into_iter().chain([x]).collect();
        if (0xd800..0xdc00).contains(&x) && p.len() == 4 { high = Some(x); continue }
        out.push_str(&String::from_utf16_lossy(&units));
        out.push_str(&p[4..]);
    }
    out
}
fn binary(d: &[u8]) -> Result<Vec<Pair>, String> {
    let mut at = 22;
    let mut out = vec![];
    let cut = || "the file ends too early".to_string();
    // Before release 13 codes took one byte.
    let wide = d.get(23) == Some(&0);
    while at < d.len() {
        let mut take = |n: usize| { let s = d.get(at..at + n).ok_or_else(cut); at += n; s };
        let code = if wide { let b = take(2)?; i32::from(i16::from_le_bytes([b[0], b[1]])) } else { let b = take(1)?[0]; if b == 255 { let b = take(2)?; i32::from(i16::from_le_bytes([b[0], b[1]])) } else { i32::from(b) } };
        let v = match code {
            10..=59 | 110..=149 | 210..=239 | 460..=469 | 1010..=1059 => f64::from_le_bytes(take(8)?.try_into().map_err(|_| cut())?).to_string(),
            60..=79 | 170..=179 | 270..=289 | 370..=389 | 400..=409 | 1060..=1070 => { let b = take(2)?; i16::from_le_bytes([b[0], b[1]]).to_string() }
            90..=99 | 420..=429 | 440..=459 | 1071 => i32::from_le_bytes(take(4)?.try_into().map_err(|_| cut())?).to_string(),
            160..=169 => i64::from_le_bytes(take(8)?.try_into().map_err(|_| cut())?).to_string(),
            290..=299 => take(1)?[0].to_string(),
            310..=319 | 1004 => { let n = take(1)?[0] as usize; take(n)?.iter().map(|b| format!("{b:02X}")).collect() }
            _ => { let n = d[at..].iter().position(|b| *b == 0).ok_or_else(cut)?; let s = String::from_utf8_lossy(&d[at..at + n]).into_owned(); at += n + 1; s }
        };
        out.push((code, v));
    }
    Ok(out)
}

/// One record: what follows a group 0.
struct Rec {
    kind: String,
    v: Vec<Pair>,
}
impl Rec {
    fn s(&self, c: i32) -> Option<&str> {
        self.v.iter().find(|p| p.0 == c).map(|p| p.1.trim())
    }
    fn f(&self, c: i32) -> Option<f64> {
        self.s(c)?.parse().ok()
    }
    fn n(&self, c: i32, usual: f64) -> f64 {
        self.f(c).unwrap_or(usual)
    }
    fn i(&self, c: i32) -> i64 {
        self.f(c).unwrap_or(0.0) as i64
    }
    fn p(&self, c: i32) -> P {
        P(self.n(c, 0.0), self.n(c + 10, 0.0))
    }
    fn all(&self, c: i32) -> Vec<f64> {
        self.v.iter().filter(|p| p.0 == c).filter_map(|p| p.1.trim().parse().ok()).collect()
    }
    fn points(&self, c: i32) -> Vec<P> {
        self.all(c).into_iter().zip(self.all(c + 10)).map(|(x, y)| P(x, y)).collect()
    }
    /// Drawn on a plane whose normal points away: mirrored in x.
    fn flipped(&self) -> bool {
        self.n(230, 1.0) < 0.0
    }
}
fn records(p: &[Pair]) -> Vec<Rec> {
    let mut out: Vec<Rec> = vec![];
    for (c, v) in p {
        if *c == 0 { out.push(Rec { kind: v.trim().to_uppercase(), v: vec![] }) } else if let Some(r) = out.last_mut() { r.v.push((*c, v.clone())) }
    }
    out
}

/// %%c and its like as letters.
fn letters(t: &str) -> String {
    let mut out = String::new();
    let mut rest = t;
    while let Some(c) = rest.chars().next() {
        let low = rest.get(..3).map(str::to_lowercase);
        let hit = match low.as_deref() { Some("%%c") => Some("⌀"), Some("%%d") => Some("°"), Some("%%p") => Some("±"), Some("%%%") => Some("%"), Some("%%u" | "%%o" | "%%k") => Some(""), _ => None };
        if let Some(h) = hit { out.push_str(h); rest = &rest[3..]; continue }
        out.push(c);
        rest = &rest[c.len_utf8()..];
    }
    out
}
/// The words of an MTEXT without its formatting.
fn plain(t: &str) -> String {
    let t = letters(t);
    let c: Vec<char> = t.chars().collect();
    let (mut out, mut i) = (String::new(), 0);
    while i < c.len() {
        match (c[i], c.get(i + 1)) {
            ('\\', Some('P' | 'X' | 'N')) => { out.push('\n'); i += 2 }
            ('\\', Some('~')) => { out.push(' '); i += 2 }
            ('\\', Some(k @ ('\\' | '{' | '}'))) => { out.push(*k); i += 2 }
            ('\\', Some('S')) => { i += 2; while i < c.len() && c[i] != ';' { out.push(if "#^".contains(c[i]) { '/' } else { c[i] }); i += 1 } i += 1 }
            ('\\', Some('L' | 'l' | 'O' | 'o' | 'K' | 'k')) => i += 2,
            ('\\', Some('A' | 'C' | 'c' | 'F' | 'f' | 'H' | 'Q' | 'T' | 'W' | 'p')) => { while i < c.len() && c[i] != ';' { i += 1 } i += 1 }
            ('{' | '}', _) => i += 1,
            (k, _) => { out.push(k); i += 1 }
        }
    }
    out
}

struct Reader {
    /// Line types by name, in upper case.
    lines: HashMap<String, String>,
    images: HashMap<String, (String, f64, f64)>,
}
impl Reader {
    fn pen(&self, r: &Rec) -> Pen {
        let color = if let Some(c) = r.f(420) { Some(format!("#{:06x}", c as i64 & 0xff_ffff)) } else { match r.f(62).map(|c| c as i64) { None | Some(256 | 0) => None, Some(c) => Some(index_color(c.abs())) } };
        let width = r.f(370).filter(|w| *w >= 0.0).map(|w| w / 100.0);
        let line = r.s(6).map(str::to_uppercase).filter(|l| l != "BYLAYER" && l != "BYBLOCK").map(|l| self.line(&l));
        Pen { color, width, line }
    }
    fn line(&self, name: &str) -> String {
        self.lines.get(name).cloned().unwrap_or_else(|| "continuous".into())
    }
    fn text(&self, r: &Rec) -> Text {
        let mut t = Text::new(r.p(10), &letters(r.s(1).unwrap_or("")), r.n(40, 1.0));
        t.angle = r.n(50, 0.0).to_radians();
        t.stretch = r.n(41, 1.0).max(0.05);
        let (h, v) = (r.i(72), r.i(if r.kind == "ATTRIB" || r.kind == "ATTDEF" { 74 } else { 73 }));
        t.along = match h { 1 | 4 => Along::Center, 2 => Along::Right, _ => Along::Left };
        t.up = match v { 1 => Up::Bottom, 2 => Up::Middle, 3 => Up::Top, _ => if h == 4 { Up::Middle } else { Up::Base } };
        // Text that is not at the left of its baseline stands at its second point.
        if (h != 0 || v != 0) && r.f(11).is_some() && !(h == 3 || h == 5) { t.p = r.p(11) }
        t
    }
    fn shape(&self, r: &Rec, next: &[Rec]) -> Option<Shape> {
        Some(match r.kind.as_str() {
            "POINT" => Shape::Point { p: r.p(10) },
            "LINE" => line(r.p(10), r.p(11)),
            "XLINE" | "RAY" => { let (p, d) = (r.p(10), r.p(11).unit() * 1e5); line(if r.kind == "RAY" { p } else { p - d }, p + d) }
            "CIRCLE" => Shape::Circle { c: r.p(10), r: r.f(40)? },
            "ARC" => { let (a, b) = (r.n(50, 0.0).to_radians(), r.n(51, 360.0).to_radians()); let w = norm(b - a); if w < 1e-9 { Shape::Circle { c: r.p(10), r: r.f(40)? } } else { Shape::Arc { c: r.p(10), r: r.f(40)?, from: norm(a), sweep: w } } }
            "ELLIPSE" => { let (a, b) = (r.n(41, 0.0), r.n(42, TAU)); let w = norm(b - a); Shape::Ellipse { c: r.p(10), major: r.p(11), ratio: r.n(40, 1.0), from: norm(a), sweep: if w < 1e-9 { TAU } else { w } } }
            "LWPOLYLINE" => {
                let mut nodes: Vec<Node> = vec![];
                for (c, v) in &r.v {
                    let v: f64 = v.trim().parse().unwrap_or(0.0);
                    match c { 10 => nodes.push(Node { p: P(v, 0.0), bulge: 0.0 }), 20 => if let Some(n) = nodes.last_mut() { n.p.1 = v }, 42 => if let Some(n) = nodes.last_mut() { n.bulge = v }, _ => {} }
                }
                Shape::Poly { nodes, closed: r.i(70) & 1 == 1 }
            }
            "POLYLINE" => {
                let flags = r.i(70);
                if flags & (16 | 64) != 0 { return None }
                // Control points of a smoothed one are not on the line.
                let nodes = next.iter().take_while(|v| v.kind == "VERTEX").filter(|v| v.i(70) & 16 == 0).map(|v| Node { p: v.p(10), bulge: v.n(42, 0.0) }).collect();
                Shape::Poly { nodes, closed: flags & 1 == 1 }
            }
            "SPLINE" => {
                let (points, fit) = (r.points(10), r.points(11));
                if points.len() < 2 { Shape::Fit { points: fit, closed: r.i(70) & 1 == 1 } } else { Shape::Spline { degree: r.n(71, 3.0) as usize, weights: { let w = r.all(41); if w.len() == points.len() { w } else { vec![] } }, points, knots: r.all(40), closed: false } }
            }
            "TEXT" | "ATTRIB" | "ATTDEF" => { if r.i(70) & 1 == 1 && r.kind != "TEXT" { return None } Shape::Text(self.text(r)) }
            "MTEXT" => {
                let words: String = r.v.iter().filter(|p| p.0 == 3 || p.0 == 1).map(|p| p.1.as_str()).collect();
                let mut t = Text::new(r.p(10), &plain(&words), r.n(40, 1.0));
                t.multi = true;
                t.width = r.n(41, 0.0);
                t.spacing = r.n(44, 1.0);
                t.angle = if r.f(11).is_some() { r.p(11).angle() } else { r.n(50, 0.0).to_radians() };
                let k = r.n(71, 1.0) as i64 - 1;
                t.along = [Along::Left, Along::Center, Along::Right][k.rem_euclid(3) as usize];
                t.up = [Up::Top, Up::Middle, Up::Bottom][(k / 3).clamp(0, 2) as usize];
                Shape::Text(t)
            }
            "SOLID" | "TRACE" => { let mut p = vec![r.p(10), r.p(11), r.p(13), r.p(12)]; p.dedup_by(|a, b| a.dist(*b) < EPS); Shape::Solid { points: p } }
            "3DFACE" => { let mut p = vec![r.p(10), r.p(11), r.p(12), r.p(13)]; p.dedup_by(|a, b| a.dist(*b) < EPS); poly(p, true) }
            "INSERT" => Shape::Insert { block: r.s(2)?.into(), p: r.p(10), sx: r.n(41, 1.0), sy: r.n(42, 1.0), angle: r.n(50, 0.0).to_radians(), cols: r.n(70, 1.0).max(1.0) as u32, rows: r.n(71, 1.0).max(1.0) as u32, dx: r.n(44, 0.0), dy: r.n(45, 0.0) },
            "LEADER" => Shape::Leader { points: r.points(10), text: String::new() },
            "IMAGE" => { let (name, w, h) = self.images.get(r.s(340)?)?.clone(); let (nx, ny) = (r.n(13, w), r.n(23, h)); Shape::Image { p: r.p(10), u: r.p(11) * nx, v: r.p(12) * ny, data: name.clone(), name } }
            "DIMENSION" => {
                let (at, a, b) = (r.p(10), r.p(13), r.p(14));
                let measure = match r.i(70) & 7 {
                    0 => Measure::Linear { a, b, angle: r.n(50, 0.0).to_radians() },
                    1 => Measure::Aligned { a, b },
                    2 => { let (c, d) = (cross(a, b, r.p(15), at)?, r.p(16)); let far = |p: P, q: P, c: P| if p.dist(c) > q.dist(c) { p } else { q }; let (x, y) = (far(a, b, c), far(r.p(15), at, c)); let swap = norm((d - c).angle() - (x - c).angle()) > norm((y - c).angle() - (x - c).angle()); return Some(Shape::Dim(Dim { measure: if swap { Measure::Angular { c, a: y, b: x } } else { Measure::Angular { c, a: x, b: y } }, at: d, text: own_text(r), style: r.s(3).unwrap_or("").into() })) }
                    3 => Measure::Diametric { a: at, b: r.p(15) },
                    4 => Measure::Radial { c: at, on: r.p(15) },
                    5 => { let c = r.p(15); Measure::Angular { c, a, b } }
                    _ => Measure::Ordinate { o: at, a, x: r.i(70) & 64 != 0 },
                };
                let place = match r.i(70) & 7 { 3 | 4 => r.p(11), 6 => b, _ => at };
                Shape::Dim(Dim { measure, at: place, text: own_text(r), style: r.s(3).unwrap_or("").into() })
            }
            "HATCH" => hatch(r)?,
            _ => return None,
        })
    }
    fn entities(&self, recs: &[Rec]) -> (Vec<Entity>, BTreeMap<String, usize>) {
        let (mut out, mut lost) = (vec![], BTreeMap::new());
        for (i, r) in recs.iter().enumerate() {
            if matches!(r.kind.as_str(), "VERTEX" | "SEQEND" | "ENDBLK" | "BLOCK" | "SECTION" | "VIEWPORT") || r.i(67) == 1 || r.i(60) == 1 { continue }
            match self.shape(r, &recs[i + 1..]).filter(Shape::sound) {
                Some(mut s) => {
                    if r.flipped() && !matches!(r.kind.as_str(), "LINE" | "POINT" | "ELLIPSE" | "SPLINE" | "MTEXT" | "DIMENSION" | "LEADER") { s = s.moved(&Map::scale(P(0.0, 0.0), -1.0, 1.0)) }
                    out.push(Entity { id: 0, layer: r.s(8).unwrap_or("0").into(), pen: self.pen(r), shape: s });
                }
                None => *lost.entry(r.kind.clone()).or_insert(0) += 1,
            }
        }
        (out, lost)
    }
}
fn own_text(r: &Rec) -> String {
    match r.s(1) { Some("" | "<>") | None => String::new(), Some(t) => plain(t) }
}
fn hatch(r: &Rec) -> Option<Shape> {
    // The boundary comes as a stream: its meaning depends on what was read before.
    let v: Vec<(i32, f64)> = r.v.iter().map(|p| (p.0, p.1.trim().parse().unwrap_or(0.0))).collect();
    let mut i = v.iter().position(|p| p.0 == 91)? + 1;
    let mut loops: Vec<Vec<Shape>> = vec![];
    let count = v[i - 1].1 as usize;
    for _ in 0..count.min(100_000) {
        while i < v.len() && v[i].0 != 92 { i += 1 }
        let kind = v.get(i)?.1 as i64;
        i += 1;
        let mut get = |code: i32| -> Option<f64> { let p = v.get(i)?; if p.0 == code { i += 1; Some(p.1) } else { None } };
        let mut row: Vec<Shape> = vec![];
        if kind & 2 != 0 {
            let bulges = get(72).unwrap_or(0.0) != 0.0;
            let closed = get(73).unwrap_or(1.0) != 0.0;
            let n = get(93)? as usize;
            let mut nodes = vec![];
            for _ in 0..n.min(1_000_000) { let p = P(get(10)?, get(20)?); nodes.push(Node { p, bulge: if bulges { get(42).unwrap_or(0.0) } else { 0.0 } }) }
            let _ = closed;
            row.push(Shape::Poly { nodes, closed: true });
        } else {
            let n = get(93)? as usize;
            for _ in 0..n.min(1_000_000) {
                row.push(match get(72)? as i64 {
                    1 => line(P(get(10)?, get(20)?), P(get(11)?, get(21)?)),
                    k @ (2 | 3) => {
                        let c = P(get(10)?, get(20)?);
                        let (major, ratio) = if k == 2 { let r = get(40)?; (P(r, 0.0), r) } else { let m = P(get(11)?, get(21)?); (m, get(40)?) };
                        let (a, b) = (get(50)?.to_radians(), get(51)?.to_radians());
                        let ccw = get(73).unwrap_or(1.0) != 0.0;
                        // Clockwise ones count their angles the other way round.
                        let w = if (b - a).abs() >= TAU - 1e-9 { TAU } else { norm(b - a) };
                        let (from, sweep) = if ccw { (a, w) } else { (-a, -w) };
                        if k == 2 { from_curve(&Curve::Arc(c, ratio, from, sweep)) } else { Shape::Ellipse { c, major, ratio, from: norm(from), sweep } }
                    }
                    _ => {
                        let degree = get(94)? as usize;
                        let (rational, _) = (get(73)?, get(74)?);
                        let (k, n) = (get(95)? as usize, get(96)? as usize);
                        let knots = (0..k).map(|_| get(40)).collect::<Option<Vec<_>>>()?;
                        let (mut points, mut weights) = (vec![], vec![]);
                        for _ in 0..n { points.push(P(get(10)?, get(20)?)); if rational != 0.0 { weights.push(get(42).unwrap_or(1.0)) } }
                        if let Some(f) = get(97) { for _ in 0..f as usize { get(11); get(21); } }
                        Shape::Spline { degree, points, weights, knots, closed: false }
                    }
                });
            }
        }
        row.retain(Shape::sound);
        if !row.is_empty() { loops.push(row) }
    }
    let name = r.s(2).unwrap_or("").to_uppercase();
    let pattern = if r.i(70) == 1 { "solid" } else { OUR.iter().find(|n| n.1 == name).map(|n| n.0).or_else(|| crate::hatch::PATTERNS.iter().map(|p| p.0).find(|p| p.to_uppercase() == name)).unwrap_or("lines") };
    Some(Shape::Hatch { loops, pattern: pattern.into(), scale: r.n(41, 1.0).max(1e-6), angle: r.n(52, 0.0).to_radians() })
}
/// Our patterns and the names they go by in other programs.
const OUR: [(&str, &str); 20] = [("lines", "ANSI31"), ("steel", "ANSI32"), ("brass", "ANSI33"), ("plastic", "ANSI34"), ("lead", "ANSI37"), ("horizontal", "LINE"), ("net", "NET"), ("brick", "BRICK"), ("paving", "AR-B816"), ("dash", "DASH"), ("dots", "DOTS"), ("plus", "CROSS"), ("triangles", "NET3"), ("honeycomb", "HONEY"), ("earth", "EARTH"), ("insulation", "INSUL"), ("concrete", "AR-CONC"), ("sand", "AR-SAND"), ("grass", "GRASS"), ("glass", "AR-RROOF")];

pub struct Read {
    pub doc: Doc,
    /// Kinds of entities this program does not know, and how many of them were left out.
    pub lost: BTreeMap<String, usize>,
}
pub fn read(data: &[u8]) -> Result<Read, String> {
    let all = pairs(data)?;
    let mut sections: HashMap<String, Vec<Pair>> = HashMap::new();
    let mut i = 0;
    while i < all.len() {
        if all[i].0 == 0 && all[i].1.trim() == "SECTION" && i + 1 < all.len() {
            let name = all[i + 1].1.trim().to_uppercase();
            let from = i + 2;
            let end = all[from..].iter().position(|p| p.0 == 0 && p.1.trim() == "ENDSEC").map_or(all.len(), |n| from + n);
            sections.insert(name, all[from..end].to_vec());
            i = end;
        }
        i += 1;
    }
    if !sections.contains_key("ENTITIES") { return Err("this is not a DXF drawing".into()) }
    let mut doc = Doc { layers: vec![], ..Doc::default() };
    let head = sections.remove("HEADER").unwrap_or_default();
    let var = |n: &str| head.iter().position(|p| p.0 == 9 && p.1.trim() == n).and_then(|i| head.get(i + 1)).map(|p| p.1.trim().to_string());
    let num = |n: &str| var(n).and_then(|v| v.parse::<f64>().ok());
    if let Some(u) = num("$INSUNITS") { if let Some(k) = UNITS.iter().find(|k| k.2 == u as i32) { doc.unit = k.0.into() } }
    let d = &mut doc.dims;
    for (n, slot) in [("$DIMTXT", &mut d.text), ("$DIMASZ", &mut d.arrow), ("$DIMEXO", &mut d.gap), ("$DIMEXE", &mut d.past), ("$DIMGAP", &mut d.text_gap), ("$DIMSCALE", &mut d.scale), ("$DIMLFAC", &mut d.factor)] { if let Some(v) = num(n).filter(|v| *v > 0.0) { *slot = v } }
    if let Some(v) = num("$DIMDEC") { d.decimals = v.clamp(0.0, 8.0) as usize }
    if let Some(c) = var("$CLAYER") { doc.current = c }
    if let Some(s) = var("$DIMSTYLE") { doc.style = s }

    let tables = records(&sections.remove("TABLES").unwrap_or_default());
    for r in &tables {
        let Some(name) = r.s(2).filter(|n| r.kind == "DIMSTYLE" && !n.eq_ignore_ascii_case("Standard")) else { continue };
        let mut s = doc.dims.clone();
        for (c, slot) in [(40, &mut s.scale), (41, &mut s.arrow), (42, &mut s.gap), (44, &mut s.past), (140, &mut s.text), (144, &mut s.factor), (147, &mut s.text_gap)] { if let Some(v) = r.f(c).filter(|v| *v > 0.0 && v.is_finite()) { *slot = v } }
        if let Some(v) = r.f(271) { s.decimals = v.clamp(0.0, 8.0) as usize }
        if let Some(v) = r.f(73) { s.level_text = v != 0.0 }
        if let Some(v) = r.f(78) { s.trim_zeros = v as i64 & 8 != 0 }
        doc.styles.insert(name.into(), s);
    }
    let mut reader = Reader { lines: HashMap::new(), images: HashMap::new() };
    for r in &tables {
        if r.kind != "LTYPE" { continue }
        let Some(name) = r.s(2) else { continue };
        let up = name.to_uppercase();
        let dash: Vec<f64> = r.all(49).iter().map(|v| v.abs()).collect();
        // By name if it is one of ours, else the one with the most similar dashes.
        let ours = LINES.iter().find(|l| l.0.to_uppercase() == up || up == "PHANTOM" && l.0 == "divide" || up == "HIDDEN" && l.0 == "dash").map(|l| l.0).unwrap_or_else(|| if dash.is_empty() { "continuous" } else { LINES[1..].iter().filter(|l| l.1.len() == dash.len()).min_by(|a, b| { let far = |l: &[f64]| l.iter().zip(&dash).map(|(x, y)| (x - y).abs()).sum::<f64>(); far(a.1).total_cmp(&far(b.1)) }).map_or("dash", |l| l.0) });
        reader.lines.insert(up, ours.into());
    }
    for r in &tables {
        if r.kind != "LAYER" { continue }
        let c = r.n(62, 7.0) as i64;
        let color = r.f(420).map_or_else(|| index_color(c.abs()), |t| format!("#{:06x}", t as i64 & 0xff_ffff));
        let name = r.s(2).unwrap_or("0").to_string();
        if doc.layer(&name).is_some() { continue }
        doc.layers.push(Layer { color, width: r.f(370).filter(|w| *w >= 0.0).map_or(0.25, |w| w / 100.0), line: reader.line(&r.s(6).unwrap_or("").to_uppercase()), shown: c >= 0 && r.i(70) & 1 == 0, locked: r.i(70) & 4 != 0, print: r.n(290, 1.0) != 0.0, construction: r.v.iter().any(|p| p.0 == 1070 && p.1.trim() == "1") && r.v.iter().any(|p| p.0 == 1001 && p.1.trim() == "MYDRAFTCAD"), name });
    }
    for r in records(&sections.remove("OBJECTS").unwrap_or_default()) {
        if let ("IMAGEDEF", Some(h), Some(n)) = (r.kind.as_str(), r.s(5), r.s(1)) { reader.images.insert(h.into(), (n.into(), r.n(10, 1.0), r.n(20, 1.0))); }
    }
    let mut lost = BTreeMap::new();
    let blocks = records(&sections.remove("BLOCKS").unwrap_or_default());
    let mut i = 0;
    while i < blocks.len() {
        if blocks[i].kind == "BLOCK" {
            let end = blocks[i..].iter().position(|r| r.kind == "ENDBLK").map_or(blocks.len(), |n| i + n);
            let name = blocks[i].s(2).unwrap_or("").to_string();
            // Model and paper space, and the pictures of dimensions, which we draw ourselves.
            if !name.starts_with("*M") && !name.starts_with("*P") && !name.starts_with("*D") && !name.is_empty() {
                let (entities, l) = reader.entities(&blocks[i + 1..end]);
                l.into_iter().for_each(|(k, n)| *lost.entry(k).or_insert(0) += n);
                doc.blocks.insert(name, Rc::new(Block { base: blocks[i].p(10), entities, hidden: false }));
            }
            i = end;
        }
        i += 1;
    }
    let (e, l) = reader.entities(&records(&sections.remove("ENTITIES").unwrap_or_default()));
    l.into_iter().for_each(|(k, n)| *lost.entry(k).or_insert(0) += n);
    doc.entities = e.into_iter().map(Rc::new).collect();
    doc.tidy();
    Ok(Read { doc, lost })
}

// ───────────── writing

struct Out {
    t: String,
    handle: u32,
}
impl Out {
    fn s(&mut self, c: i32, v: &str) {
        let v = v.replace(['\r', '\n'], " ");
        let _ = write!(self.t, "{c:>3}\r\n{v}\r\n");
    }
    fn f(&mut self, c: i32, v: f64) {
        let v = if v == 0.0 { 0.0 } else { v };
        let mut t = format!("{v}");
        if !t.contains('.') { t.push_str(".0") }
        self.s(c, &t);
    }
    fn i(&mut self, c: i32, v: i64) {
        self.s(c, &v.to_string());
    }
    fn p(&mut self, c: i32, p: P) {
        self.f(c, p.0);
        self.f(c + 10, p.1);
        self.f(c + 20, 0.0);
    }
    fn p2(&mut self, c: i32, p: P) {
        self.f(c, p.0);
        self.f(c + 10, p.1);
    }
    fn next(&mut self) -> String {
        self.handle += 1;
        format!("{:X}", self.handle)
    }
    fn begin(&mut self, kind: &str, owner: &str) -> String {
        self.s(0, kind);
        let h = self.next();
        self.s(5, &h);
        self.s(330, owner);
        h
    }
}
fn clean(n: &str) -> String {
    n.chars().map(|c| if "<>/\\\":;?*|=`".contains(c) { '_' } else { c }).collect()
}
pub fn escaped(t: &str) -> String {
    t.replace('⌀', "%%c").replace('°', "%%d").replace('±', "%%p")
}
fn weight(w: f64) -> i64 {
    // Only these widths exist in the format.
    const HAVE: [i64; 24] = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
    let v = (w * 100.0).round() as i64;
    HAVE.into_iter().min_by_key(|h| (h - v).abs()).unwrap_or(25)
}
fn color(o: &mut Out, c: &str) {
    o.i(62, nearest_index(c));
}

/// Pictures inside the drawing have no file of their own: their name is what can be given.
pub fn picture_name(data: &str, name: &str) -> String {
    if !data.starts_with("data:") { data.into() } else if name.is_empty() { "picture.png".into() } else { name.into() }
}
/// `file` gives the name under which a picture of the drawing is kept beside the DXF file.
pub fn write(doc: &Doc, file: &dyn Fn(&str, &str) -> String) -> Vec<u8> {
    let mut o = Out { t: String::with_capacity(doc.entities.len() * 200 + 20_000), handle: 0x1f };
    let b = doc.bounds();
    let (min, max) = if b.empty() { (P(0.0, 0.0), P(100.0, 100.0)) } else { (b.min, b.max) };
    for (c, v) in [(0, "SECTION"), (2, "HEADER"), (9, "$ACADVER"), (1, "AC1015"), (9, "$DWGCODEPAGE"), (3, "ANSI_1252"), (9, "$HANDSEED"), (5, "FFFFFF")] { o.s(c, v) }
    o.s(9, "$INSUNITS");
    o.i(70, i64::from(UNITS.iter().find(|u| u.0 == doc.unit).map_or(0, |u| u.2)));
    o.s(9, "$EXTMIN"); o.p(10, min);
    o.s(9, "$EXTMAX"); o.p(10, max);
    o.s(9, "$CLAYER"); o.s(8, &clean(&doc.current));
    let d = &doc.dims;
    for (n, v) in [("$DIMSCALE", d.scale), ("$DIMASZ", d.arrow), ("$DIMEXO", d.gap), ("$DIMEXE", d.past), ("$DIMTXT", d.text), ("$DIMGAP", d.text_gap), ("$DIMLFAC", d.factor)] { o.s(9, n); o.f(40, v) }
    o.s(9, "$DIMDEC"); o.i(70, d.decimals as i64);
    o.s(9, "$DIMSTYLE"); o.s(2, &if doc.style.is_empty() { "Standard".into() } else { clean(&doc.style) });
    o.s(0, "ENDSEC");
    for (c, v) in [(0, "SECTION"), (2, "CLASSES"), (0, "ENDSEC"), (0, "SECTION"), (2, "TABLES")] { o.s(c, v) }

    let table = |o: &mut Out, name: &str, n: usize| -> String { o.s(0, "TABLE"); o.s(2, name); let h = o.next(); o.s(5, &h); o.s(330, "0"); o.s(100, "AcDbSymbolTable"); o.i(70, n as i64); h };
    let t = table(&mut o, "VPORT", 1);
    o.begin("VPORT", &t);
    for (c, v) in [(100, "AcDbSymbolTableRecord"), (100, "AcDbViewportTableRecord"), (2, "*ACTIVE"), (70, "0")] { o.s(c, v) }
    o.p2(10, P(0.0, 0.0)); o.p2(11, P(1.0, 1.0)); o.p2(12, min.mid(max)); o.p2(13, P(0.0, 0.0)); o.p2(14, P(doc.grid.x, doc.grid.y)); o.p2(15, P(doc.grid.x, doc.grid.y));
    o.p(16, P(0.0, 0.0)); o.t.truncate(o.t.len() - " 36\r\n0.0\r\n".len()); o.f(36, 1.0);
    o.p(17, P(0.0, 0.0));
    o.f(40, ((max.1 - min.1).max((max.0 - min.0) / 1.5) * 1.1).max(1.0)); o.f(41, 1.5); o.f(42, 50.0);
    for c in [43, 44, 50, 51] { o.f(c, 0.0) }
    for (c, v) in [(71, 0), (72, 100), (73, 1), (74, 3), (75, 0), (76, 0), (77, 0), (78, 0)] { o.i(c, v) }
    o.s(0, "ENDTAB");
    let t = table(&mut o, "LTYPE", LINES.len() + 2);
    for (name, dash) in [("ByBlock", &[][..]), ("ByLayer", &[]), ("Continuous", &[])].into_iter().chain(LINES[1..].iter().copied()) {
        o.begin("LTYPE", &t);
        for (c, v) in [(100, "AcDbSymbolTableRecord"), (100, "AcDbLinetypeTableRecord"), (2, name), (70, "0"), (3, ""), (72, "65")] { o.s(c, v) }
        o.i(73, dash.len() as i64);
        o.f(40, dash.iter().sum());
        for (i, d) in dash.iter().enumerate() { o.f(49, if i % 2 == 0 { *d } else { -d }); o.i(74, 0) }
    }
    o.s(0, "ENDTAB");
    // Layer 0 has to be there.
    let mut layers = doc.layers.clone();
    if !layers.iter().any(|l| l.name == "0") { layers.insert(0, Layer::new("0")) }
    let t = table(&mut o, "LAYER", layers.len());
    for l in &layers {
        o.begin("LAYER", &t);
        o.s(100, "AcDbSymbolTableRecord"); o.s(100, "AcDbLayerTableRecord"); o.s(2, &clean(&l.name));
        o.i(70, i64::from(l.locked) * 4 + i64::from(!l.shown));
        o.i(62, nearest_index(&l.color) * if l.shown { 1 } else { -1 });
        o.i(420, rgb(&l.color));
        o.s(6, &line_name(&l.line));
        if !l.print || l.construction { o.i(290, 0) }
        o.i(370, weight(l.width)); o.s(390, "F");
        if l.construction { o.s(1001, "MYDRAFTCAD"); o.i(1070, 1) }
    }
    o.s(0, "ENDTAB");
    let t = table(&mut o, "STYLE", 1);
    o.begin("STYLE", &t);
    for (c, v) in [(100, "AcDbSymbolTableRecord"), (100, "AcDbTextStyleTableRecord"), (2, "Standard"), (70, "0"), (40, "0.0"), (41, "1.0"), (50, "0.0"), (71, "0"), (42, "2.5"), (3, "arial.ttf"), (4, "")] { o.s(c, v) }
    o.s(0, "ENDTAB");
    for n in ["VIEW", "UCS"] { table(&mut o, n, 0); o.s(0, "ENDTAB") }
    let t = table(&mut o, "APPID", 2);
    for n in ["ACAD", "MYDRAFTCAD"] { o.begin("APPID", &t); for (c, v) in [(100, "AcDbSymbolTableRecord"), (100, "AcDbRegAppTableRecord"), (2, n), (70, "0")] { o.s(c, v) } }
    o.s(0, "ENDTAB");
    let t = table(&mut o, "DIMSTYLE", 1 + doc.styles.len());
    o.s(100, "AcDbDimStyleTable"); o.i(71, 1);
    for (name, d) in std::iter::once(("Standard".to_string(), d)).chain(doc.styles.iter().map(|(n, d)| (clean(n), d))) {
        o.s(0, "DIMSTYLE"); let h = o.next(); o.s(105, &h); o.s(330, &t);
        for (c, v) in [(100, "AcDbSymbolTableRecord"), (100, "AcDbDimStyleTableRecord"), (2, &name), (70, "0")] { o.s(c, v) }
        for (c, v) in [(40, d.scale), (41, d.arrow), (42, d.gap), (44, d.past), (140, d.text), (144, d.factor), (147, d.text_gap)] { o.f(c, v) }
        for (c, v) in [(73, i64::from(d.level_text)), (74, i64::from(d.level_text)), (77, i64::from(!d.level_text)), (78, if d.trim_zeros { 8 } else { 0 }), (271, d.decimals as i64)] { o.i(c, v) }
    }
    o.s(0, "ENDTAB");

    // Dimensions are drawn by us and travel as blocks of their own.
    let mut names: Vec<(String, Option<&Rc<Block>>, Option<&Dim>)> = vec![("*Model_Space".into(), None, None), ("*Paper_Space".into(), None, None)];
    names.extend(doc.blocks.iter().map(|(n, b)| (clean(n), Some(b), None)));
    let mut pictures: HashMap<*const Dim, String> = HashMap::new();
    for e in doc.entities.iter().map(Rc::as_ref).chain(doc.blocks.values().flat_map(|b| &b.entities)) {
        if let Shape::Dim(d) = &e.shape { let n = format!("*D{}", pictures.len()); pictures.insert(d, n.clone()); names.push((n, None, Some(d))) }
    }
    let t = table(&mut o, "BLOCK_RECORD", names.len());
    let mut owner: HashMap<String, String> = HashMap::new();
    for (n, ..) in &names { let h = o.begin("BLOCK_RECORD", &t); o.s(100, "AcDbSymbolTableRecord"); o.s(100, "AcDbBlockTableRecord"); o.s(2, n); o.s(340, "0"); owner.insert(n.clone(), h); }
    o.s(0, "ENDTAB"); o.s(0, "ENDSEC");

    let mut w = Writer { doc, pictures, images: vec![], file };
    o.s(0, "SECTION"); o.s(2, "BLOCKS");
    for (n, b, dim) in &names {
        let own = owner[n].clone();
        o.begin("BLOCK", &own); o.s(100, "AcDbEntity"); o.s(8, "0"); o.s(100, "AcDbBlockBegin"); o.s(2, n);
        o.i(70, i64::from(dim.is_some())); o.p(10, b.map_or(P(0.0, 0.0), |b| b.base)); o.s(3, n); o.s(1, "");
        if let Some(b) = b { b.entities.iter().for_each(|e| w.entity(&mut o, e, &own)) }
        if let Some(d) = dim {
            let p = d.parts(doc.look(d), doc);
            let base = Entity { id: 0, layer: "0".into(), pen: Pen::default(), shape: Shape::Point { p: P(0.0, 0.0) } };
            for s in p.curves.iter().map(from_curve).chain(p.filled.into_iter().map(|points| Shape::Solid { points })).chain(p.text.map(Shape::Text)) { w.entity(&mut o, &Entity { shape: s, ..base.clone() }, &own) }
        }
        o.begin("ENDBLK", &own); o.s(100, "AcDbEntity"); o.s(8, "0"); o.s(100, "AcDbBlockEnd");
    }
    o.s(0, "ENDSEC"); o.s(0, "SECTION"); o.s(2, "ENTITIES");
    let model = owner["*Model_Space"].clone();
    doc.entities.iter().for_each(|e| w.entity(&mut o, e, &model));
    o.s(0, "ENDSEC"); o.s(0, "SECTION"); o.s(2, "OBJECTS");
    o.s(0, "DICTIONARY"); let root = o.next(); o.s(5, &root); o.s(330, "0"); o.s(100, "AcDbDictionary"); o.i(281, 1);
    let group = o.next();
    o.s(3, "ACAD_GROUP"); o.s(350, &group);
    let dict = (!w.images.is_empty()).then(|| { let h = o.next(); o.s(3, "ACAD_IMAGE_DICT"); o.s(350, &h); h });
    o.s(0, "DICTIONARY"); o.s(5, &group); o.s(330, &root); o.s(100, "AcDbDictionary"); o.i(281, 1);
    if let Some(h) = dict {
        o.s(0, "DICTIONARY"); o.s(5, &h); o.s(330, &root); o.s(100, "AcDbDictionary"); o.i(281, 1);
        for (i, (id, ..)) in w.images.iter().enumerate() { o.s(3, &format!("image{i}")); o.s(350, id) }
        for (id, name) in &w.images { o.s(0, "IMAGEDEF"); o.s(5, id); o.s(330, &h); o.s(100, "AcDbRasterImageDef"); o.i(90, 0); o.s(1, name); o.p2(10, P(1.0, 1.0)); o.p2(11, P(1.0, 1.0)); o.i(280, 1); o.i(281, 0) }
    }
    o.s(0, "ENDSEC"); o.s(0, "EOF");
    plain_letters(&o.t)
}
/// Old releases hold plain letters only; the others are written as their numbers.
pub fn plain_letters(t: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(t.len());
    for c in t.chars() { if c.is_ascii() { out.push(c as u8) } else { let mut u = [0u16; 2]; for x in c.encode_utf16(&mut u) { out.extend(format!("\\U+{x:04X}").bytes()) } } }
    out
}
fn line_name(l: &str) -> String {
    if l == "continuous" { "Continuous".into() } else { l.into() }
}
struct Writer<'a> {
    doc: &'a Doc,
    pictures: HashMap<*const Dim, String>,
    images: Vec<(String, String)>,
    file: &'a dyn Fn(&str, &str) -> String,
}
impl Writer<'_> {
    fn entity(&mut self, o: &mut Out, e: &Entity, owner: &str) {
        let head = |o: &mut Out, kind: &str, class: &str| {
            o.begin(kind, owner);
            o.s(100, "AcDbEntity");
            o.s(8, &clean(if e.layer.is_empty() { "0" } else { &e.layer }));
            if let Some(l) = &e.pen.line { o.s(6, &line_name(l)) }
            if let Some(c) = &e.pen.color { color(o, c); o.i(420, rgb(c)) }
            if let Some(w) = e.pen.width { o.i(370, weight(w)) }
            o.s(100, class);
        };
        match &e.shape {
            Shape::Point { p } => { head(o, "POINT", "AcDbPoint"); o.p(10, *p) }
            Shape::Line { a, b } => { head(o, "LINE", "AcDbLine"); o.p(10, *a); o.p(11, *b) }
            Shape::Circle { c, r } => { head(o, "CIRCLE", "AcDbCircle"); o.p(10, *c); o.f(40, *r) }
            Shape::Arc { c, r, from, sweep } => { let (a, b) = if *sweep < 0.0 { (from + sweep, *from) } else { (*from, from + sweep) }; head(o, "ARC", "AcDbCircle"); o.p(10, *c); o.f(40, *r); o.s(100, "AcDbArc"); o.f(50, norm(a).to_degrees()); o.f(51, norm(b).to_degrees()) }
            Shape::Ellipse { c, major, ratio, from, sweep } => { let (a, b) = if *sweep < 0.0 { (from + sweep, *from) } else { (*from, from + sweep) }; let a0 = norm(a); head(o, "ELLIPSE", "AcDbEllipse"); o.p(10, *c); o.p(11, *major); for (k, v) in [(210, 0.0), (220, 0.0), (230, 1.0), (40, *ratio), (41, a0), (42, a0 + (b - a))] { o.f(k, v) } }
            Shape::Poly { nodes, closed } => { head(o, "LWPOLYLINE", "AcDbPolyline"); o.i(90, nodes.len() as i64); o.i(70, i64::from(*closed)); for n in nodes { o.p2(10, n.p); if n.bulge != 0.0 { o.f(42, n.bulge) } } }
            Shape::Spline { .. } | Shape::Fit { .. } => {
                for c in e.shape.curves() {
                    let n = match c { Curve::Nurbs(n) => n, Curve::Line(a, b) => { head(o, "LINE", "AcDbLine"); o.p(10, a); o.p(11, b); continue } _ => continue };
                    let rational = n.weights.iter().any(|w| (*w - 1.0).abs() > 1e-12);
                    head(o, "SPLINE", "AcDbSpline");
                    for (k, v) in [(210, 0.0), (220, 0.0), (230, 1.0)] { o.f(k, v) }
                    for (k, v) in [(70, 8 + i64::from(rational) * 4), (71, n.degree as i64), (72, n.knots.len() as i64), (73, n.points.len() as i64), (74, 0)] { o.i(k, v) }
                    n.knots.iter().for_each(|k| o.f(40, *k));
                    for (p, w) in n.points.iter().zip(&n.weights) { o.p(10, *p); if rational { o.f(41, *w) } }
                }
            }
            Shape::Text(t) if t.multi => {
                head(o, "MTEXT", "AcDbMText");
                o.p(10, t.p); o.f(40, t.height); o.f(41, t.width);
                let k = match t.along { Along::Left => 1, Along::Center => 2, Along::Right => 3 } + match t.up { Up::Top => 0, Up::Middle => 3, _ => 6 };
                o.i(71, k); o.i(72, 1);
                let words: Vec<char> = escaped(&t.text.replace('\\', "\\\\").replace('{', "\\{").replace('}', "\\}")).replace('\n', "\\P").chars().collect();
                let mut parts: Vec<String> = words.chunks(30).map(|c| c.iter().collect()).collect();
                let last = parts.pop().unwrap_or_default();
                parts.iter().for_each(|p| o.s(3, p));
                o.s(1, &last); o.s(7, "Standard"); o.f(50, t.angle.to_degrees()); o.i(73, 1); o.f(44, t.spacing);
            }
            Shape::Text(t) => {
                head(o, "TEXT", "AcDbText");
                let (h, v) = (match t.along { Along::Left => 0, Along::Center => 1, Along::Right => 2 }, match t.up { Up::Base => 0, Up::Bottom => 1, Up::Middle => 2, Up::Top => 3 });
                o.p(10, t.p); o.f(40, t.height); o.s(1, &escaped(&t.text)); o.f(50, t.angle.to_degrees()); o.f(41, t.stretch); o.s(7, "Standard");
                if h + v > 0 { o.i(72, h); o.p(11, t.p) }
                o.s(100, "AcDbText");
                if h + v > 0 { o.i(73, v) }
            }
            Shape::Solid { points } => for i in 1..points.len() - 1 {
                // Triangles fanned out from the first corner.
                head(o, "SOLID", "AcDbTrace"); o.p(10, points[0]); o.p(11, points[i]); o.p(12, points[i + 1]); o.p(13, points[i + 1]);
            },
            Shape::Leader { points, text } => {
                head(o, "LEADER", "AcDbLeader"); o.s(3, "Standard"); o.i(71, 1); o.i(72, 0); o.i(73, 3); o.i(74, 0); o.i(75, 0); o.f(40, 0.0); o.f(41, 0.0); o.i(76, points.len() as i64); points.iter().for_each(|p| o.p(10, *p));
                if let Some(t) = crate::modify::leader_parts(points, text, self.doc).2 { self.entity(o, &Entity { shape: Shape::Text(t), ..e.clone() }, owner) }
            }
            Shape::Insert { block, p, sx, sy, angle, cols, rows, dx, dy } => { if !self.doc.blocks.contains_key(block) { return } head(o, "INSERT", "AcDbBlockReference"); o.s(2, &clean(block)); o.p(10, *p); o.f(41, *sx); o.f(42, *sy); o.f(43, 1.0); o.f(50, angle.to_degrees()); if cols * rows > 1 { o.i(70, i64::from(*cols)); o.i(71, i64::from(*rows)); o.f(44, *dx); o.f(45, *dy) } }
            Shape::Image { p, u, v, data, name } => {
                let n = (self.file)(data, name);
                let id = match self.images.iter().find(|i| i.1 == n) { Some(i) => i.0.clone(), None => { let h = o.next(); self.images.push((h.clone(), n)); h } };
                head(o, "IMAGE", "AcDbRasterImage"); o.i(90, 0); o.p(10, *p); o.p(11, *u); o.p(12, *v); o.p2(13, P(1.0, 1.0)); o.s(340, &id);
                for (c, v) in [(70, 7), (280, 0), (281, 50), (282, 50), (283, 0), (71, 1), (91, 2)] { o.i(c, v) }
                o.p2(14, P(-0.5, -0.5)); o.p2(14, P(0.5, 0.5));
            }
            Shape::Dim(d) => {
                let Some(picture) = self.pictures.get(&(d as *const Dim)).cloned() else { return };
                let mid = d.parts(self.doc.look(d), self.doc).text.map_or(d.at, |t| t.p);
                let (kind, first) = match &d.measure { Measure::Linear { .. } => (0, d.at), Measure::Aligned { .. } => (1, d.at), Measure::Diametric { a, .. } => (3, *a), Measure::Radial { c, .. } => (4, *c), Measure::Angular { .. } | Measure::ArcLength { .. } => (5, d.at), Measure::Ordinate { o, x, .. } => (6 + i64::from(*x) * 64, *o) };
                head(o, "DIMENSION", "AcDbDimension");
                o.s(2, &picture); o.p(10, first); o.p(11, mid); o.i(70, 32 + kind + 128); o.i(71, 5);
                o.s(1, &escaped(&if matches!(d.measure, Measure::ArcLength { .. }) { d.label(self.doc.look(d)) } else { d.text.clone() }));
                let value = d.measure.value().0;
                o.f(42, value); o.s(3, &if self.doc.styles.contains_key(&d.style) { clean(&d.style) } else { "Standard".into() });
                match &d.measure {
                    Measure::Aligned { a, b } => { o.s(100, "AcDbAlignedDimension"); o.p(13, *a); o.p(14, *b) }
                    Measure::Linear { a, b, angle } => { o.s(100, "AcDbAlignedDimension"); o.p(13, *a); o.p(14, *b); o.f(50, angle.to_degrees()); o.s(100, "AcDbRotatedDimension") }
                    Measure::Diametric { b, .. } => { o.s(100, "AcDbDiametricDimension"); o.p(15, *b); o.f(40, 0.0) }
                    Measure::Radial { on, .. } => { o.s(100, "AcDbRadialDimension"); o.p(15, *on); o.f(40, 0.0) }
                    Measure::Angular { c, a, b } => { o.s(100, "AcDb3PointAngularDimension"); o.p(13, *a); o.p(14, *b); o.p(15, *c) }
                    Measure::ArcLength { c, r, from, sweep } => { let (a, b) = if *sweep < 0.0 { (from + sweep, *from) } else { (*from, from + sweep) }; o.s(100, "AcDb3PointAngularDimension"); o.p(13, *c + P::polar(*r, a)); o.p(14, *c + P::polar(*r, b)); o.p(15, *c) }
                    Measure::Ordinate { a, .. } => { o.s(100, "AcDbOrdinateDimension"); o.p(13, *a); o.p(14, d.at) }
                }
            }
            Shape::Hatch { loops, pattern, scale, angle } => {
                head(o, "HATCH", "AcDbHatch");
                let solid = pattern == "solid";
                o.p(10, P(0.0, 0.0)); for (k, v) in [(210, 0.0), (220, 0.0), (230, 1.0)] { o.f(k, v) }
                o.s(2, if solid { "SOLID" } else { OUR.iter().find(|n| n.0 == pattern).map_or(pattern, |n| n.1) });
                o.i(70, i64::from(solid)); o.i(71, 0); o.i(91, loops.len() as i64);
                for (n, l) in loops.iter().enumerate() {
                    let c: Vec<Curve> = l.iter().flat_map(Shape::curves).collect();
                    let outer = if n == 0 { 1 } else { 16 };
                    if c.iter().all(|c| matches!(c, Curve::Line(..) | Curve::Arc(..))) {
                        let Shape::Poly { nodes, .. } = chain_to_poly(&c, true) else { continue };
                        o.i(92, 2 | outer); o.i(72, 1); o.i(73, 1); o.i(93, nodes.len() as i64);
                        for n in nodes { o.p2(10, n.p); o.f(42, n.bulge) }
                    } else {
                        o.i(92, outer); o.i(93, c.len() as i64);
                        for c in c {
                            match c {
                                Curve::Line(a, b) => { o.i(72, 1); o.p2(10, a); o.p2(11, b) }
                                Curve::Arc(c, r, s, w) => { o.i(72, 2); o.p2(10, c); o.f(40, r); let s = if w < 0.0 { norm(-s) } else { norm(s) }; o.f(50, s.to_degrees()); o.f(51, (s + w.abs()).to_degrees()); o.i(73, i64::from(w > 0.0)) }
                                Curve::Ell(c, m, k, s, w) => { o.i(72, 3); o.p2(10, c); o.p2(11, m); o.f(40, k); let s = if w < 0.0 { norm(-s) } else { norm(s) }; o.f(50, s.to_degrees()); o.f(51, (s + w.abs()).to_degrees()); o.i(73, i64::from(w > 0.0)) }
                                Curve::Nurbs(n) => { o.i(72, 4); o.i(94, n.degree as i64); let r = n.weights.iter().any(|w| (*w - 1.0).abs() > 1e-12); o.i(73, i64::from(r)); o.i(74, 0); o.i(95, n.knots.len() as i64); o.i(96, n.points.len() as i64); n.knots.iter().for_each(|k| o.f(40, *k)); for (p, w) in n.points.iter().zip(&n.weights) { o.p2(10, *p); if r { o.f(42, *w) } } }
                            }
                        }
                    }
                    o.i(97, 0);
                }
                o.i(75, 0); o.i(76, 1);
                if !solid {
                    o.f(52, angle.to_degrees()); o.f(41, *scale); o.i(77, 0);
                    let families = crate::hatch::PATTERNS.iter().find(|p| p.0 == pattern).map_or(crate::hatch::PATTERNS[1].3, |p| p.3);
                    o.i(78, families.len() as i64);
                    let k = scale / self.doc.unit_mm();
                    for (deg, from, step, dash) in families {
                        let turn = Map::turn(P(0.0, 0.0), *angle);
                        let own = Map::turn(P(0.0, 0.0), deg.to_radians() + angle);
                        o.f(53, deg + angle.to_degrees());
                        let q = turn.dir(P(from.0, from.1) * k); o.f(43, q.0); o.f(44, q.1);
                        let q = own.dir(P(step.0, step.1) * k); o.f(45, q.0); o.f(46, q.1);
                        o.i(79, dash.len() as i64);
                        for (i, d) in dash.iter().enumerate() { o.f(49, if i % 2 == 0 { d * k } else { -d * k }) }
                    }
                }
                o.i(98, 1); o.p2(10, P(0.0, 0.0));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_have_numbers() {
        assert_eq!(index_color(1), "#ff0000");
        assert_eq!(index_color(30), "#ff8000");
        assert_eq!(index_color(150), "#0080ff");
        for i in [1, 5, 30, 94, 150, 211, 253] { assert_eq!(index_color(nearest_index(&index_color(i))), index_color(i)) }
    }
    #[test]
    fn formatted_text_becomes_plain() {
        assert_eq!(plain(&unicode("{\\fArial|b0;Hello}\\Pworld \\S1/2; %%c20 \\U+AC00")), "Hello\nworld 1/2 ⌀20 가");
    }
    #[test]
    fn broken_files_are_refused() {
        for d in [&b""[..], b"hello", b"0\nSECTION\n2\nHEADER\n0\nEOF\n", b"AutoCAD Binary DXF\r\n\x1a\0\x00"] { assert!(read(d).is_err()) }
        assert!(read(b"  0\nSECTION\n  2\nENTITIES\n  0\nLINE\n 10\nnan\n 20\nx\n  0\nHATCH\n 91\n99999999\n 92\n2\n 93\n5\n").unwrap().doc.entities.is_empty());
    }
}
