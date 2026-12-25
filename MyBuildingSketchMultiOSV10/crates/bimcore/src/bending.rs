//! Reinforcement for the workshop: every bar with its mark, shape, cut length and weight, and nets of
//! welded wire with the sheets they are cut from.
use crate::build;
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use crate::schedule::{type_name, Table};
use std::collections::BTreeMap;

/// Steel, kg for each metre of a bar.
pub fn kilos(dia: f64) -> f64 {
    std::f64::consts::PI * (dia / 2000.0).powi(2) * 7850.0
}

/// Bars alike in one member.
#[derive(Clone, Debug, PartialEq)]
pub struct Bent {
    pub host: Id,
    pub dia: f64,
    /// Straight, with a hook at both ends (l), or a closed tie
    pub shape: &'static str,
    /// Lengths of its sides, outside, mm
    pub sides: Vec<f64>,
    /// Cut length, mm
    pub cut: f64,
    pub count: usize,
}

/// What is taken off for bends: a quarter turn around a mandrel of 4 d (6 d from 20 mm on) is shorter than its corner.
fn bend_off(dia: f64) -> f64 {
    let r = if dia < 20.0 { 2.0 } else { 3.0 } * dia;
    // Two straight pieces against the arc of the middle line.
    2.0 * (r + dia) - std::f64::consts::FRAC_PI_2 * (r + dia / 2.0)
}

/// The bars of all reinforcement as they are cut and bent.
pub fn bent(d: &Doc) -> Vec<Bent> {
    let mut out: Vec<Bent> = vec![];
    for e in d.elems.values().filter(|e| e.cat == "rebar") {
        let Some(h) = e.host.and_then(|h| d.elems.get(&h)) else { continue };
        let (dia, tie, c) = (d.num(e, "bar").clamp(6.0, 60.0), d.num(e, "tie").clamp(6.0, 40.0), d.num(e, "cover").clamp(10.0, 200.0));
        let list = build::bars(d, e);
        let long = |a: V3, b: V3| dot(sub(b, a), sub(b, a)).sqrt();
        let mut put = |b: Bent| match out.iter_mut().find(|o| o.host == b.host && o.dia == b.dia && o.shape == b.shape && (o.cut - b.cut).abs() < 5.0) {
            Some(o) => o.count += b.count,
            None => out.push(b),
        };
        if matches!(h.cat.as_str(), "column" | "beam") {
            let (w, dp) = (d.num(h, "width") - 2.0 * c + tie, d.num(h, "depth") - 2.0 * c + tie);
            // The last four pieces of every tie make one closed bar with two hooks of ten diameters.
            let ties = list.iter().filter(|b| (b.2 - tie).abs() < 0.01 && (long(b.0, b.1) - (w - tie)).abs().min((long(b.0, b.1) - (dp - tie)).abs()) < 1.0).count() / 4;
            let main: Vec<_> = list.iter().take(list.len() - ties * 4).collect();
            put(Bent { host: h.id, dia: tie, shape: "tie", sides: vec![w, dp], cut: 2.0 * (w + dp) + 20.0 * tie - 3.0 * bend_off(tie), count: ties });
            for b in main {
                let l = long(b.0, b.1);
                if h.cat == "beam" {
                    // Hooks of twelve diameters into the supports.
                    put(Bent { host: h.id, dia, shape: "l", sides: vec![l, 12.0 * dia], cut: l + 24.0 * dia - 2.0 * bend_off(dia), count: 1 });
                } else {
                    // Up into the next storey: a lap of forty diameters.
                    put(Bent { host: h.id, dia, shape: "straight", sides: vec![l + 40.0 * dia], cut: l + 40.0 * dia, count: 1 });
                }
            }
            continue;
        }
        // Nets of loose bars: pieces that run on into each other are one bar.
        let mut left: Vec<(V3, V3, f64)> = vec![];
        for b in list {
            match left.last_mut() {
                Some(l) if l.2 == b.2 && long(l.1, b.0) < 1.0 && dot(norm(sub(l.1, l.0)), norm(sub(b.1, b.0))) > 0.999 => l.1 = b.1,
                _ => left.push(b),
            }
        }
        for b in left {
            // No longer than twelve metres; laps of forty diameters between.
            let l = long(b.0, b.1);
            let n = ((l - 40.0 * b.2) / (12_000.0 - 40.0 * b.2)).ceil().max(1.0);
            let one = (l + (n - 1.0) * 40.0 * b.2) / n;
            put(Bent { host: h.id, dia: b.2, shape: "straight", sides: vec![one], cut: one, count: n as usize });
        }
    }
    out.retain(|b| b.count > 0);
    out
}

/// The bar bending schedule: mark, member, size, shape, sides, cut length, number, all of it, weight.
pub fn schedule(d: &Doc) -> Table {
    // Bars alike in members of one kind share a mark.
    let mut by: BTreeMap<(String, u32, &str, Vec<i64>), (f64, usize)> = BTreeMap::new();
    for b in bent(d) {
        let host = d.elems.get(&b.host).map_or(String::new(), |h| h.cat.clone());
        let s = by.entry((host, b.dia as u32, b.shape, b.sides.iter().map(|s| (s / 5.0).round() as i64 * 5).collect())).or_insert((b.cut, 0));
        s.1 += b.count;
    }
    let mut number: BTreeMap<String, usize> = BTreeMap::new();
    let rows = by
        .into_iter()
        .map(|((host, dia, shape, sides), (cut, n))| {
            let k = number.entry(host.clone()).or_default();
            *k += 1;
            let cut = (cut / 5.0).ceil() * 5.0;
            let mark = format!("{}{:02}", match host.as_str() { "column" => "C", "beam" => "B", "wall" => "W", "foundation" => "F", _ => "S" }, *k);
            let all = cut * n as f64 / 1000.0;
            vec![mark, host, format!("D{dia}"), shape.into(), sides.iter().map(|s| s.to_string()).collect::<Vec<_>>().join("×"), format!("{cut:.0}"), n.to_string(), format!("{all:.1}"), format!("{:.1}", all * kilos(dia as f64))]
        })
        .collect();
    Table { columns: vec!["mark", "host", "bar", "bend", "sides", "cut", "count", "length", "weight"], rows }
}

// ───────────── nets

/// The sheets of a net over a floor or slab, in plan: laid with laps, cut at the edge.
pub fn sheets(d: &Doc, e: &Elem) -> Vec<Vec<P2>> {
    let Some(h) = e.host.and_then(|h| d.elems.get(&h)).filter(|h| h.path.len() > 2) else { return vec![] };
    let (w, l, lap) = size(d, e);
    let u = (h.path[1] - h.path[0]).unit();
    let a = u.y.atan2(u.x);
    let c = d.num(e, "cover").clamp(10.0, 200.0);
    let ring: Vec<P2> = h.path.iter().map(|p| p.rotated(-a)).collect();
    let (lo, hi) = bounds(ring.iter().copied()).unwrap_or_default();
    let (lo, hi) = (lo + p2(c, c), hi - p2(c, c));
    let mut out = vec![];
    let mut y = lo.y;
    while (y == lo.y || y < hi.y - lap - 1.0) && out.len() < 4000 {
        let mut x = lo.x;
        while x == lo.x || x < hi.x - lap - 1.0 {
            let r = [p2(x, y), p2((x + l).min(hi.x), y), p2((x + l).min(hi.x), (y + w).min(hi.y)), p2(x, (y + w).min(hi.y))];
            // Those that touch the slab at all.
            if (0..5).any(|i| (0..5).any(|j| contains(&ring, r[0] + p2((r[2].x - r[0].x) * (i as f64 + 0.5) / 5.0, (r[2].y - r[0].y) * (j as f64 + 0.5) / 5.0)))) {
                out.push(r.iter().map(|p| p.rotated(a)).collect());
            }
            x += l - lap;
        }
        y += w - lap;
    }
    out
}

fn size(d: &Doc, e: &Elem) -> (f64, f64, f64) {
    let (w, l) = (d.num(e, "sheetWidth").clamp(500.0, 4000.0), d.num(e, "sheetLength").clamp(1000.0, 14_000.0));
    (w, l, d.num(e, "lap").clamp(0.0, w * 0.5))
}

/// How many sheets a net takes, how many layers it has, and the weight of its wires with the laps, kg.
pub fn fabric(d: &Doc, e: &Elem) -> (usize, usize, f64) {
    let Some(h) = e.host.and_then(|h| d.elems.get(&h)) else { return (0, 0, 0.0) };
    let (w, l, lap) = size(d, e);
    let layers = if d.text(e, "face") == "both" { 2 } else { 1 };
    let gross = 1.0 / ((1.0 - lap / w) * (1.0 - lap / l));
    let kg = build::bars(d, e).iter().map(|b| dot(sub(b.1, b.0), sub(b.1, b.0)).sqrt() / 1000.0 * kilos(b.2)).sum::<f64>() * gross;
    let n = if h.cat == "wall" {
        let (long, high) = (d.track(h).len(), d.num(h, "height"));
        (((long - lap) / (w - lap)).ceil().max(1.0) * ((high - lap) / (l - lap)).ceil().max(1.0)) as usize
    } else {
        sheets(d, e).len()
    };
    (n * layers, layers, kg)
}

pub fn fabrics(d: &Doc) -> Table {
    let mut by: BTreeMap<Vec<String>, (usize, f64)> = BTreeMap::new();
    for e in d.elems.values().filter(|e| e.cat == "fabric") {
        let host = e.host.and_then(|h| d.elems.get(&h));
        let (n, _, kg) = fabric(d, e);
        let level = host.and_then(|h| d.level(h.level)).map_or(String::new(), |l| l.name.clone());
        let s = by.entry(vec![type_name(d, e), level, host.map_or(String::new(), |h| h.cat.clone()), format!("{:.0}×{:.0}", d.num(e, "sheetWidth"), d.num(e, "sheetLength"))]).or_default();
        *s = (s.0 + n, s.1 + kg);
    }
    Table { columns: vec!["type", "level", "host", "size", "count", "weight"], rows: by.into_iter().map(|(k, (n, kg))| [k, vec![n.to_string(), format!("{kg:.0}")]].concat()).collect() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn el(cat: &str, ty: &str, path: &[P2], host: Option<Id>, p: serde_json::Value) -> Elem {
        Elem { cat: cat.into(), ty: ty.into(), level: 1, path: path.to_vec(), host, p: p.as_object().cloned().unwrap(), ..Default::default() }
    }

    #[test]
    fn bars_are_cut_and_bent() {
        let mut d = Doc::default();
        let k = d.add(el("column", "k-rc", &[p2(0., 0.)], None, json!({"width": 500, "depth": 500, "height": 3000})));
        d.add(el("rebar", "", &[], Some(k), json!({"count": 8, "bar": 22, "tie": 10, "gap": 200, "cover": 40})));
        let b = d.add(el("beam", "b-rc", &[p2(0., 0.), p2(6000., 0.)], None, json!({"width": 300, "depth": 600})));
        d.add(el("rebar", "", &[], Some(b), json!({"count": 6, "bar": 22, "tie": 10, "gap": 200, "cover": 40})));
        let l = bent(&d);
        let of = |h: Id, s: &str| l.iter().find(|b| b.host == h && b.shape == s).unwrap();
        assert!(of(k, "straight").count == 8 && (of(k, "straight").cut - 3880.).abs() < 1.);
        // Outside of the tie: 430 × 430, two hooks of 100, three corners.
        let t = of(k, "tie");
        assert!(t.count == 16 && t.sides == [430., 430.] && (t.cut - (1720. + 200. - 3. * bend_off(10.))).abs() < 1e-6, "{t:?}");
        assert!(of(b, "l").count == 6 && of(b, "tie").count >= 30);
        let s = schedule(&d);
        assert!(s.rows.len() == 4 && s.rows.iter().any(|r| r[0] == "C01"));
        // Straight bars of a wide slab are cut to twelve metres.
        let f = d.add(el("floor", "f-conc", &rect(p2(0., 0.), 20000., 8000., 0.), None, json!({})));
        d.add(el("rebar", "", &[], Some(f), json!({"bar": 13, "gap": 200})));
        assert!(bent(&d).iter().filter(|b| b.host == f).all(|b| b.cut <= 12000.));
    }

    #[test]
    fn nets_are_laid_in_sheets() {
        let mut d = Doc::default();
        let f = d.add(el("floor", "f-conc", &rect(p2(0., 0.), 11780., 6680., 0.), None, json!({})));
        let id = d.add(el("fabric", "fb-150", &[], Some(f), json!({})));
        let s = sheets(&d, &d.elems[&id]);
        // 11.7 × 6.6 m: two long, three and a rest wide.
        assert_eq!(s.len(), 6);
        let (n, layers, kg) = fabric(&d, &d.elems[&id]);
        assert!(n == 6 && layers == 1);
        // Two ways of 8 mm every 150: 5.3 kg/m², and the laps.
        let want = 2.0 * kilos(8.) / 0.15 * 11.7 * 6.6 / ((1. - 300. / 2400.) * (1. - 300. / 6000.));
        assert!((kg / want - 1.).abs() < 0.04, "{kg} {want}");
        d.elems.get_mut(&id).unwrap().p.insert("face".into(), json!("both"));
        assert_eq!(fabric(&d, &d.elems[&id]).0, 12);
    }
}
