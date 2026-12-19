//! The adjust values of preset shapes: the binary drawing records measure them on a 21600 × 21600 box, the shapes of
//! the app (DrawingML presets) mostly in 1/100,000 of the shape's shorter side.

use std::collections::BTreeMap;

const BOX: f64 = 21600.0;
const PART: f64 = 100_000.0;

/// How a binary value becomes ours.
#[derive(Clone, Copy)]
enum Rule {
    /// The same part of the box.
    Same,
    /// A width (height) as a part of the shorter side.
    Wide,
    High,
    /// The same, measured from the far side.
    FarWide,
    FarHigh,
    /// The same part, measured from the far side.
    Far,
    /// The distance to the edge of a shaft: ours is how thick the shaft is.
    Shaft,
    /// A position: ours is measured from the middle.
    Middle,
    /// The distance of a star's inner points from the edge: ours from the middle.
    Star,
    /// The mouth of the face.
    Smile,
}
use Rule::*;

impl Rule {
    fn ours(self, v: f64, w: f64, h: f64) -> f64 {
        let ss = w.min(h).max(0.01);
        let p = v / BOX * PART;
        match self {
            Same => p,
            Wide => p * w / ss,
            High => p * h / ss,
            FarWide => (PART - p) * w / ss,
            FarHigh => (PART - p) * h / ss,
            Far => PART - p,
            Shaft => PART - 2.0 * p,
            Middle => p - PART / 2.0,
            Star => PART / 2.0 - p,
            Smile => (v - 16515.0) / BOX * PART,
        }
    }
    fn binary(self, v: f64, w: f64, h: f64) -> f64 {
        let ss = w.min(h).max(0.01);
        let part = |p: f64| p * BOX / PART;
        match self {
            Same => part(v),
            Wide => part(v * ss / w.max(0.01)),
            High => part(v * ss / h.max(0.01)),
            FarWide => part(PART - v * ss / w.max(0.01)),
            FarHigh => part(PART - v * ss / h.max(0.01)),
            Far => part(PART - v),
            Shaft => part((PART - v) / 2.0),
            Middle => part(v + PART / 2.0),
            Star => part(PART / 2.0 - v),
            Smile => part(v) + 16515.0,
        }
    }
}

/// One adjust value: its name, the rule and what the records mean when they do not give it.
type Value = (&'static str, Rule, f64);

/// The values of a shape type, in the records' order.
fn values(spt: u16) -> &'static [Value] {
    match spt {
        2 | 10 | 11 | 21 | 84 => match spt {
            2 => &[("adj", Same, 3600.0)],
            10 => &[("adj", Same, 6326.0)],
            11 => &[("adj", Same, 5400.0)],
            21 => &[("adj", Same, 3600.0)],
            _ => &[("adj", Same, 2700.0)],
        },
        5 => &[("adj", Same, 10800.0)],
        7..=9 => &[("adj", Wide, 5400.0)],
        13 => &[("adj2", FarWide, 16200.0), ("adj1", Shaft, 5400.0)],
        15 | 55 => &[("adj", FarWide, 16200.0)],
        16 => &[("adj", Same, 5400.0)],
        22 => &[("adj", High, 5400.0)],
        23 => &[("adj", Same, 5400.0)],
        57 => &[("adj", Same, 2700.0)],
        58 => &[("adj", Star, 2538.0)],
        59 | 60 | 92 => &[("adj", Star, 2700.0)],
        61..=63 | 106 => &[("adj1", Middle, 1350.0), ("adj2", Middle, 25920.0)],
        65 => &[("adj", Far, 18900.0)],
        66 => &[("adj2", Wide, 5400.0), ("adj1", Shaft, 5400.0)],
        67 => &[("adj2", FarHigh, 16200.0), ("adj1", Shaft, 5400.0)],
        68 => &[("adj2", High, 5400.0), ("adj1", Shaft, 5400.0)],
        69 => &[("adj2", Wide, 4320.0), ("adj1", Shaft, 5400.0)],
        70 => &[("adj1", Shaft, 5400.0), ("adj2", High, 4320.0)],
        85 | 86 => &[("adj", High, 1800.0)],
        87 | 88 => &[("adj1", High, 1800.0), ("adj2", Same, 10800.0)],
        96 => &[("adj", Smile, 17520.0)],
        183 => &[("adj", Same, 5400.0)],
        184 => &[("adj", Wide, 10800.0)],
        185 => &[("adj", Same, 3600.0)],
        186 => &[("adj", Same, 1800.0)],
        187 => &[("adj", Star, 8100.0)],
        34 | 38 => &[("adj1", Same, 10800.0)],
        _ => &[],
    }
}

/// Our values from the records'; None when they are the preset's own.
pub(crate) fn ours(spt: u16, name: &str, given: &dyn Fn(usize) -> Option<i32>, w: f64, h: f64) -> Option<BTreeMap<String, f64>> {
    let own = slidecore::geom::adjust_defaults(name);
    let list: Vec<(&str, f64)> = values(spt).iter().enumerate().map(|(i, &(k, rule, d))| (k, rule.ours(given(i).map_or(d, f64::from), w, h).round())).collect();
    // A little off is the rounding of the place to parts of a cell.
    let usual = list.iter().all(|(k, v)| own.iter().find(|o| o.0 == *k).is_some_and(|o| (o.1 - v).abs() < 500.0));
    (!list.is_empty() && !usual).then(|| list.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

/// The records' values for a shape; None when it has been adjusted in a way they cannot say.
pub(crate) fn binary(spt: u16, name: &str, adj: Option<&BTreeMap<String, f64>>, w: f64, h: f64) -> Option<Vec<i32>> {
    let own = slidecore::geom::adjust_defaults(name);
    let list = values(spt);
    let changed = |k: &str| adj.and_then(|a| a.get(k)).copied();
    if list.is_empty() {
        return own.iter().all(|(k, v)| changed(k).is_none_or(|x| (x - v).abs() < 0.5)).then(Vec::new);
    }
    list.iter()
        .map(|(k, rule, _)| {
            let other = if *k == "adj" { "adj1" } else { "adj" };
            let v = changed(k).or_else(|| (list.len() == 1).then(|| changed(other)).flatten()).or_else(|| own.iter().find(|o| o.0 == *k).map(|o| o.1))?;
            Some(rule.binary(v, w, h).round().clamp(-1e9, 1e9) as i32)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use slidecore::ppt::SHAPE_TYPES;

    #[test]
    fn values_come_back() {
        for &(spt, name) in SHAPE_TYPES.iter().chain(&[(34, "bentConnector3"), (38, "curvedConnector3")]) {
            let own = slidecore::geom::adjust_defaults(name);
            for (k, _, _) in values(spt) {
                assert!(own.iter().any(|o| o.0 == *k), "{name} has no {k}: {own:?}");
            }
            // The preset's own values: nothing to say, and the records' own are close to them on a square.
            let b = binary(spt, name, None, 80.0, 50.0).unwrap();
            assert_eq!(ours(spt, name, &|i| b.get(i).copied(), 80.0, 50.0), None, "{name}");
            if values(spt).is_empty() {
                continue;
            }
            for (k, v) in ours(spt, name, &|_| None, 100.0, 100.0).unwrap_or_default() {
                let d = own.iter().find(|o| o.0 == k).unwrap().1;
                assert!((v - d).abs() <= 35_000.0, "{name} {k}: {v} is not near {d}");
            }
            let adj: BTreeMap<String, f64> = own.iter().map(|(k, v)| (k.clone(), v * 0.7 + 1000.0)).collect();
            let b = binary(spt, name, Some(&adj), 80.0, 50.0).unwrap();
            // None: too near the preset's own values to be told from them.
            let Some(back) = ours(spt, name, &|i| b.get(i).copied(), 80.0, 50.0) else {
                assert!(adj.iter().all(|(k, v)| own.iter().any(|o| o.0 == *k && (o.1 - v).abs() < 600.0)), "{name}");
                continue;
            };
            for (k, v) in &back {
                assert!((adj[k] - v).abs() <= 6.0, "{name} {k}: {} → {v}", adj[k]);
            }
        }
        // Adjusted where the records have no value for it.
        assert_eq!(binary(94, "notchedRightArrow", Some(&[("adj1".to_string(), 10.0)].into()), 10.0, 10.0), None);
    }
}
