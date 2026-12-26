//! A drawing as paths for a machine (G-code): engraving, laser, plasma or knife.
use crate::exchange::simple;
use crate::geom::*;
use crate::model::*;
use serde::Deserialize;
use std::fmt::Write;

#[derive(Clone, Debug, Deserialize)]
#[serde(default)]
pub struct Job {
    /// Millimetres a minute, while cutting and going down.
    pub feed: f64,
    pub plunge: f64,
    /// Height for moving between paths, and how deep to cut in all and at once, in mm.
    pub safe: f64,
    pub depth: f64,
    pub step: f64,
    /// Turns of the tool, or the strength of the laser.
    pub power: f64,
    /// Switches a laser (M3/M5) instead of moving up and down.
    pub laser: bool,
    /// Inner paths before the ones around them.
    pub inside_first: bool,
}
impl Default for Job {
    fn default() -> Self {
        Job { feed: 600.0, plunge: 200.0, safe: 5.0, depth: 1.0, step: 1.0, power: 10_000.0, laser: false, inside_first: true }
    }
}
fn n(v: f64) -> String {
    let t = format!("{:.4}", v);
    let t = t.trim_end_matches('0').trim_end_matches('.');
    if t == "-0" || t.is_empty() { "0".into() } else { t.into() }
}

/// Printed layers only; words and fills are not cut. In millimetres, wherever the drawing lies.
pub fn gcode(doc: &Doc, only: &[u32], job: &Job) -> String {
    let mm = doc.unit_mm();
    let mut parts = vec![];
    for e in &doc.entities {
        let l = doc.layer(&e.layer);
        if doc.visible(e) && l.is_none_or(|l| l.print && !l.construction) && (only.is_empty() || only.contains(&e.id)) { simple(doc, e, 0, &mut parts) }
    }
    let curves: Vec<Curve> = parts.iter().filter(|e| !matches!(e.shape, Shape::Text(_) | Shape::Solid { .. } | Shape::Point { .. })).flat_map(|e| e.shape.curves()).collect();
    let mut paths = chains(curves, 1e-4 / mm);
    // Next the nearest start; closed paths inside others come first, so that nothing falls out early.
    let size = |p: &[Curve]| { let mut b = Bounds::default(); p.iter().for_each(|c| b.join(&c.bounds())); b };
    let boxes: Vec<Bounds> = paths.iter().map(|p| size(&p.0)).collect();
    let level: Vec<usize> = boxes.iter().enumerate().map(|(i, b)| if job.inside_first { boxes.iter().enumerate().filter(|(k, o)| *k != i && paths[*k].1 && b.min.0 > o.min.0 && b.min.1 > o.min.1 && b.max.0 < o.max.0 && b.max.1 < o.max.1).count() } else { 0 }).collect();
    let mut left: Vec<usize> = (0..paths.len()).collect();
    let mut order = vec![];
    let mut at = P(0.0, 0.0);
    while !left.is_empty() {
        let deep = left.iter().map(|i| level[*i]).max().unwrap_or(0);
        let (k, flip) = left.iter().enumerate().filter(|(_, i)| level[**i] == deep).flat_map(|(k, i)| { let p = &paths[*i]; let (a, b) = (p.0[0].start(), p.0[p.0.len() - 1].end()); [(k, false, a.dist(at)), (k, true, if p.1 { f64::MAX } else { b.dist(at) })] }).min_by(|a, b| a.2.total_cmp(&b.2)).map_or((0, false), |b| (b.0, b.1));
        let i = left.remove(k);
        if flip { paths[i].0 = paths[i].0.iter().rev().map(Curve::reversed).collect() }
        at = paths[i].0[paths[i].0.len() - 1].end();
        order.push(i);
    }
    let mut o = String::from("(MyDraftCAD)\nG21 G90 G17 G94\n");
    if !job.laser { let _ = write!(o, "G0 Z{}\nM3 S{}\n", n(job.safe), n(job.power)); }
    let passes = if job.laser { 1 } else { (job.depth / job.step.max(1e-3)).ceil().clamp(1.0, 1000.0) as usize };
    for i in order {
        let (path, closed) = &paths[i];
        let a = path[0].start() * mm;
        let _ = writeln!(o, "G0 X{} Y{}", n(a.0), n(a.1));
        for pass in 1..=passes {
            let back = pass % 2 == 0 && !closed;
            if job.laser { let _ = writeln!(o, "M3 S{}", n(job.power)); } else { let _ = writeln!(o, "G1 Z{} F{}", n(-(job.depth * pass as f64 / passes as f64)), n(job.plunge)); }
            let run: Vec<Curve> = if back { path.iter().rev().map(Curve::reversed).collect() } else { path.clone() };
            let _ = writeln!(o, "G1 F{}", n(job.feed));
            for c in &run {
                match c {
                    Curve::Arc(c, r, s, w) => {
                        // Half turns at most: a full circle has no end of its own.
                        let k = (w.abs() / 3.2).ceil().max(1.0);
                        for j in 0..k as usize {
                            let (p, q) = (*c + P::polar(*r, s + w * j as f64 / k), *c + P::polar(*r, s + w * (j as f64 + 1.0) / k));
                            let (q, d) = (q * mm, (*c - p) * mm);
                            let _ = writeln!(o, "{} X{} Y{} I{} J{}", if *w > 0.0 { "G3" } else { "G2" }, n(q.0), n(q.1), n(d.0), n(d.1));
                        }
                    }
                    _ => for q in c.flat(0.01 / mm).into_iter().skip(1) { let q = q * mm; let _ = writeln!(o, "G1 X{} Y{}", n(q.0), n(q.1)); },
                }
            }
        }
        let _ = if job.laser { writeln!(o, "M5") } else { writeln!(o, "G0 Z{}", n(job.safe)) };
    }
    o.push_str("M5\nG0 X0 Y0\nM2\n");
    o
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::Session;

    #[test]
    fn a_machine_gets_its_paths() {
        let mut s = Session::default();
        s.script("rec;0,0;40,30;k;cc;radius=5;20,15;k;li;50,0;60,0;60,10\n\n").unwrap();
        let g = gcode(&s.doc, &[], &Job { depth: 2.0, step: 1.0, ..Job::default() });
        let first = |t: &str| g.find(t).unwrap_or_else(|| panic!("no {t} in {g}"));
        assert!(first("G3") < first("X40 Y30"), "the hole is cut before the plate");
        assert!(g.contains("G1 Z-1 F200") && g.contains("G1 Z-2 F200") && g.ends_with("M2\n"));
        assert_eq!(g.lines().filter(|l| l.starts_with("G0 Z")).count(), 4);
        let l = gcode(&s.doc, &[s.doc.entities[1].id], &Job { laser: true, ..Job::default() });
        assert!(!l.contains('Z') && !l.contains("X40") && l.contains("M3 S10000"));
    }
}
