//! Finds where a form wants to be filled in: lines to write on, empty boxes and table cells, small
//! squares and circles to tick; names them after the words beside them.

use crate::forms;
use crate::layout::{self, Line, Scene};
use crate::obj::Model;
use crate::text::r2;
use hayro::hayro_syntax::page::Page;
use serde_json::{json, Value};

type R = [f64; 4];

fn overlap(a: R, b: R) -> f64 {
    (a[2].min(b[2]) - a[0].max(b[0])).max(0.0) * (a[3].min(b[3]) - a[1].max(b[1])).max(0.0)
}

fn area(r: R) -> f64 {
    (r[2] - r[0]).max(0.0) * (r[3] - r[1]).max(0.0)
}

struct Spot {
    kind: &'static str,
    r: R,
    /// The place came from a box or cell: its label may stand above.
    boxed: bool,
}

const SQUARES: &str = "□☐▢❏❑◻⬜\u{f0a8}\u{f06f}\u{f071}";
const CIRCLES: &str = "○◯⚪❍";

fn clean(t: &str) -> String {
    let t: String = t.chars().filter(|c| !"_.…:：*□☐○◯☑✓()[]【】<>\u{f0a8}".contains(*c)).collect();
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    t.chars().take(40).collect::<String>().trim().to_string()
}

fn name_for(s: &Scene, words: &[(R, String)], lines: &[Line], spot: &Spot) -> String {
    let (cy, h) = ((spot.r[1] + spot.r[3]) / 2.0, spot.r[3] - spot.r[1]);
    let left = || words.iter().filter(|w| w.0[2] <= spot.r[0] + 4.0 && w.0[1] < cy + h * 0.3 && w.0[3] > cy - h * 0.3 && spot.r[0] - w.0[2] < 220.0).max_by(|a, b| a.0[2].total_cmp(&b.0[2])).map(|w| w.1.clone());
    let right = || words.iter().filter(|w| w.0[0] >= spot.r[2] - 4.0 && w.0[1] < cy + 2.0 && w.0[3] > cy - 2.0 && w.0[0] - spot.r[2] < 40.0).min_by(|a, b| a.0[0].total_cmp(&b.0[0])).map(|w| w.1.clone());
    let above = || words.iter().filter(|w| w.0[3] <= spot.r[1] + 4.0 && spot.r[1] - w.0[3] < 26.0 && w.0[0] < spot.r[2] && w.0[2] > spot.r[0]).max_by(|a, b| a.0[3].total_cmp(&b.0[3])).map(|w| w.1.clone());
    let within = || lines.iter().filter(|l| overlap(l.r, spot.r) > 0.0).map(|l| layout::line_text(s, l)).next();
    let got = if matches!(spot.kind, "checkbox" | "radio") { right().or_else(left) } else if spot.boxed { within().or_else(left).or_else(above) } else { left().or_else(above) };
    clean(&got.unwrap_or_default())
}

fn page_spots(s: &mut Scene) -> Vec<(Spot, String)> {
    let ids: Vec<usize> = (0..s.letters.len()).filter(|i| !s.letters[*i].hidden).collect();
    let lines = layout::lines(s, &ids, 1.1);
    let mut spots: Vec<Spot> = Vec::new();
    // Letters that are boxes to tick.
    for l in s.letters.iter().filter(|l| !l.hidden) {
        let Some(c) = l.text.chars().next() else { continue };
        let kind = if SQUARES.contains(c) {
            "checkbox"
        } else if CIRCLES.contains(c) {
            "radio"
        } else {
            continue;
        };
        let side = l.size.min(l.w.max(l.size * 0.7));
        let (cx, cy) = (l.x + l.w / 2.0, l.y - l.size * 0.36);
        spots.push(Spot { kind, r: [cx - side / 2.0, cy - side / 2.0, cx + side / 2.0, cy + side / 2.0], boxed: false });
    }
    let text_in = |r: R| s.letters.iter().any(|l| !l.hidden && !l.text.trim().is_empty() && l.text != "_" && { let (x, y) = (l.x + l.w / 2.0, l.y - l.size * 0.3); x > r[0] && x < r[2] && y > r[1] && y < r[3] });
    // Rows of underscores (or dots) to write on.
    for l in &lines {
        let mut i = 0;
        while i < l.l.len() {
            let c = s.letters[l.l[i]].text.clone();
            if c.starts_with('_') || c.starts_with('…') || c.starts_with('.') || c.starts_with('．') {
                let mut j = i;
                while j < l.l.len() && (s.letters[l.l[j]].text == c || s.letters[l.l[j]].text == " " && j + 1 < l.l.len() && s.letters[l.l[j + 1]].text == c) {
                    j += 1;
                }
                let (a, b) = (&s.letters[l.l[i]], &s.letters[l.l[j - 1]]);
                let w = b.x + b.w - a.x;
                if j - i >= 3 && w > if c.starts_with('_') { 18.0 } else { 45.0 } {
                    spots.push(Spot { kind: "text", r: [a.x, a.y - a.size * 1.05, b.x + b.w, a.y + a.size * 0.2], boxed: false });
                }
                i = j.max(i + 1);
            } else {
                i += 1;
            }
        }
    }
    // Small squares and empty boxes drawn as outlines.
    for b in &s.boxes {
        let (w, h) = (b[2] - b[0], b[3] - b[1]);
        if text_in(*b) {
            continue;
        }
        if (5.0..=20.0).contains(&w) && (w - h).abs() < w * 0.25 {
            spots.push(Spot { kind: "checkbox", r: *b, boxed: false });
        } else if w > 30.0 && (9.0..260.0).contains(&h) && w < s.w * 0.95 {
            spots.push(Spot { kind: "text", r: *b, boxed: true });
        }
    }
    // Small circles.
    for b in &s.shapes {
        let (w, h) = (b[2] - b[0], b[3] - b[1]);
        if (5.0..=18.0).contains(&w) && (w - h).abs() < 1.0 && !text_in(*b) {
            spots.push(Spot { kind: "radio", r: *b, boxed: false });
        }
    }
    // Empty cells of tables.
    for g in layout::grids(s) {
        for c in &g.cells {
            let r = [g.xs[c[1]] + 1.0, g.ys[c[0]] + 1.0, g.xs[c[1] + c[3]] - 1.0, g.ys[c[0] + c[2]] - 1.0];
            let (w, h) = (r[2] - r[0], r[3] - r[1]);
            if text_in(r) || h < 9.0 || w < 9.0 || w > s.w * 0.95 && h > s.h * 0.5 {
                continue;
            }
            let kind = if w <= 20.0 && (w - h).abs() < w * 0.25 { "checkbox" } else { "text" };
            spots.push(Spot { kind, r, boxed: true });
        }
    }
    // Lines to write on: nothing stands on them, they are no part of a table and underline no words.
    let grids: Vec<R> = layout::grids(s).iter().map(|g| [g.xs[0] - 2.0, g.ys[0] - 2.0, g.xs[g.xs.len() - 1] + 2.0, g.ys[g.ys.len() - 1] + 2.0]).collect();
    for r in s.rules.iter().filter(|r| r.flat) {
        let w = r.r[2] - r.r[0];
        if !(28.0..s.w * 0.75).contains(&w) || grids.iter().any(|g| overlap([r.r[0], r.r[1] - 0.5, r.r[2], r.r[3] + 0.5], *g) > 0.0) {
            continue;
        }
        if s.boxes.iter().any(|b| (b[1] - r.r[1]).abs() < 2.0 && b[0] < r.r[2] && b[2] > r.r[0] || (b[3] - r.r[1]).abs() < 2.0 && b[0] < r.r[2] && b[2] > r.r[0]) {
            continue;
        }
        // Writing starts where the words beside it end.
        let mut x0 = r.r[0];
        for l in lines.iter().filter(|l| l.y < r.r[1] + 3.0 && l.y > r.r[1] - 12.0 && l.r[0] < r.r[2]) {
            x0 = x0.max(l.r[2] + 3.0);
        }
        let box_ = [x0, r.r[1] - 15.0, r.r[2], r.r[1] - 0.5];
        // A rule under a heading or across a column has a label before it, or it is none.
        let near = lines.iter().any(|l| l.r[0] < r.r[0] + 2.0 && l.r[2] > r.r[0] - 60.0 && (l.y - r.r[1]).abs() < 9.0);
        if box_[2] - box_[0] >= 28.0 && near && !text_in(box_) {
            spots.push(Spot { kind: "text", r: box_, boxed: false });
        }
    }
    // One place once: the smaller of two that lie over each other.
    spots.sort_by(|a, b| area(a.r).total_cmp(&area(b.r)));
    let mut kept: Vec<Spot> = Vec::new();
    for p in spots {
        if !kept.iter().any(|k| overlap(k.r, p.r) > area(k.r) * 0.3) {
            kept.push(p);
        }
    }
    // Row by row: places whose tops are close are in one row.
    kept.sort_by(|a, b| ((a.r[1] / 6.0).round() as i64).cmp(&((b.r[1] / 6.0).round() as i64)).then(a.r[0].total_cmp(&b.r[0])));
    let words: Vec<(R, String)> = lines.iter().map(|l| (l.r, layout::line_text(s, l))).filter(|w| !clean(&w.1).is_empty()).collect();
    // Words divided where boxes stand among them.
    let mut parts: Vec<(R, String)> = Vec::new();
    for (l, w) in lines.iter().zip(lines.iter().map(|l| layout::line_text(s, l))) {
        let cuts = l.l.iter().any(|&i| s.letters[i].text.chars().next().is_some_and(|c| SQUARES.contains(c) || CIRCLES.contains(c) || c == '_'));
        if !cuts {
            parts.push((l.r, w));
            continue;
        }
        let mut cur: Vec<usize> = Vec::new();
        let flush = |cur: &mut Vec<usize>, parts: &mut Vec<(R, String)>| {
            if let (Some(a), Some(b)) = (cur.first(), cur.last()) {
                let t: String = cur.iter().map(|&i| s.letters[i].text.as_str()).collect();
                if !t.trim().is_empty() {
                    let (a, b) = (&s.letters[*a], &s.letters[*b]);
                    parts.push(([a.x, l.r[1], b.x + b.w, l.r[3]], t));
                }
            }
            cur.clear();
        };
        for &i in &l.l {
            if s.letters[i].text.chars().next().is_some_and(|c| SQUARES.contains(c) || CIRCLES.contains(c) || c == '_') {
                flush(&mut cur, &mut parts);
            } else {
                cur.push(i);
            }
        }
        flush(&mut cur, &mut parts);
    }
    let words = if parts.is_empty() { words } else { parts };
    kept.into_iter().map(|p| { let n = name_for(s, &words, &lines, &p); (p, n) }).collect()
}

/// `pdf.detectFields { id, pages? }`: the places found, as `addField` takes them; those that have a field
/// already are left out.
pub fn find<'a>(m: &Model, page_of: &dyn Fn(usize) -> Option<&'a Page<'a>>, pages: &[usize]) -> Vec<Value> {
    let have = forms::read(m);
    let mut used: std::collections::HashSet<String> = have.iter().filter_map(|f| f["name"].as_str().map(String::from)).collect();
    let cache = hayro::hayro_interpret::InterpreterCache::new();
    let mut out = Vec::new();
    for &p in pages {
        let Some(page) = page_of(p) else { continue };
        let mut s = layout::scan_with(page, false, &cache);
        let taken: Vec<R> = have
            .iter()
            .flat_map(|f| f["widgets"].as_array().cloned().unwrap_or_default())
            .filter(|w| w["page"] == p)
            .filter_map(|w| {
                let r: Vec<f64> = w["rect"].as_array()?.iter().filter_map(|x| x.as_f64()).collect();
                (r.len() == 4).then(|| [r[0], r[1], r[0] + r[2], r[1] + r[3]])
            })
            .collect();
        let mut group: Option<(String, f64, usize)> = None;
        for (spot, label) in page_spots(&mut s) {
            if taken.iter().any(|t| overlap(*t, spot.r) > area(spot.r) * 0.2) {
                continue;
            }
            let base = if label.is_empty() {
                match spot.kind {
                    "text" => "Text".to_string(),
                    "radio" => "Choice".into(),
                    _ => "Check".into(),
                }
            } else {
                label.clone()
            };
            let mut unique = |b: &str| {
                let b = b.replace('.', " ");
                let nm = if used.contains(&b) { (2..).map(|i| format!("{b} {i}")).find(|c| !used.contains(c)).unwrap_or(b) } else { b };
                used.insert(nm.clone());
                nm
            };
            let r = [r2(spot.r[0]), r2(spot.r[1]), r2(spot.r[2] - spot.r[0]), r2(spot.r[3] - spot.r[1])];
            let mut v = json!({ "type": spot.kind, "page": p, "rect": r, "tooltip": label });
            if spot.kind == "radio" {
                // Circles on one line are one choice.
                let y = (spot.r[1] + spot.r[3]) / 2.0;
                let (nm, k) = match group.take().filter(|g| (g.1 - y).abs() < 5.0) {
                    Some((nm, _, k)) => (nm, k + 1),
                    None => (unique("Choice"), 1),
                };
                v["name"] = json!(nm);
                v["exportValue"] = json!(if label.is_empty() { format!("Choice{k}") } else { label });
                group = Some((nm, y, k));
            } else {
                v["name"] = json!(unique(&base));
                if spot.kind == "text" {
                    v["border"] = Value::Null;
                    v["fill"] = Value::Null;
                    v["multiline"] = json!(r[3] > 34.0);
                }
            }
            out.push(v);
        }
    }
    out
}
