//! Reading numbers, formulas and points as they are typed.
use crate::geom::P;
use std::collections::BTreeMap;
use std::f64::consts::{E, PI};

pub type Vars = BTreeMap<String, f64>;

struct Reader<'a> {
    s: &'a [u8],
    at: usize,
    vars: &'a Vars,
}
/// The value of a formula: + − * / ^, comparisons, && ||, ?:, brackets, functions, pi, and
/// angles as 90d (degrees), 100g (gradians) or 1.57r.
pub fn value(text: &str, vars: &Vars) -> Option<f64> {
    let t = text.trim().to_lowercase();
    let mut r = Reader { s: t.as_bytes(), at: 0, vars };
    let v = r.choice(0)?;
    r.gap();
    (r.at == r.s.len() && v.is_finite()).then_some(v)
}
impl Reader<'_> {
    fn gap(&mut self) {
        while self.s.get(self.at).is_some_and(|c| c.is_ascii_whitespace()) { self.at += 1 }
    }
    fn eat(&mut self, w: &str) -> bool {
        self.gap();
        let hit = self.s[self.at..].starts_with(w.as_bytes());
        if hit { self.at += w.len() }
        hit
    }
    fn choice(&mut self, depth: usize) -> Option<f64> {
        if depth > 60 { return None }
        let c = self.level(0, depth)?;
        if !self.eat("?") { return Some(c) }
        let a = self.choice(depth + 1)?;
        if !self.eat(":") { return None }
        let b = self.choice(depth + 1)?;
        Some(if c != 0.0 { a } else { b })
    }
    fn level(&mut self, n: usize, depth: usize) -> Option<f64> {
        const LEVELS: [&[&str]; 6] = [&["||"], &["&&"], &["==", "!="], &["<=", ">=", "<", ">"], &["+", "-"], &["*", "/"]];
        let Some(ops) = LEVELS.get(n) else { return self.power(depth) };
        let mut v = self.level(n + 1, depth)?;
        while let Some(op) = ops.iter().copied().find(|o| self.eat(o)) {
            let w = self.level(n + 1, depth)?;
            let b = |x: bool| if x { 1.0 } else { 0.0 };
            v = match op { "||" => b(v != 0.0 || w != 0.0), "&&" => b(v != 0.0 && w != 0.0), "==" => b(v == w), "!=" => b(v != w), "<=" => b(v <= w), ">=" => b(v >= w), "<" => b(v < w), ">" => b(v > w), "+" => v + w, "-" => v - w, "*" => v * w, _ => v / w };
        }
        Some(v)
    }
    fn power(&mut self, depth: usize) -> Option<f64> {
        if depth > 60 { return None }
        if self.eat("-") { return Some(-self.power(depth + 1)?) }
        if self.eat("+") { return self.power(depth + 1) }
        let v = self.atom(depth)?;
        if self.eat("^") { Some(v.powf(self.power(depth + 1)?)) } else { Some(v) }
    }
    fn word(&mut self) -> String {
        let from = self.at;
        while self.s.get(self.at).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_') { self.at += 1 }
        String::from_utf8_lossy(&self.s[from..self.at]).into_owned()
    }
    fn atom(&mut self, depth: usize) -> Option<f64> {
        self.gap();
        if self.eat("(") { let v = self.choice(depth + 1)?; return self.eat(")").then_some(v) }
        let c = *self.s.get(self.at)?;
        if c.is_ascii_digit() || c == b'.' {
            let from = self.at;
            let digits = |r: &mut Self| while r.s.get(r.at).is_some_and(u8::is_ascii_digit) { r.at += 1 };
            digits(self);
            if self.s.get(self.at) == Some(&b'.') { self.at += 1; digits(self) }
            if self.s.get(self.at) == Some(&b'e') && self.s.get(self.at + 1).is_some_and(|c| c.is_ascii_digit() || (b"+-".contains(c) && self.s.get(self.at + 2).is_some_and(u8::is_ascii_digit))) { self.at += 2; digits(self) }
            let v: f64 = std::str::from_utf8(&self.s[from..self.at]).ok()?.parse().ok()?;
            let k = match self.word().as_str() { "" | "r" | "rad" => 1.0, "d" | "deg" => PI / 180.0, "g" | "grad" => PI / 200.0, _ => return None };
            return Some(v * k);
        }
        if !(c.is_ascii_alphabetic() || c == b'_') { return None }
        let w = self.word();
        if self.eat("(") {
            let mut a = vec![];
            if !self.eat(")") {
                loop { a.push(self.choice(depth + 1)?); if self.eat(")") { break } if !self.eat(",") { return None } }
            }
            return call(&w, &a);
        }
        match w.as_str() { "pi" | "_pi" => Some(PI), "e" | "_e" => Some(E), _ => self.vars.get(&w).copied() }
    }
}
fn call(name: &str, a: &[f64]) -> Option<f64> {
    let many = match name {
        "min" => Some(a.iter().copied().fold(f64::INFINITY, f64::min)),
        "max" => Some(a.iter().copied().fold(f64::NEG_INFINITY, f64::max)),
        "sum" => Some(a.iter().sum()),
        "avg" => Some(a.iter().sum::<f64>() / a.len() as f64),
        "atan2" if a.len() == 2 => Some(a[0].atan2(a[1])),
        _ => None,
    };
    if many.is_some() { return many }
    let [x] = a else { return None };
    Some(match name { "sin" => x.sin(), "cos" => x.cos(), "tan" => x.tan(), "asin" => x.asin(), "acos" => x.acos(), "atan" => x.atan(), "sinh" => x.sinh(), "cosh" => x.cosh(), "tanh" => x.tanh(), "asinh" => x.asinh(), "acosh" => x.acosh(), "atanh" => x.atanh(), "log2" => x.log2(), "log10" | "log" => x.log10(), "ln" => x.ln(), "exp" => x.exp(), "sqrt" => x.sqrt(), "cbrt" => x.cbrt(), "sign" => if *x == 0.0 { 0.0 } else { x.signum() }, "rint" | "round" => x.round(), "floor" => x.floor(), "ceil" => x.ceil(), "abs" => x.abs(), "deg" => x.to_degrees(), "rad" => x.to_radians(), _ => return None })
}

/// The place of a mark that stands outside every bracket.
fn split<'a>(t: &'a str, mark: &str) -> Option<(&'a str, &'a str)> {
    let mut deep = 0;
    for (i, c) in t.char_indices() {
        match c { '(' => deep += 1, ')' => deep -= 1, _ => {} }
        if deep == 0 && t[i..].starts_with(mark) { return Some((&t[..i], &t[i + mark.len()..])) }
    }
    None
}
/// x,y · @x,y · x..y (from the last point) · length<angle in degrees · @length<angle
pub fn point(text: &str, last: P, vars: &Vars) -> Option<P> {
    let t = text.trim();
    let (t, from) = match t.strip_prefix('@') { Some(r) => (r, last), None => (t, P(0.0, 0.0)) };
    if let Some((x, y)) = split(t, "..") { return Some(last + P(value(x, vars)?, value(y, vars)?)) }
    if let Some((x, y)) = split(t, ",") { return Some(from + P(value(x, vars)?, value(y, vars)?)) }
    let (r, a) = split(t, "<")?;
    Some(from + P::polar(value(r, vars)?, value(a, vars)?.to_radians()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formulas_are_worked_out() {
        let mut v = Vars::new();
        v.insert("a".into(), 4.0);
        for (t, r) in [("1+2*3", 7.0), ("-2^2", -4.0), ("2^3^2", 512.0), ("sqrt(3^2 + 4^2)", 5.0), ("sin(90d)", 1.0), ("sin(pi/6)", 0.5), ("max(1, a, 3)", 4.0), ("a > 3 ? 10 : 20", 10.0), ("1.5e2", 150.0), ("(1+2)/4", 0.75)] {
            assert!((value(t, &v).unwrap() - r).abs() < 1e-12, "{t}");
        }
        for t in ["", "1+", "b", "sin()", "1/0", "(2", "3 4", &"(".repeat(500)] { assert!(value(t, &v).is_none(), "{t}") }
    }
    #[test]
    fn points_are_read() {
        let (o, v) = (P(10.0, 5.0), Vars::new());
        assert_eq!(point("1,2", o, &v), Some(P(1.0, 2.0)));
        assert_eq!(point("@1,2", o, &v), Some(P(11.0, 7.0)));
        assert_eq!(point("1..-2", o, &v), Some(P(11.0, 3.0)));
        assert_eq!(point("max(1,2),2", o, &v), Some(P(2.0, 2.0)));
        assert!(point("@10<90", o, &v).unwrap().dist(P(10.0, 15.0)) < 1e-9);
        assert!(point("line", o, &v).is_none());
    }
}
