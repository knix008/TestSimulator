//! Everything that is wrong with a building, from every check there is, in one list.
use crate::check::{self, Issue};
use crate::model::*;
use crate::{analysis, energy, mep, spaces, travel};
use serde::Serialize;
use serde_json::Value;

#[derive(Clone, Debug, Serialize)]
pub struct Problem {
    /// model, clash, structure, energy, services, exits, site
    pub from: &'static str,
    #[serde(flatten)]
    pub issue: Issue,
}

/// What can be checked, from quick to slow.
pub const PARTS: &[&str] = &["model", "site", "services", "clash", "exits", "energy", "structure"];

/// Every rule there is; the page has words for each.
pub const RULES: &[&str] = &[
    "no-level", "too-short", "no-area", "crossing-outline", "no-host", "outside-wall", "steep-riser", "narrow-tread", "narrow-stair", "steep-ramp", "narrow-door", "low-railing", "openings-overlap", "doubled",
    "coverage", "floor-ratio", "clash", "no-exit", "far-exit", "shut-in", "not-served", "fast-air", "fast-water", "small-drain", "off-roof", "no-damper", "voltage-drop",
    "open-top", "too-hot", "too-cold", "wet-glass", "much-sun", "thin-insulation", "window-u",
    "no-support", "beam-end", "floor-hangs", "unstable", "buckles", "few-modes", "drift", "wind-drift", "too-weak", "punches", "ground-weak", "lifts", "sags", "bars-short", "no-footing", "load-lost", "not-checked",
];

/// One part of the review: its problems, and the report of the ones that work something out.
pub fn part(d: &Doc, what: &str, live: f64) -> Result<(Vec<Problem>, Value), String> {
    let from = *PARTS.iter().find(|p| **p == what).ok_or("unknown check")?;
    let mut report = Value::Null;
    let one = |level, rule, ids: Vec<Id>, value| Issue { level, rule, ids, value };
    let list: Vec<Issue> = match from {
        "model" => check::model(d),
        "clash" => check::clashes(d, &["duct", "pipe", "tray", "conduit"], &["beam", "column", "floor", "stair"]),
        "services" => mep::check(d),
        "site" => {
            let r = spaces::ratios(d);
            let lots: Vec<Id> = d.elems.values().filter(|e| e.cat == "lot").map(|e| e.id).collect();
            let mut v = vec![];
            if r.max_coverage > 0.0 && r.coverage > r.max_coverage + 0.05 { v.push(one("error", "coverage", lots.clone(), r.coverage)) }
            if r.max_ratio > 0.0 && r.floor_ratio > r.max_ratio + 0.05 { v.push(one("error", "floor-ratio", lots, r.floor_ratio)) }
            v
        }
        "exits" => {
            let limit = d.info.get("travelLimit").and_then(Value::as_f64).unwrap_or(50.0) * 1000.0;
            let mut v = vec![];
            for l in &d.levels {
                let rooms: Vec<Id> = d.elems.values().filter(|e| e.cat == "room" && e.level == l.id).map(|e| e.id).collect();
                if rooms.is_empty() {
                    continue;
                }
                match travel::rooms(d, l.id) {
                    Err(_) => v.push(one("error", "no-exit", rooms, 0.0)),
                    Ok(ways) => {
                        for w in &ways {
                            if w.length > limit {
                                v.push(one("warning", "far-exit", vec![w.room], w.length / 1000.0));
                            } else if w.length < 0.0 && crate::thermal::usage(d.text(&d.elems[&w.room], "name")).0 != crate::thermal::Use::Store {
                                // No door leads out of it.
                                v.push(one("warning", "shut-in", vec![w.room], 0.0));
                            }
                        }
                    }
                }
            }
            v
        }
        "energy" => match energy::year(d) {
            // No rooms yet: nothing to work out but what the walls are made of.
            Err(why) => {
                report = serde_json::json!({ "error": why });
                energy::envelope(d)
            }
            Ok(mut r) => {
                let v = std::mem::take(&mut r.issues);
                report = serde_json::to_value(&r).map_err(|e| e.to_string())?;
                v
            }
        },
        _ => {
            if !d.elems.values().any(|e| matches!(e.cat.as_str(), "column" | "beam" | "brace" | "truss" | "joists" | "wall" | "floor" | "roof")) {
                return Ok((vec![], report));
            }
            let mut r = analysis::run(d, live)?;
            let v = std::mem::take(&mut r.issues);
            report = serde_json::to_value(&r).map_err(|e| e.to_string())?;
            v
        }
    };
    debug_assert!(list.iter().all(|i| RULES.contains(&i.rule)), "a rule without words");
    Ok((list.into_iter().map(|issue| Problem { from, issue }).collect(), report))
}
