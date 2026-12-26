//! Stroke fonts (LFF and CXF files): letters made of lines, for engraving and plotting.
use crate::geom::*;
use crate::model::*;
use std::collections::HashMap;

pub struct Font {
    letters: HashMap<char, Vec<Shape>>,
    gap: f64,
    space: f64,
    line: f64,
}
fn letter(head: &str) -> Option<char> {
    let code = head.trim_start_matches('#');
    let hex: String = code.chars().take_while(char::is_ascii_hexdigit).collect();
    if hex.len() >= 4 && hex.len() == code.len() { return u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32) }
    head.chars().next()
}
impl Font {
    pub fn read(text: &str) -> Option<Font> {
        let mut f = Font { letters: HashMap::new(), gap: 3.0, space: 6.75, line: 1.0 };
        let mut now: Option<char> = None;
        for l in text.trim_start_matches('\u{feff}').lines() {
            let l = l.trim();
            if l.is_empty() { now = None; continue }
            if let Some(c) = l.strip_prefix('#') {
                if let Some((k, v)) = c.split_once(':') { if let Ok(v) = v.trim().parse::<f64>() { match k.trim().to_lowercase().as_str() { "letterspacing" => f.gap = v, "wordspacing" => f.space = v, "linespacingfactor" => f.line = v.max(0.1), _ => {} } } }
                continue;
            }
            if let Some(h) = l.strip_prefix('[') { now = h.split(']').next().and_then(letter); if let Some(c) = now { f.letters.insert(c, vec![]); } continue }
            let Some(c) = now else { continue };
            let numbers = |t: &str| t.split(',').map(|v| v.trim().parse::<f64>().ok().filter(|v| v.is_finite())).collect::<Option<Vec<f64>>>();
            let new: Vec<Shape> = if let Some(copy) = l.strip_prefix('C').filter(|r| r.len() >= 4 && r.chars().all(|c| c.is_ascii_hexdigit())) {
                u32::from_str_radix(copy, 16).ok().and_then(char::from_u32).and_then(|c| f.letters.get(&c).cloned()).unwrap_or_default()
            } else if let Some(r) = l.strip_prefix("L ") {
                numbers(r).filter(|v| v.len() >= 4).map(|v| line(P(v[0], v[1]), P(v[2], v[3]))).into_iter().collect()
            } else if let Some((r, back)) = l.strip_prefix("AR ").map(|r| (r, true)).or_else(|| l.strip_prefix("A ").map(|r| (r, false))) {
                // From the first angle to the second; AR the other way round.
                numbers(r).filter(|v| v.len() >= 5).map(|v| { let (a, b) = (v[3].to_radians(), v[4].to_radians()); Shape::Arc { c: P(v[0], v[1]), r: v[2], from: a, sweep: if back { -norm(a - b) } else { norm(b - a) } } }).into_iter().collect()
            } else {
                let mut nodes: Vec<Node> = vec![];
                for q in l.split(';') {
                    let v: Vec<&str> = q.split(',').map(str::trim).collect();
                    let (Some(x), Some(y)) = (v.first().and_then(|v| v.parse::<f64>().ok()), v.get(1).and_then(|v| v.parse::<f64>().ok())) else { continue };
                    // The bend belongs to the way that leads here.
                    if let (Some(b), Some(last)) = (v.get(2).and_then(|v| v.strip_prefix('A')).and_then(|v| v.parse::<f64>().ok()), nodes.last_mut()) { last.bulge = b }
                    nodes.push(Node { p: P(x, y), bulge: 0.0 });
                }
                if nodes.len() > 1 { vec![Shape::Poly { nodes, closed: false }] } else { vec![] }
            };
            if let Some(v) = f.letters.get_mut(&c) { v.extend(new.into_iter().filter(Shape::sound)) }
        }
        (!f.letters.is_empty()).then_some(f)
    }
    /// The lines of a text, nine units of the font as high as its capitals; and letters the font does not have.
    pub fn write(&self, t: &Text) -> (Vec<Shape>, Vec<char>) {
        let k = t.height / 9.0;
        let (mut out, mut missing) = (vec![], vec![]);
        let turn = Map::turn(t.p, t.angle);
        let empty = Doc::default();
        for (i, l) in t.lines().iter().enumerate() {
            let mut x = 0.0;
            let mut row = vec![];
            for c in l.chars() {
                if c == ' ' { x += self.space; continue }
                let Some(g) = self.letters.get(&c) else { missing.push(c); x += self.space; continue };
                let mut b = Bounds::default();
                g.iter().for_each(|s| b.join(&s.bounds(&empty)));
                row.extend(g.iter().map(|s| s.moved(&Map::shift(P(x, 0.0)))));
                if !b.empty() { x += b.max.0.max(0.0) + self.gap }
            }
            let wide = (x - self.gap).max(0.0) * k * t.stretch;
            let from = match t.along { Along::Left => 0.0, Along::Center => -wide / 2.0, Along::Right => -wide };
            let place = Map::scale(P(0.0, 0.0), k * t.stretch, k).then(&Map::shift(t.p + P(from, t.first() - i as f64 * t.step() * self.line))).then(&turn);
            out.extend(row.iter().map(|s| s.moved(&place)));
        }
        (out, missing)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LFF: &str = "# Format: stroke font\n# LetterSpacing: 3\n# WordSpacing: 6\n\n[0041] A\n0,0;3,9;6,0\n1,3;5,3\n\n[0042] B\n0,0;0,9;3,9\n3,9;3,4.5,A-1\n\n[0061] a\nC0041\n";
    #[test]
    fn letters_become_lines() {
        let f = Font::read(LFF).unwrap();
        let (v, m) = f.write(&Text::new(P(10.0, 5.0), "Aa B?", 18.0));
        assert_eq!((v.len(), m), (6, vec!['?']));
        let mut b = Bounds::default();
        v.iter().for_each(|s| b.join(&s.bounds(&Doc::default())));
        assert!(b.min.dist(P(10.0, 5.0)) < 1e-9 && (b.max.1 - 23.0).abs() < 1e-9, "{b:?}");
        let old = Font::read("# Letterspacing: 3\n[A] 2\nL 0,0,3,9\nA 3,3,2,0,180\n").unwrap();
        assert_eq!(old.write(&Text::new(P(0.0, 0.0), "A", 9.0)).0.len(), 2);
        assert!(Font::read("hello").is_none());
    }
}
