//! Components of the user: solids whose sizes are formulas of named parameters.
use crate::geom::*;
use crate::mesh::Mesh;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Component {
    pub id: String,
    pub name: String,
    /// Name → formula. A later one may use the earlier ones.
    pub params: Vec<(String, String)>,
    pub solids: Vec<Solid>,
}

/// box, cylinder, cone, ball or prism. Every measure is a formula; `n` copies go by (dx, dy, dz),
/// `i` is the number of the copy, and `when` leaves the solid out if it is 0.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Solid {
    pub shape: String,
    pub material: String,
    pub x: String,
    pub y: String,
    pub z: String,
    pub w: String,
    pub d: String,
    pub h: String,
    pub rot: String,
    pub n: String,
    pub dx: String,
    pub dy: String,
    pub dz: String,
    pub when: String,
    /// The outline of a prism: "x,y x,y …", each a formula.
    pub outline: String,
}

pub type Values = BTreeMap<String, f64>;

/// Works out a formula: + - * / ^, brackets, < > = comparisons, and min max abs sqrt sin cos tan round floor if.
pub fn eval(text: &str, vars: &Values) -> Result<f64, String> {
    struct P<'a> {
        s: Vec<char>,
        i: usize,
        vars: &'a Values,
        deep: usize,
    }
    impl P<'_> {
        fn peek(&mut self) -> char {
            while self.s.get(self.i).is_some_and(|c| c.is_whitespace()) {
                self.i += 1;
            }
            self.s.get(self.i).copied().unwrap_or('\0')
        }
        fn eat(&mut self, c: char) -> bool {
            let y = self.peek() == c;
            self.i += usize::from(y);
            y
        }
        fn level(&mut self, l: usize) -> Result<f64, String> {
            if l == 3 {
                return self.power();
            }
            let mut a = self.level(l + 1)?;
            loop {
                let c = self.peek();
                let known = [&['<', '>', '='][..], &['+', '-'], &['*', '/']][l];
                if !known.contains(&c) {
                    return Ok(a);
                }
                self.i += 1;
                let b = self.level(l + 1)?;
                a = match c {
                    '<' => f64::from(a < b),
                    '>' => f64::from(a > b),
                    '=' => f64::from((a - b).abs() < 1e-9),
                    '+' => a + b,
                    '-' => a - b,
                    '*' => a * b,
                    _ => a / b,
                };
            }
        }
        fn power(&mut self) -> Result<f64, String> {
            if self.eat('-') {
                return Ok(-self.power()?);
            }
            let a = self.atom()?;
            if self.eat('^') { Ok(a.powf(self.power()?)) } else { Ok(a) }
        }
        fn atom(&mut self) -> Result<f64, String> {
            self.deep += 1;
            if self.deep > 2000 {
                return Err("the formula is too long".into());
            }
            if self.eat('(') {
                let v = self.level(0)?;
                return if self.eat(')') { Ok(v) } else { Err("a bracket is missing".into()) };
            }
            let c = self.peek();
            let from = self.i;
            while self.s.get(self.i).is_some_and(|c| c.is_alphanumeric() || matches!(c, '.' | '_')) {
                self.i += 1;
            }
            let word: String = self.s[from..self.i].iter().collect();
            if c.is_ascii_digit() || c == '.' {
                return word.parse().map_err(|_| format!("{word} is not a number"));
            }
            if word.is_empty() {
                return Err("the formula stops too early".into());
            }
            if !self.eat('(') {
                return self.vars.get(&word).copied().ok_or(format!("{word} is not known"));
            }
            let mut a = vec![self.level(0)?];
            while self.eat(',') {
                a.push(self.level(0)?);
            }
            if !self.eat(')') {
                return Err("a bracket is missing".into());
            }
            Ok(match (word.as_str(), &a[..]) {
                ("min", v) => v.iter().copied().fold(f64::MAX, f64::min),
                ("max", v) => v.iter().copied().fold(f64::MIN, f64::max),
                ("abs", [x]) => x.abs(),
                ("sqrt", [x]) => x.max(0.0).sqrt(),
                ("sin", [x]) => x.to_radians().sin(),
                ("cos", [x]) => x.to_radians().cos(),
                ("tan", [x]) => x.to_radians().tan(),
                ("round", [x]) => x.round(),
                ("floor", [x]) => x.floor(),
                ("if", [c, x, y]) => if *c != 0.0 { *x } else { *y },
                _ => return Err(format!("{word} is not a function of {}", a.len())),
            })
        }
    }
    let mut p = P { s: text.chars().collect(), i: 0, vars, deep: 0 };
    let v = p.level(0)?;
    if p.peek() != '\0' {
        return Err(format!("the formula is not clear at {}", p.i + 1));
    }
    if v.is_finite() { Ok(v) } else { Err("the result is not a number".into()) }
}

/// The parameters with what an element says about them.
pub fn values(c: &Component, own: &Map<String, Value>) -> Result<Values, String> {
    let mut v = Values::new();
    for (k, f) in &c.params {
        let x = match own.get(k).and_then(Value::as_f64) {
            Some(x) => x,
            None => eval(f, &v).map_err(|e| format!("{k}: {e}"))?,
        };
        v.insert(k.clone(), x);
    }
    Ok(v)
}

pub fn mesh(c: &Component, own: &Map<String, Value>) -> Result<Mesh, String> {
    let mut v = values(c, own)?;
    let mut m = Mesh::default();
    for (k, s) in c.solids.iter().enumerate() {
        let get = |f: &str, v: &Values, plain: f64| if f.trim().is_empty() { Ok(plain) } else { eval(f, v).map_err(|e| format!("{} {}: {e}", s.shape, k + 1)) };
        v.insert("i".into(), 0.0);
        let n = get(&s.n, &v, 1.0)?.round().clamp(0.0, 1000.0) as usize;
        for i in 0..n {
            v.insert("i".into(), i as f64);
            if get(&s.when, &v, 1.0)? == 0.0 {
                continue;
            }
            let g = |f: &str, plain: f64| get(f, &v, plain);
            let f = i as f64;
            let o = p2(g(&s.x, 0.)? + g(&s.dx, 0.)? * f, g(&s.y, 0.)? + g(&s.dy, 0.)? * f);
            let z = g(&s.z, 0.)? + g(&s.dz, 0.)? * f;
            let (w, d, h) = (g(&s.w, 100.)?, g(&s.d, 100.)?, g(&s.h, 100.)?);
            let rot = g(&s.rot, 0.)?.to_radians();
            if w <= 0.0 || d <= 0.0 || h <= 0.0 {
                continue;
            }
            let mat = if s.material.is_empty() { "white" } else { &s.material };
            let oval = |k: f64| circle(p2(0., 0.), 0.5, 24).iter().map(|p| o + p2(p.x * w * k, p.y * d * k).rotated(rot)).collect::<Vec<_>>();
            match s.shape.as_str() {
                "cylinder" => m.prism(mat, &oval(1.0), z, z + h),
                "cone" => {
                    let r = oval(1.0);
                    for i in 0..r.len() {
                        let (a, b) = (r[i], r[(i + 1) % r.len()]);
                        m.tri(mat, [a.x, a.y, z], [b.x, b.y, z], [o.x, o.y, z + h]);
                        m.tri(mat, [b.x, b.y, z], [a.x, a.y, z], [o.x, o.y, z]);
                        m.edge([a.x, a.y, z], [b.x, b.y, z]);
                    }
                }
                "ball" => {
                    let ring = |j: usize| {
                        let a = std::f64::consts::PI * j as f64 / 12.0;
                        (oval(a.sin()), z + h / 2.0 * (1.0 - a.cos()))
                    };
                    for j in 0..12 {
                        let ((a, za), (b, zb)) = (ring(j), ring(j + 1));
                        for i in 0..a.len() {
                            let k = (i + 1) % a.len();
                            m.quad(mat, [a[i].x, a[i].y, za], [a[k].x, a[k].y, za], [b[k].x, b[k].y, zb], [b[i].x, b[i].y, zb]);
                        }
                    }
                }
                "prism" => {
                    let mut poly = vec![];
                    for p in s.outline.split_whitespace() {
                        let (x, y) = p.split_once(',').ok_or("an outline is x,y x,y …")?;
                        poly.push(o + p2(g(x, 0.)?, g(y, 0.)?).rotated(rot));
                    }
                    if poly.len() < 3 || self_crossing(&poly) {
                        return Err("the outline of a prism is not valid".into());
                    }
                    m.prism(mat, &poly, z, z + h);
                }
                _ => m.prism(mat, &rect(o, w, d, rot), z, z + h),
            }
        }
    }
    Ok(m)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn components_follow_their_parameters() {
        let v = Values::from([("w".into(), 1200.0)]);
        for (f, want) in [("1+2*3", 7.), ("-(w-200)/2", -500.), ("if(w>1000, 2^3, 0)", 8.), ("max(1,2,min(9,5))", 5.), ("2^-1", 0.5), ("10-4-3", 3.), ("round(cos(60)*10)", 5.)] {
            assert_eq!(eval(f, &v), Ok(want), "{f}");
        }
        for f in ["", "1+", "(2", "q*2", "1/0", "2 3", "min("] {
            assert!(eval(f, &v).is_err(), "{f}");
        }
        // A shelf whose boards follow its height.
        let c: Component = serde_json::from_value(json!({"id": "c-shelf", "name": "shelf", "params": [["width", "900"], ["height", "2000"], ["boards", "floor(height/400)+1"]], "solids": [
            {"shape": "box", "material": "wood", "w": "width", "d": "300", "h": "20", "n": "boards", "dz": "(height-20)/(boards-1)"},
            {"shape": "box", "material": "wood", "x": "-width/2+10", "w": "20", "d": "300", "h": "height", "n": "2", "dx": "width-20"}]})).unwrap();
        let own = |h: f64| json!({ "height": h }).as_object().unwrap().clone();
        let boards = |h: f64| (mesh(&c, &own(h)).unwrap().volume() - 2. * 20. * 300. * h) / (900. * 300. * 20.);
        assert!((boards(2000.) - 6.).abs() < 1e-6 && (boards(1200.) - 4.).abs() < 1e-6);
        for s in ["cylinder", "cone", "ball"] {
            let c = Component { solids: vec![Solid { shape: s.into(), ..Default::default() }], ..Default::default() };
            let k = mesh(&c, &Map::new()).unwrap().volume() / 1e6;
            let want = std::f64::consts::PI * match s { "cylinder" => 0.25, "cone" => 0.25 / 3., _ => 1. / 6. };
            assert!((k / want - 1.).abs() < 0.04, "{s} {k} {want}");
        }
    }
}
