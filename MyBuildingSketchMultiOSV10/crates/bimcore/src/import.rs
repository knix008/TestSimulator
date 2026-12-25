//! Files of other programs: IFC models and DXF drawings.
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};

// ───────────── IFC

#[derive(Clone, Debug, PartialEq)]
enum S {
    Ref(u32),
    Num(f64),
    Text(String),
    Enum(String),
    List(Vec<S>),
    /// A typed value such as IFCLENGTHMEASURE(1.)
    Typed(String, Vec<S>),
    None,
}
impl S {
    fn num(&self) -> f64 {
        match self { S::Num(v) => *v, S::Typed(_, v) => v.first().map_or(0.0, S::num), _ => 0.0 }
    }
    fn list(&self) -> &[S] {
        match self { S::List(v) => v, _ => &[] }
    }
    fn id(&self) -> u32 {
        match self { S::Ref(i) => *i, _ => 0 }
    }
    fn text(&self) -> String {
        match self { S::Text(t) => t.clone(), S::Typed(_, v) => v.first().map_or(String::new(), S::text), S::Enum(t) => t.clone(), _ => String::new() }
    }
    fn nums(&self) -> Vec<f64> {
        self.list().iter().map(S::num).collect()
    }
}

/// The values of one line, from an opening bracket to its closing one.
fn values(c: &[u8], i: &mut usize, deep: usize) -> Result<Vec<S>, String> {
    if deep > 64 {
        return Err("the file is nested too deeply".into());
    }
    let mut out = vec![];
    *i += 1;
    while *i < c.len() {
        match c[*i] {
            b')' => {
                *i += 1;
                return Ok(out);
            }
            b',' | b' ' | b'\n' | b'\r' | b'\t' => *i += 1,
            b'(' => out.push(S::List(values(c, i, deep + 1)?)),
            b'$' | b'*' => {
                out.push(S::None);
                *i += 1;
            }
            b'\'' => {
                let mut t = vec![];
                *i += 1;
                while *i < c.len() {
                    if c[*i] == b'\'' {
                        *i += 1;
                        if c.get(*i) != Some(&b'\'') {
                            break;
                        }
                    }
                    t.push(c[*i]);
                    *i += 1;
                }
                out.push(S::Text(letters(&String::from_utf8_lossy(&t))));
            }
            _ => {
                let from = *i;
                while *i < c.len() && !matches!(c[*i], b',' | b')' | b'(' | b' ' | b'\n' | b'\r') {
                    *i += 1;
                }
                let w = String::from_utf8_lossy(&c[from..*i]).into_owned();
                if c.get(*i) == Some(&b'(') {
                    out.push(S::Typed(w, values(c, i, deep + 1)?));
                } else if let Some(r) = w.strip_prefix('#') {
                    out.push(S::Ref(r.parse().unwrap_or(0)));
                } else if let Some(e) = w.strip_prefix('.') {
                    out.push(S::Enum(e.trim_end_matches('.').into()));
                } else {
                    out.push(S::Num(w.parse().unwrap_or(0.0)));
                }
            }
        }
    }
    Err("the file stops in the middle".into())
}

/// \X2\…\X0\ holds UTF-16 numbers.
fn letters(t: &str) -> String {
    let mut out = String::new();
    let mut rest = t;
    while let Some(i) = rest.find("\\X2\\") {
        out += &rest[..i];
        let body = &rest[i + 4..];
        let end = body.find("\\X0\\").unwrap_or(body.len());
        let u: Vec<u16> = body.as_bytes()[..end].chunks(4).filter_map(|h| u16::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok()).collect();
        out += &String::from_utf16_lossy(&u);
        rest = body.get(end + 4..).unwrap_or("");
    }
    (out + rest).replace("\\\\", "\\")
}

/// A place: origin and the three axes.
#[derive(Clone, Copy, Debug)]
struct Pose(V3, [V3; 3]);
const HERE: Pose = Pose([0.; 3], [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]]);
impl Pose {
    fn at(&self, p: V3) -> V3 {
        let v = self.turn(p);
        [0, 1, 2].map(|k| self.0[k] + v[k])
    }
    fn turn(&self, p: V3) -> V3 {
        [0, 1, 2].map(|k| self.1[0][k] * p[0] + self.1[1][k] * p[1] + self.1[2][k] * p[2])
    }
    fn then(&self, o: &Pose) -> Pose {
        Pose(self.at(o.0), o.1.map(|a| self.turn(a)))
    }
}

struct Step {
    lines: HashMap<u32, (String, Vec<S>)>,
    /// To millimetres
    unit: f64,
    angle: f64,
}

type Body = BTreeMap<String, Vec<[V3; 3]>>;
/// An upright extrusion: outline, holes, bottom, height.
type Tower = (Vec<P2>, Vec<Vec<P2>>, f64, f64);

impl Step {
    fn get(&self, i: u32) -> (&str, &[S]) {
        self.lines.get(&i).map_or(("", &[]), |l| (l.0.as_str(), &l.1))
    }
    fn arg(&self, i: u32, k: usize) -> &S {
        self.get(i).1.get(k).unwrap_or(&S::None)
    }
    fn point(&self, i: u32) -> V3 {
        let v = self.arg(i, 0).nums();
        [0, 1, 2].map(|k| v.get(k).copied().unwrap_or(0.0) * self.unit)
    }
    fn way(&self, s: &S, plain: V3) -> V3 {
        let v = self.arg(s.id(), 0).nums();
        if v.len() < 2 { plain } else { norm([v[0], v[1], v.get(2).copied().unwrap_or(0.0)]) }
    }
    fn axes(&self, i: u32) -> Pose {
        let (n, a) = self.get(i);
        let o = a.first().map_or([0.; 3], |p| self.point(p.id()));
        if n == "IFCAXIS2PLACEMENT2D" {
            let x = self.way(a.get(1).unwrap_or(&S::None), [1., 0., 0.]);
            return Pose(o, [x, [-x[1], x[0], 0.], [0., 0., 1.]]);
        }
        let z = self.way(a.get(1).unwrap_or(&S::None), [0., 0., 1.]);
        let x = self.way(a.get(2).unwrap_or(&S::None), if z[0].abs() > 0.9 { [0., 1., 0.] } else { [1., 0., 0.] });
        let x = norm(sub(x, z.map(|v| v * dot(x, z))));
        Pose(o, [x, cross(z, x), z])
    }
    fn local(&self, i: u32, deep: usize) -> Pose {
        let (n, a) = self.get(i);
        if n != "IFCLOCALPLACEMENT" || a.len() < 2 || deep > 200 {
            return HERE;
        }
        self.local(a[0].id(), deep + 1).then(&self.axes(a[1].id()))
    }
    fn curve(&self, i: u32, deep: usize) -> Vec<P2> {
        let (n, a) = self.get(i);
        if deep > 20 {
            return vec![];
        }
        let flat = |v: V3| p2(v[0], v[1]);
        match n {
            "IFCPOLYLINE" => a.first().map_or(vec![], |l| l.list().iter().map(|p| flat(self.point(p.id()))).collect()),
            "IFCINDEXEDPOLYCURVE" => self.arg(a.first().map_or(0, S::id), 0).list().iter().map(|p| { let v = p.nums(); p2(v[0], *v.get(1).unwrap_or(&0.)) * self.unit }).collect(),
            "IFCCIRCLE" if a.len() > 1 => {
                let p = self.axes(a[0].id());
                circle(flat(p.0), a[1].num() * self.unit, 24)
            }
            "IFCTRIMMEDCURVE" if a.len() > 3 => {
                let c = a[0].id();
                let end = |s: &S| s.list().iter().find_map(|v| match v { S::Typed(_, v) => Some(v[0].num() * self.angle), _ => None });
                let (("IFCCIRCLE", k), Some(t0), Some(mut t1)) = (self.get(c), end(&a[1]), end(&a[2])) else {
                    return a[1..3].iter().filter_map(|s| s.list().iter().find(|v| matches!(v, S::Ref(_)))).map(|v| flat(self.point(v.id()))).collect();
                };
                let p = self.axes(k[0].id());
                let r = k[1].num() * self.unit;
                if t1 < t0 {
                    t1 += std::f64::consts::TAU;
                }
                (0..=12).map(|i| t0 + (t1 - t0) * i as f64 / 12.).map(|t| flat(p.at([r * t.cos(), r * t.sin(), 0.]))).collect()
            }
            "IFCCOMPOSITECURVE" => {
                let mut out: Vec<P2> = vec![];
                for s in a.first().map_or(&[][..], S::list) {
                    let mut part = self.curve(self.arg(s.id(), 2).id(), deep + 1);
                    if self.arg(s.id(), 1) == &S::Enum("F".into()) {
                        part.reverse();
                    }
                    out.extend(part);
                }
                clean(&out)
            }
            _ => vec![],
        }
    }
    fn profile(&self, i: u32) -> (Vec<P2>, Vec<Vec<P2>>) {
        let (n, a) = self.get(i);
        let v = |k: usize| a.get(k).map_or(0.0, S::num) * self.unit;
        let pose = |k: usize| a.get(k).filter(|s| s.id() > 0).map_or(HERE, |s| self.axes(s.id()));
        let put = |q: Vec<P2>| q.into_iter().map(|p| pose(2).at([p.x, p.y, 0.])).map(|p| p2(p[0], p[1])).collect::<Vec<_>>();
        let o = p2(0., 0.);
        match n {
            "IFCRECTANGLEPROFILEDEF" | "IFCROUNDEDRECTANGLEPROFILEDEF" => (put(rect(o, v(3), v(4), 0.)), vec![]),
            "IFCRECTANGLEHOLLOWPROFILEDEF" => (put(rect(o, v(3), v(4), 0.)), vec![put(rect(o, v(3) - 2. * v(5), v(4) - 2. * v(5), 0.))]),
            "IFCCIRCLEPROFILEDEF" => (put(circle(o, v(3), 24)), vec![]),
            "IFCCIRCLEHOLLOWPROFILEDEF" => (put(circle(o, v(3), 24)), vec![put(circle(o, v(3) - v(4), 24))]),
            "IFCISHAPEPROFILEDEF" => {
                let (x, y, t, f) = (v(3) / 2., v(4) / 2., v(5) / 2., v(6));
                (put([(-x, -y), (x, -y), (x, -y + f), (t, -y + f), (t, y - f), (x, y - f), (x, y), (-x, y), (-x, y - f), (-t, y - f), (-t, -y + f), (-x, -y + f)].map(|p| p2(p.0, p.1)).to_vec()), vec![])
            }
            "IFCARBITRARYCLOSEDPROFILEDEF" => (clean(&self.curve(a.get(2).map_or(0, S::id), 0)), vec![]),
            "IFCARBITRARYPROFILEDEFWITHVOIDS" => (clean(&self.curve(a.get(2).map_or(0, S::id), 0)), a.get(3).map_or(vec![], |l| l.list().iter().map(|c| clean(&self.curve(c.id(), 0))).collect())),
            _ => (vec![], vec![]),
        }
    }
    /// The triangles of a shape, and the extrusion if it is a single upright one.
    fn body(&self, i: u32, pose: &Pose, out: &mut Vec<[V3; 3]>, towers: &mut Vec<Option<Tower>>, deep: usize) {
        let (n, a) = self.get(i);
        if deep > 40 {
            return;
        }
        let mut face = |ring: &[V3]| {
            // Flat on its own plane, then cut into triangles.
            let mut n = [0.; 3];
            for k in 0..ring.len() {
                let c = cross(ring[k], ring[(k + 1) % ring.len()]);
                n = [n[0] + c[0], n[1] + c[1], n[2] + c[2]];
            }
            let n = norm(n);
            let x = norm(cross(if n[2].abs() > 0.9 { [1., 0., 0.] } else { [0., 0., 1.] }, n));
            let y = cross(n, x);
            let o = ring[0];
            let flat: Vec<P2> = ring.iter().map(|p| sub(*p, o)).map(|v| p2(dot(v, x), dot(v, y))).collect();
            for t in triangulate(&flat, &[]) {
                out.push(t.map(|p| pose.at([0, 1, 2].map(|k| o[k] + x[k] * p.x + y[k] * p.y))));
            }
        };
        match n {
            "IFCEXTRUDEDAREASOLID" if a.len() > 3 => {
                let (outer, holes) = self.profile(a[0].id());
                if outer.len() < 3 {
                    towers.push(None);
                    return;
                }
                let p = if a[1].id() > 0 { pose.then(&self.axes(a[1].id())) } else { *pose };
                let way = self.way(&a[2], [0., 0., 1.]);
                let l = a[3].num() * self.unit;
                let dir = way.map(|v| v * l);
                let mut m = Mesh::default();
                m.slab("x", &outer, &holes, |_| 0., |_| 1.);
                let up = p.1[2][2] * dir[2] + p.1[0][2] * dir[0] + p.1[1][2] * dir[1];
                let turned = dir[2] < 0.0;
                out.extend(m.all().map(|t| { let t = t.map(|q| p.at([q[0] + dir[0] * q[2], q[1] + dir[1] * q[2], dir[2] * q[2]])); if turned { [t[0], t[2], t[1]] } else { t } }));
                let along = p.turn(dir);
                towers.push((along[0].abs() + along[1].abs() < 1. && p.1[2][2].abs() > 0.999).then(|| {
                    let put = |r: &Vec<P2>| r.iter().map(|q| p.at([q.x, q.y, 0.])).map(|q| p2(q[0], q[1])).collect::<Vec<_>>();
                    (put(&outer), holes.iter().map(put).collect(), p.0[2].min(p.0[2] + up), up.abs())
                }));
            }
            "IFCTRIANGULATEDFACESET" | "IFCPOLYGONALFACESET" => {
                towers.push(None);
                let pts: Vec<V3> = self.arg(a[0].id(), 0).list().iter().map(|p| p.nums()).map(|v| [0, 1, 2].map(|k| v.get(k).copied().unwrap_or(0.) * self.unit)).collect();
                let pick = |v: &S| v.list().iter().filter_map(|i| pts.get((i.num() as usize).wrapping_sub(1)).copied()).collect::<Vec<_>>();
                if n == "IFCTRIANGULATEDFACESET" {
                    for t in a.get(3).map_or(&[][..], S::list) {
                        if let [x, y, z] = pick(t)[..] {
                            out.push([x, y, z].map(|p| pose.at(p)));
                        }
                    }
                } else {
                    a.get(2).map_or(&[][..], S::list).iter().map(|f| pick(self.arg(f.id(), 0))).filter(|r| r.len() > 2).for_each(|r| face(&r));
                }
            }
            "IFCFACETEDBREP" | "IFCFACEBASEDSURFACEMODEL" | "IFCSHELLBASEDSURFACEMODEL" => {
                towers.push(None);
                let shells: Vec<u32> = match &a[0] { S::Ref(i) => vec![*i], l => l.list().iter().map(S::id).collect() };
                for f in shells.iter().flat_map(|s| self.arg(*s, 0).list()) {
                    // The outer edge of each face; holes in a face are closed over.
                    let b = self.arg(f.id(), 0).list();
                    let Some(b) = b.iter().find(|b| self.get(b.id()).0 == "IFCFACEOUTERBOUND").or(b.first()) else { continue };
                    let mut r: Vec<V3> = self.arg(self.arg(b.id(), 0).id(), 0).list().iter().map(|p| self.point(p.id())).collect();
                    if self.arg(b.id(), 1) == &S::Enum("F".into()) {
                        r.reverse();
                    }
                    if r.len() > 2 {
                        face(&r);
                    }
                }
            }
            "IFCBOOLEANCLIPPINGRESULT" | "IFCBOOLEANRESULT" if a.len() > 1 => {
                // What is cut away is not known here: the whole is shown.
                self.body(a[1].id(), pose, out, towers, deep + 1);
                towers.push(None);
            }
            "IFCMAPPEDITEM" if a.len() > 1 => {
                let (src, t) = (a[0].id(), self.get(a[1].id()).1);
                let axis = |k: usize, plain: V3| self.way(t.get(k).unwrap_or(&S::None), plain);
                let x = axis(0, [1., 0., 0.]);
                let s = t.get(3).filter(|s| **s != S::None).map_or(1.0, S::num);
                let z = axis(4, [0., 0., 1.]);
                let at = Pose(self.point(t.get(2).map_or(0, S::id)), [x.map(|v| v * s), cross(z, x).map(|v| v * s), z.map(|v| v * s)]);
                let p = pose.then(&at).then(&self.axes(self.arg(src, 0).id()));
                for i in self.arg(self.arg(src, 1).id(), 3).list() {
                    self.body(i.id(), &p, out, towers, deep + 1);
                }
                towers.push(None);
            }
            _ => {}
        }
    }
}

/// Our material behind the name another program gave it.
fn named(t: &str) -> &'static str {
    let t = t.to_lowercase();
    if let Some(m) = crate::export::MATERIALS.iter().find(|m| m.0 == t || m.1 == t || m.2.to_lowercase() == t) {
        return m.0;
    }
    if t == "air" {
        return "air";
    }
    [("insul", "insulation"), ("단열", "insulation"), ("dämm", "insulation"), ("brick", "brick"), ("masonry", "brick"), ("벽돌", "brick"), ("조적", "brick"), ("gyps", "board"), ("board", "board"), ("석고", "board"), ("plaster", "plaster"), ("미장", "plaster"), ("wood", "wood"), ("timber", "wood"), ("목재", "wood"), ("glass", "glass"), ("유리", "glass"), ("stone", "stone"), ("석재", "stone"), ("steel", "steel"), ("metal", "steel"), ("철", "steel"), ("air", "air"), ("공기", "air")].iter().find(|(k, _)| t.contains(k)).map_or("concrete", |x| x.1)
}

/// The upright block over the convex outline of a shape made of faces, and how much of it is missing.
fn block(m: &Mesh) -> Option<(Tower, f64)> {
    let (lo, hi) = m.bounds()?;
    let mut pts: Vec<P2> = m.all().flatten().map(|v| p2(v[0], v[1])).collect();
    pts.sort_by(|a, b| a.x.total_cmp(&b.x).then(a.y.total_cmp(&b.y)));
    let half = |pts: &mut dyn Iterator<Item = P2>| {
        let mut h: Vec<P2> = vec![];
        for p in pts {
            while h.len() > 1 && (h[h.len() - 1] - h[h.len() - 2]).unit().cross(p - h[h.len() - 2]) <= 0.5 {
                h.pop();
            }
            h.push(p);
        }
        h.pop();
        h
    };
    let mut o = half(&mut pts.iter().copied());
    o.extend(half(&mut pts.iter().rev().copied()));
    let h = hi[2] - lo[2];
    let gone = area(&o) * h - m.volume().abs();
    (o.len() > 2).then_some(((o, vec![], lo[2], h), gone))
}

/// The middle line and the thickness of a wall from its outline; its ends may be mitred.
fn wall_line(o: &[P2]) -> Option<(P2, P2, f64)> {
    let [a, b, c, e] = *o else { return None };
    [(a, b, c, e), (b, c, e, a)]
        .into_iter()
        .filter(|(a, b, c, e)| (*b - *a).unit().cross((*c - *e).unit()).abs() < 1e-3)
        .map(|(a, b, c, e)| (e.lerp(a, 0.5), b.lerp(c, 0.5), (b - a).unit().cross(c - b).abs()))
        .min_by(|x, y| x.2.total_cmp(&y.2))
}

/// Which of our materials a colour is nearest to.
fn material(rgb: [f64; 3], clear: f64) -> &'static str {
    if clear > 0.3 {
        return "glass";
    }
    crate::export::MATERIALS[..crate::export::PLAIN]
        .iter()
        .filter(|m| m.6 == 1.0)
        .min_by(|a, b| {
            let far = |c: u32| [16, 8, 0].iter().zip(rgb).map(|(s, v)| (((c >> s) & 255) as f64 / 255. - v).powi(2)).sum::<f64>();
            far(a.3).total_cmp(&far(b.3))
        })
        .map_or("concrete", |m| m.0)
}

/// Reads an IFC file. Upright walls, columns and slabs become elements that can be edited, all else
/// keeps its shape.
pub fn ifc(text: &str) -> Result<Doc, String> {
    let c = text.as_bytes();
    let start = text.find("DATA;").ok_or("this is not an IFC file")? + 5;
    let mut s = Step { lines: HashMap::new(), unit: 1000.0, angle: 1.0 };
    let mut i = start;
    while i < c.len() {
        while i < c.len() && c[i] != b'#' {
            if c[i..].starts_with(b"ENDSEC") {
                i = c.len();
                break;
            }
            i += 1;
        }
        let from = i + 1;
        while i < c.len() && c[i] != b'=' {
            i += 1;
        }
        if i >= c.len() {
            break;
        }
        let id: u32 = text.get(from..i).and_then(|t| t.trim().parse().ok()).ok_or("a line has no number")?;
        let name = i + 1;
        while i < c.len() && c[i] != b'(' {
            i += 1;
        }
        let name = text.get(name..i).unwrap_or("").trim().to_uppercase();
        let v = values(c, &mut i, 0)?;
        s.lines.insert(id, (name, v));
        while i < c.len() && c[i] != b';' {
            i += 1;
        }
    }
    let mut keys: Vec<u32> = s.lines.keys().copied().collect();
    keys.sort_unstable();
    let of = |n: &'static str| keys.iter().copied().filter(|k| s.lines[k].0 == n).collect::<Vec<_>>();
    // Units: metres with a prefix, or feet and inches.
    let (mut unit, mut angle) = (1000.0, 1.0);
    for k in of("IFCSIUNIT") {
        if s.arg(k, 1) == &S::Enum("LENGTHUNIT".into()) {
            unit = match s.arg(k, 2).text().as_str() { "MILLI" => 1.0, "CENTI" => 10.0, "DECI" => 100.0, _ => 1000.0 };
        }
    }
    for k in of("IFCCONVERSIONBASEDUNIT") {
        let v = s.arg(s.arg(k, 3).id(), 0).num();
        let from = s.arg(s.arg(s.arg(k, 3).id(), 1).id(), 2).text();
        match s.arg(k, 1).text().as_str() {
            "LENGTHUNIT" => unit = v * match from.as_str() { "MILLI" => 1.0, "CENTI" => 10.0, _ => 1000.0 },
            "PLANEANGLEUNIT" => angle = v,
            _ => {}
        }
    }
    (s.unit, s.angle) = (unit, angle);
    let mut d = Doc { levels: vec![], ..Default::default() };
    d.name = of("IFCPROJECT").first().map_or(String::new(), |k| s.arg(*k, 2).text());
    let mut storey: HashMap<u32, Id> = HashMap::new();
    for k in of("IFCBUILDINGSTOREY") {
        let id = d.fresh();
        d.levels.push(Level { id, name: s.arg(k, 2).text(), z: s.arg(k, 9).num() * unit });
        storey.insert(k, id);
    }
    if d.levels.is_empty() {
        d.levels = Doc::default().levels;
    }
    d.sort_levels();
    let mut inside: HashMap<u32, Id> = HashMap::new();
    for (n, what, whole) in [("IFCRELCONTAINEDINSPATIALSTRUCTURE", 4, 5), ("IFCRELAGGREGATES", 5, 4)] {
        for k in of(n) {
            if let Some(l) = storey.get(&s.arg(k, whole).id()) {
                s.arg(k, what).list().iter().for_each(|e| { inside.insert(e.id(), *l); });
            }
        }
    }
    let mut look: HashMap<u32, &'static str> = HashMap::new();
    for k in of("IFCSTYLEDITEM") {
        let mut todo: Vec<(u32, usize)> = s.arg(k, 1).list().iter().map(|x| (x.id(), 0)).collect();
        while let Some((x, deep)) = todo.pop() {
            let (n, a) = s.get(x);
            if n.starts_with("IFCSURFACESTYLESHADING") || n.starts_with("IFCSURFACESTYLERENDERING") {
                let c = s.get(a[0].id()).1.iter().skip(1).map(S::num).collect::<Vec<_>>();
                if let [r, g, b] = c[..] {
                    look.insert(s.arg(k, 0).id(), material([r, g, b], a.get(1).map_or(0., S::num)));
                }
            } else if deep < 4 {
                todo.extend(a.iter().flat_map(|v| if v.id() > 0 { vec![v.id()] } else { v.list().iter().map(S::id).collect() }).filter(|i| *i > 0).map(|i| (i, deep + 1)));
            }
        }
    }
    let mut built: HashMap<u32, Vec<Layer>> = HashMap::new();
    for k in of("IFCRELASSOCIATESMATERIAL") {
        let mut m = s.arg(k, 5).id();
        if s.get(m).0 == "IFCMATERIALLAYERSETUSAGE" {
            m = s.arg(m, 0).id();
        }
        if s.get(m).0 == "IFCMATERIALLAYERSET" {
            let layers: Vec<Layer> = s.arg(m, 0).list().iter().map(|l| Layer { material: named(&s.arg(s.arg(l.id(), 0).id(), 0).text()).into(), t: s.arg(l.id(), 1).num() * unit, role: Some(s.arg(l.id(), 3).text()).filter(|r| ["finish", "structure", "insulation", "screed", "air"].contains(&r.as_str())).unwrap_or("structure".into()) }).collect();
            s.arg(k, 4).list().iter().for_each(|e| { built.insert(e.id(), layers.clone()); });
        }
    }
    // What cuts a wall, and what stands in the cut.
    let mut cuts: HashMap<u32, Vec<u32>> = HashMap::new();
    of("IFCRELVOIDSELEMENT").into_iter().for_each(|k| cuts.entry(s.arg(k, 4).id()).or_default().push(s.arg(k, 5).id()));
    let filled: HashMap<u32, u32> = of("IFCRELFILLSELEMENT").into_iter().map(|k| (s.arg(k, 4).id(), s.arg(k, 5).id())).collect();
    // Walls first: they take their doors and windows with them.
    let mut order = keys.clone();
    order.sort_by_key(|k| !s.lines[k].0.starts_with("IFCWALL"));
    let mut hosted: std::collections::HashSet<u32> = Default::default();
    for k in order {
        let (name, a) = s.get(k);
        if hosted.contains(&k) || a.len() < 7 || !matches!(a[0], S::Text(_)) || s.get(a[6].id()).0 != "IFCPRODUCTDEFINITIONSHAPE" || name == "IFCOPENINGELEMENT" || name == "IFCANNOTATION" {
            continue;
        }
        let pose = s.local(a[5].id(), 0);
        let (mut body, mut towers): (Body, Vec<Option<Tower>>) = (Body::new(), vec![]);
        for r in s.arg(a[6].id(), 2).list() {
            if !matches!(s.arg(r.id(), 1).text().as_str(), "Body" | "Facetation" | "Tessellation" | "") {
                continue;
            }
            for i in s.arg(r.id(), 3).list() {
                let mut t = vec![];
                s.body(i.id(), &pose, &mut t, &mut towers, 0);
                body.entry(look.get(&i.id()).copied().unwrap_or("concrete").into()).or_default().extend(t);
            }
        }
        body.retain(|_, t| !t.is_empty());
        let mut all = Mesh { tris: body, edges: vec![] };
        let Some((lo, hi)) = all.bounds() else { continue };
        if [lo, hi].iter().flatten().any(|v| !v.is_finite() || v.abs() > 1e8) {
            continue;
        }
        let level = inside.get(&k).copied().unwrap_or_else(|| d.levels.iter().rev().find(|l| l.z <= lo[2] + 300.).unwrap_or(&d.levels[0]).id);
        let z = d.level_z(level);
        let label = a[2].text();
        let mut p = Map::new();
        if !label.is_empty() {
            p.insert("mark".into(), label.clone().into());
        }
        let mut inside_it: Vec<(u32, [f64; 3], [f64; 3])> = vec![];
        let tower = match &towers[..] {
            _ if name.starts_with("IFCWALL") => {
                // The boxes of the openings; a wall with any other hole stays the shape it is.
                let boxes: Vec<_> = cuts.get(&k).into_iter().flatten().map(|o| {
                    let (mut t, a) = (vec![], s.get(*o).1);
                    let pose = s.local(a.get(5)?.id(), 0);
                    for r in s.arg(a.get(6)?.id(), 2).list() {
                        s.arg(r.id(), 3).list().iter().for_each(|i| s.body(i.id(), &pose, &mut t, &mut vec![], 0));
                    }
                    let m = Mesh { tris: [("air".to_string(), t)].into(), edges: vec![] };
                    let (lo, hi) = m.bounds()?;
                    Some((*o, lo, hi, m))
                }).collect();
                block(&all).filter(|_| boxes.iter().all(Option::is_some)).and_then(|(t, gone)| {
                    let (m, n, thick) = wall_line(&t.0)?;
                    let u = (n - m).unit();
                    let mut holes = 0.;
                    for (o, lo, hi, m2) in boxes.into_iter().flatten() {
                        // Along the wall, whatever way it runs.
                        let (from, to) = m2.all().flatten().map(|v| (p2(v[0], v[1]) - m).dot(u)).fold((f64::MAX, f64::MIN), |r, v| (r.0.min(v), r.1.max(v)));
                        let (from, to) = (from.max(0.), to.min((n - m).len()));
                        let (z0, z1) = (lo[2].max(t.2), hi[2].min(t.2 + t.3));
                        if to - from < 1. || z1 - z0 < 1. {
                            return None;
                        }
                        holes += (to - from) * (z1 - z0) * thick;
                        inside_it.push((o, [from, to, 0.], [z0, z1, 0.]));
                    }
                    let whole = area(&t.0) * t.3;
                    (gone.abs() < whole * 0.005 || (gone - holes).abs() < whole * 0.01).then_some(t)
                })
            }
            [Some(t)] => Some(t.clone()),
            _ => None,
        };
        let mut holes: Vec<Elem> = vec![];
        let mat = all.tris.keys().next().cloned().unwrap_or_default();
        let mut e = Elem { level, ..Default::default() };
        let mut set = |k: &str, v: Value| drop(p.insert(k.into(), v));
        let kind = name.trim_end_matches("STANDARDCASE").trim_end_matches("ELEMENTEDCASE");
        match (kind, tower) {
            ("IFCSPACE", t) => {
                e.cat = "room".into();
                e.path = t.map_or_else(|| vec![p2(lo[0], lo[1]), p2(hi[0], lo[1]), p2(hi[0], hi[1]), p2(lo[0], hi[1])], |t| t.0);
                set("name", a.get(7).map_or(String::new(), S::text).into());
                set("number", label.into());
                set("height", (hi[2] - lo[2]).into());
            }
            ("IFCWALL", Some((o, h, b, ht))) if h.is_empty() && wall_line(&o).is_some() => {
                let (mut m, mut n, t) = wall_line(&o).unwrap();
                let (first, long) = (m, (n - m).len());
                let told = built.get(&k).filter(|l| (l.iter().map(|l| l.t).sum::<f64>() - t).abs() < 2.);
                // The first layer lies outside: on the left of the line.
                if let Some(first) = told.and_then(|l| all.tris.get(&l[0].material)).filter(|_| all.tris.len() > 1) {
                    let at = first.iter().flatten().fold(p2(0., 0.), |p, v| p + p2(v[0], v[1])) * (1. / (first.len() * 3) as f64);
                    if (n - m).cross(at - m) < 0. {
                        std::mem::swap(&mut m, &mut n);
                    }
                }
                let left = (n - m).unit().left();
                let t0 = t;
                // Every material is one layer, the outside on the left of the line.
                let mut layers: Vec<(f64, Layer)> = all.tris.iter().map(|(name, t)| {
                    let part = Mesh { tris: [(name.clone(), t.clone())].into(), edges: vec![] };
                    let at = t.iter().flatten().map(|v| p2(v[0], v[1]).dot(left)).fold((f64::MAX, f64::MIN), |r, v| (r.0.min(v), r.1.max(v)));
                    (-(at.0 + at.1), Layer { material: name.clone(), t: (part.volume().abs() / all.volume().abs() * t0 * 2.).round() / 2., role: "structure".into() })
                }).collect();
                layers.sort_by(|a, b| a.0.total_cmp(&b.0));
                let mut layers: Vec<Layer> = layers.into_iter().map(|l| l.1).collect();
                if let Some(l) = told {
                    layers = l.clone();
                } else if layers.len() == 1 || (layers.iter().map(|l| l.t).sum::<f64>() - t).abs() > 2. {
                    layers = vec![Layer { material: mat.clone(), t, role: "structure".into() }];
                }
                let ty = format!("i-wall-{t:.0}-{}", layers.iter().map(|l| format!("{}{:.0}", l.material, l.t)).collect::<Vec<_>>().join("-"));
                if d.ty(&ty).is_none() {
                    d.types.push(EType { id: ty.clone(), cat: "wall".into(), name: format!("{} {t:.0}", if label.is_empty() { "Wall" } else { &label }), layers, p: Map::new() });
                }
                (e.cat, e.ty, e.path) = ("wall".into(), ty, vec![m, n]);
                set("height", ht.into());
                set("offset", (b - z).into());
                for (o, along, up) in &inside_it {
                    let w = along[1] - along[0];
                    let at = (along[0] + along[1]) / 2.;
                    let at = if m.dist(first) < 1. { at } else { long - at };
                    let fill = filled.get(o).copied();
                    let (cat, ty) = match fill.map_or("", |f| s.get(f).0.trim_end_matches("STANDARDCASE")) {
                        "IFCDOOR" => ("door", if w < 1300. { "d-single" } else { "d-double" }),
                        "IFCWINDOW" => ("window", if w < 1300. { "n-fixed" } else { "n-double" }),
                        "" => ("opening", "o-plain"),
                        // Something else stands in it and stays what it is.
                        _ => ("opening", "o-plain"),
                    };
                    if cat != "opening" {
                        hosted.extend(fill);
                    }
                    let mut p: Map<String, Value> = [("at", at), ("width", w), ("height", up[1] - up[0]), ("sill", up[0] - b)].into_iter().map(|(k, v)| (k.to_string(), ((v * 10.).round() / 10.).into())).collect();
                    if let Some(l) = fill.map(|f| s.arg(f, 2).text()).filter(|l| !l.is_empty()) {
                        p.insert("mark".into(), l.into());
                    }
                    holes.push(Elem { cat: cat.into(), ty: ty.into(), level, p, ..Default::default() });
                }
            }
            ("IFCSLAB" | "IFCROOF", Some((o, h, b, t))) => {
                let ty = format!("i-floor-{t:.0}-{mat}");
                if d.ty(&ty).is_none() {
                    d.types.push(EType { id: ty.clone(), cat: "floor".into(), name: format!("{} {t:.0}", if label.is_empty() { "Slab" } else { &label }), layers: vec![Layer { material: mat, t, role: "structure".into() }], p: Map::new() });
                }
                (e.cat, e.ty, e.path, e.holes) = ("floor".into(), ty, o, h);
                set("offset", (b + t - z).into());
            }
            ("IFCCOLUMN", Some((o, _, b, h))) if o.len() == 4 || o.len() == 24 => {
                let u = (o[1] - o[0]).unit();
                (e.cat, e.ty, e.path) = ("column".into(), if o.len() == 24 { "k-round" } else { "k-rc" }.into(), vec![centroid(&o)]);
                let r = o[0].dist(centroid(&o)) * 2.;
                set("width", if o.len() == 24 { r } else { o[0].dist(o[1]) }.into());
                set("depth", if o.len() == 24 { r } else { o[1].dist(o[2]) }.into());
                set("rot", if o.len() == 24 { 0. } else { u.y.atan2(u.x).to_degrees() }.into());
                set("height", h.into());
                set("offset", (b - z).into());
                set("material", mat.into());
            }
            _ => {
                e.cat = "solid".into();
                e.path = vec![p2((lo[0] + hi[0]) / 2., (lo[1] + hi[1]) / 2.)];
                let o = e.path[0];
                all.map(|p| [p[0] - o.x, p[1] - o.y, p[2] - z]);
                set("tris", all.tris.iter().map(|(m, t)| (m.clone(), Value::from(t.iter().flatten().flatten().map(|v| (v * 10.).round() / 10.).collect::<Vec<f64>>()))).collect::<Map<_, _>>().into());
                set("of", kind.trim_start_matches("IFC").to_lowercase().into());
            }
        }
        e.p = p;
        let id = d.add(e);
        for h in holes {
            d.add(Elem { host: Some(id), ..h });
        }
    }
    if d.elems.is_empty() {
        return Err("the file has no shapes that can be read".into());
    }
    d.sort_levels();
    Ok(d)
}

// ───────────── DXF

/// Reads the lines of a DXF drawing onto a level, as detail lines or, for one layer, as walls.
/// `unit`: millimetres of one unit, 0 takes what the file says.
pub fn dxf(d: &mut Doc, text: &str, level: Id, unit: f64, walls: &str) -> Result<Vec<Id>, String> {
    let l: Vec<&str> = text.lines().map(str::trim).collect();
    let pairs: Vec<(i32, &str)> = l.chunks_exact(2).filter_map(|p| Some((p[0].parse().ok()?, p[1]))).collect();
    let from = pairs.iter().position(|p| *p == (2, "ENTITIES")).ok_or("this is not a DXF drawing")?;
    let said = pairs.iter().position(|p| *p == (9, "$INSUNITS")).and_then(|i| pairs.get(i + 1)).and_then(|p| p.1.parse::<i32>().ok());
    let k = if unit > 0.0 { unit } else { match said { Some(1) => 25.4, Some(2) => 304.8, Some(5) => 10.0, Some(6) => 1000.0, _ => 1.0 } };
    let mut made = vec![];
    let mut parts: Vec<(&str, Vec<(i32, &str)>)> = vec![];
    for p in &pairs[from + 1..] {
        if p.0 == 0 {
            if p.1 == "ENDSEC" {
                break;
            }
            parts.push((p.1, vec![]));
        } else if let Some(x) = parts.last_mut() {
            x.1.push(*p);
        }
    }
    let mut poly: Option<(String, bool, Vec<P2>)> = None;
    let mut put = |d: &mut Doc, layer: &str, pts: Vec<P2>, text: &str| {
        let pts: Vec<P2> = pts.into_iter().map(|p| p * k).filter(|p| p.x.abs() < 1e8 && p.y.abs() < 1e8).collect();
        if pts.is_empty() {
            return;
        }
        if text.is_empty() && !walls.is_empty() && layer.eq_ignore_ascii_case(walls) {
            for s in pts.windows(2).filter(|s| s[0].dist(s[1]) > 50.) {
                made.push(d.add(Elem { cat: "wall".into(), ty: "w-core".into(), level, path: s.to_vec(), ..Default::default() }));
            }
        } else if !text.is_empty() || pts.len() > 1 {
            let p = json!({"kind": if text.is_empty() { "line" } else { "text" }, "text": text, "layer": layer});
            made.push(d.add(Elem { cat: "note".into(), level, path: pts, p: p.as_object().unwrap().clone(), ..Default::default() }));
        }
    };
    for (n, v) in &parts {
        let g = |c: i32| v.iter().find(|p| p.0 == c).and_then(|p| p.1.parse::<f64>().ok()).unwrap_or(0.0);
        let layer = v.iter().find(|p| p.0 == 8).map_or("", |p| p.1);
        let round = |t0: f64, t1: f64| {
            let t1 = if t1 <= t0 { t1 + 360. } else { t1 };
            let m = ((t1 - t0) / 12.).ceil().max(2.) as usize;
            (0..=m).map(|i| p2(g(10), g(20)) + p2(g(40), 0.).rotated((t0 + (t1 - t0) * i as f64 / m as f64).to_radians())).collect::<Vec<_>>()
        };
        match *n {
            "LINE" => put(d, layer, vec![p2(g(10), g(20)), p2(g(11), g(21))], ""),
            "CIRCLE" => put(d, layer, round(0., 360.), ""),
            "ARC" => put(d, layer, round(g(50), g(51)), ""),
            "LWPOLYLINE" => {
                let xs = v.iter().filter(|p| p.0 == 10).filter_map(|p| p.1.parse::<f64>().ok());
                let ys = v.iter().filter(|p| p.0 == 20).filter_map(|p| p.1.parse::<f64>().ok());
                let mut pts: Vec<P2> = xs.zip(ys).map(|(x, y)| p2(x, y)).collect();
                if g(70) as i32 & 1 == 1 && !pts.is_empty() {
                    pts.push(pts[0]);
                }
                put(d, layer, pts, "");
            }
            "POLYLINE" => poly = Some((layer.into(), g(70) as i32 & 1 == 1, vec![])),
            "VERTEX" => {
                if let Some(p) = &mut poly {
                    p.2.push(p2(g(10), g(20)));
                }
            }
            "SEQEND" => {
                if let Some((layer, closed, mut pts)) = poly.take() {
                    if closed && !pts.is_empty() {
                        pts.push(pts[0]);
                    }
                    put(d, &layer, pts, "");
                }
            }
            "TEXT" | "MTEXT" => {
                let t = v.iter().find(|p| p.0 == 1).map_or("", |p| p.1);
                let mut out = String::new();
                let mut rest = t;
                while let Some(i) = rest.find("\\U+") {
                    out += &rest[..i];
                    out.extend(rest.get(i + 3..i + 7).and_then(|h| u32::from_str_radix(h, 16).ok()).and_then(char::from_u32));
                    rest = rest.get(i + 7..).unwrap_or("");
                }
                put(d, layer, vec![p2(g(10), g(20))], &(out + rest).replace("\\P", "\n"));
            }
            _ => {}
        }
    }
    if made.is_empty() { Err("the drawing has no lines that can be read".into()) } else { Ok(made) }
}
