//! SyncTeX: from a line of the source to its place on the page, and back.
use flate2::read::GzDecoder;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Read;

#[derive(Clone, Copy, Debug)]
struct Node { page: usize, tag: u32, line: u32, x: f64, y: f64, w: f64, h: f64, d: f64, parent: usize, hbox: bool, leaf: bool }
#[derive(Default)]
pub struct Sync { names: HashMap<u32, String>, nodes: Vec<Node> }

const NONE: usize = usize::MAX;
impl Sync {
    pub fn open(d: &[u8]) -> Result<Sync, String> {
        let mut raw = vec![];
        if d.starts_with(&[0x1f, 0x8b]) { GzDecoder::new(d).read_to_end(&mut raw).map_err(|e| e.to_string())?; } else { raw = d.to_vec() }
        let s = String::from_utf8_lossy(&raw);
        let mut out = Sync::default();
        let (mut unit, mut mag, mut ox, mut oy) = (1.0, 1000.0, 0.0, 0.0);
        let (mut page, mut stack) = (0usize, vec![]);
        for l in s.lines() {
            let num = |p: &str| l.strip_prefix(p).and_then(|v| v.trim().parse::<f64>().ok());
            if let Some(r) = l.strip_prefix("Input:") { if let Some((t, n)) = r.split_once(':') { out.names.insert(t.parse().unwrap_or(0), n.replace('\\', "/").replace("/./", "/")); } continue }
            if let Some(v) = num("Unit:") { unit = v; continue }
            if let Some(v) = num("Magnification:") { if v > 0.0 { mag = v } continue }
            if let Some(v) = num("X Offset:") { ox = v; continue }
            if let Some(v) = num("Y Offset:") { oy = v; continue }
            let Some(c) = l.chars().next() else { continue };
            let r = &l[c.len_utf8()..];
            match c {
                '{' => { page = r.trim().parse().unwrap_or(0); stack.clear() }
                ']' | ')' => { stack.pop(); }
                '[' | '(' | 'h' | 'v' | 'x' | 'k' | 'g' | '$' | 'r' if page > 0 => {
                    let mut parts = r.split(':');
                    let (Some(link), Some(at)) = (parts.next(), parts.next()) else { continue };
                    let size = parts.next().unwrap_or("");
                    let mut link = link.split(',').filter_map(|v| v.parse::<u32>().ok());
                    let (Some(tag), Some(line)) = (link.next(), link.next()) else { continue };
                    let at: Vec<f64> = at.split(',').filter_map(|v| v.parse().ok()).collect();
                    let size: Vec<f64> = size.split(',').filter_map(|v| v.parse().ok()).collect();
                    // Scaled points → PDF points.
                    let k = unit * mag / 1000.0 / 65781.76;
                    let g = |v: &[f64], i: usize| v.get(i).copied().unwrap_or(0.0) * k;
                    let n = Node { page: page - 1, tag, line, x: g(&at, 0) + ox * k, y: g(&at, 1) + oy * k, w: g(&size, 0), h: g(&size, 1), d: g(&size, 2), parent: stack.last().copied().unwrap_or(NONE), hbox: c == '(' || c == 'h', leaf: !matches!(c, '[' | '(') };
                    out.nodes.push(n);
                    if matches!(c, '[' | '(') { stack.push(out.nodes.len() - 1) }
                }
                _ => {}
            }
        }
        if out.nodes.is_empty() { return Err("no SyncTeX data".into()) }
        Ok(out)
    }
    fn tags(&self, file: &str) -> Vec<u32> {
        let f = file.replace('\\', "/").to_lowercase();
        let score = |n: &str| { let n = n.to_lowercase(); if n == f { 3 } else if n.ends_with(&format!("/{f}")) || f.ends_with(&format!("/{n}")) { 2 } else { 0 } };
        let best = self.names.values().map(|n| score(n)).max().unwrap_or(0);
        if best == 0 { return vec![] }
        self.names.iter().filter(|(_, n)| score(n) == best).map(|(t, _)| *t).collect()
    }
    /// Boxes of a source line: page and [left, top, width, height] in points. The nearest line with something on a page.
    pub fn forward(&self, file: &str, line: u32) -> Vec<Value> {
        let tags = self.tags(file);
        let mine: Vec<&Node> = self.nodes.iter().filter(|n| tags.contains(&n.tag) && n.leaf && n.line > 0).collect();
        let Some(near) = mine.iter().map(|n| n.line).min_by_key(|l| if *l >= line { (*l - line) * 2 } else { (line - *l) * 2 + 1 }) else { return vec![] };
        let mut out: Vec<(usize, [f64; 4])> = vec![];
        for n in mine.iter().filter(|n| n.line == near) {
            let mut p = n.parent;
            while p != NONE && !(self.nodes[p].hbox && self.nodes[p].h + self.nodes[p].d > 0.1) { p = self.nodes[p].parent }
            let b = if p != NONE { &self.nodes[p] } else { n };
            let r = (b.page, [b.x, b.y - b.h, b.w.max(4.0), (b.h + b.d).max(6.0)]);
            if !out.iter().any(|o| o.0 == r.0 && o.1.iter().zip(&r.1).all(|(a, c)| (a - c).abs() < 0.5)) { out.push(r) }
        }
        // A box that holds the others says nothing more.
        let first = out.first().map(|o| o.0);
        out.retain(|o| Some(o.0) == first);
        out.truncate(12);
        out.into_iter().map(|(p, b)| json!({ "page": p, "box": b })).collect()
    }
    /// The source of a place on a page (points from the top left corner).
    pub fn back(&self, page: usize, x: f64, y: f64) -> Option<Value> {
        let on: Vec<(usize, &Node)> = self.nodes.iter().enumerate().filter(|n| n.1.page == page).collect();
        let inside = |n: &Node| x >= n.x - 1.0 && x <= n.x + n.w + 1.0 && y >= n.y - n.h - 1.0 && y <= n.y + n.d + 1.0;
        let area = |n: &Node| n.w * (n.h + n.d);
        let far = |n: &Node| { let dx = (n.x - x).max(0.0).max(x - n.x - n.w); let dy = (n.y - n.h - y).max(0.0).max(y - n.y - n.d); dx.hypot(dy * 3.0) };
        let boxes = || on.iter().filter(|n| n.1.hbox && n.1.w > 0.5 && n.1.h + n.1.d > 0.5);
        let (id, b) = boxes().filter(|n| inside(n.1)).min_by(|a, b| area(a.1).total_cmp(&area(b.1))).or_else(|| boxes().min_by(|a, b| far(a.1).total_cmp(&far(b.1))))?;
        let kid = on.iter().filter(|n| n.1.parent == *id && n.1.leaf && n.1.line > 0).min_by(|a, b| { let d = |n: &Node| if n.x <= x { x - n.x } else { (n.x - x) * 1.5 }; d(a.1).total_cmp(&d(b.1)) }).map_or(*b, |k| k.1);
        let name = self.names.get(&kid.tag)?;
        Some(json!({ "file": name, "line": kid.line }))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn both_ways() {
        let s = "SyncTeX Version:1\nInput:1:C:\\p\\.\\main.tex\nInput:2:C:/p/ch/a.tex\nUnit:1\nMagnification:1000\nX Offset:0\nY Offset:0\nContent:\n{1\n[1,9:0,0:40000000,50000000,0\n(1,5:4736286,9472573:22609920,455111,127431\nx1,5:4736286,9472573\ng1,5:9000000,9472573\n)\n(2,3:4736286,19472573:22609920,455111,127431\nx2,3:4736286,19472573\n)\n]\n}1\n";
        let y = Sync::open(s.as_bytes()).unwrap();
        let f = y.forward("ch/a.tex", 3);
        assert_eq!(f[0]["page"], 0);
        assert!((f[0]["box"][0].as_f64().unwrap() - 72.0).abs() < 0.01);
        assert_eq!(y.forward("main.tex", 4)[0]["box"][1], f_box(&y));
        let b = y.back(0, 100.0, 295.0).unwrap();
        assert_eq!((b["file"].as_str().unwrap(), b["line"].as_u64().unwrap()), ("C:/p/ch/a.tex", 3));
        assert!(y.forward("nothing.tex", 1).is_empty());
    }
    fn f_box(y: &Sync) -> Value { y.forward("main.tex", 5)[0]["box"][1].clone() }
}
