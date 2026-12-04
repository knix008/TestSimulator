//! Design exploration: design-of-experiments tables (full factorial, Latin hypercube, central
//! composite), quadratic response surfaces (least squares, R²), sensitivities, and an optimum
//! search on the surfaces with constraints.

use crate::dense::lstsq;
use crate::out::Out;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Param {
    pub name: String,
    pub min: f64,
    pub max: f64,
    #[serde(default = "three")]
    pub levels: usize,
}
fn three() -> usize { 3 }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DoeJob {
    parameters: Vec<Param>,
    #[serde(default)]
    method: String,
    #[serde(default)]
    samples: usize,
    #[serde(default)]
    seed: u64,
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> f64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; (self.0 >> 11) as f64 / (1u64 << 53) as f64 }
}

/// Points in [0, 1]^p.
pub fn design(params: &[Param], method: &str, samples: usize, seed: u64) -> Vec<Vec<f64>> {
    let p = params.len();
    let mut rng = Rng(seed.max(1).wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
    match method {
        "lhs" => {
            let n = samples.max(p + 2);
            let mut cols: Vec<Vec<f64>> = (0..p).map(|_| {
                let mut perm: Vec<usize> = (0..n).collect();
                for i in (1..n).rev() { let j = (rng.next() * (i + 1) as f64) as usize; perm.swap(i, j.min(i)); }
                perm.iter().map(|&k| (k as f64 + rng.next()) / n as f64).collect()
            }).collect();
            (0..n).map(|i| cols.iter_mut().map(|c| c[i]).collect()).collect()
        }
        "ccd" => {
            // Centre, 2^p corners (fractional above 5 parameters is not attempted), 2p face centres.
            let mut pts = vec![vec![0.5; p]];
            for mask in 0..(1usize << p.min(5)) { pts.push((0..p).map(|i| if i < 5 && mask & (1 << i) != 0 { 1.0 } else if i < 5 { 0.0 } else { 0.5 }).collect()); }
            for i in 0..p { for v in [0.0, 1.0] { let mut q = vec![0.5; p]; q[i] = v; pts.push(q); } }
            pts
        }
        _ => {
            // Full factorial.
            let mut pts = vec![vec![]];
            for prm in params {
                let l = prm.levels.max(2);
                let mut next = Vec::new();
                for base in &pts { for k in 0..l { let mut q = base.clone(); q.push(k as f64 / (l - 1) as f64); next.push(q); } }
                pts = next;
                if pts.len() > 5000 { break; }
            }
            pts
        }
    }
}

fn actual(params: &[Param], u: &[f64]) -> Vec<f64> { params.iter().zip(u.iter()).map(|(p, t)| p.min + (p.max - p.min) * t).collect() }

pub fn run_doe(json_text: &str) -> Result<Vec<u8>, String> {
    let job: DoeJob = serde_json::from_str(json_text).map_err(|e| format!("job.invalid:{e}"))?;
    if job.parameters.is_empty() { return Err("doe.noParameters".into()); }
    let unit = design(&job.parameters, &job.method, job.samples.max(10), job.seed);
    let pts: Vec<Vec<f64>> = unit.iter().map(|u| actual(&job.parameters, u)).collect();
    let mut out = Out::new();
    out.set("analysis", json!("doe"));
    out.set("points", json!(pts));
    Ok(out.finish())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Constraint { output: String, #[serde(default)] min: Option<f64>, #[serde(default)] max: Option<f64> }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Objective { output: String, #[serde(default)] goal: String, #[serde(default)] target: f64 }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FitJob {
    parameters: Vec<Param>,
    inputs: Vec<Vec<f64>>,
    outputs: HashMap<String, Vec<f64>>,
    #[serde(default)]
    objective: Option<Objective>,
    #[serde(default)]
    constraints: Vec<Constraint>,
    /// Several goals (goal-driven optimisation): the Pareto front on the surfaces and ranked candidates.
    #[serde(default)]
    objectives: Vec<Goal>,
}

/// Basis row for normalised inputs t ∈ [−1, 1]: 1, t_i, then t_i t_j (i ≤ j) when quadratic.
fn basis(t: &[f64], quadratic: bool) -> Vec<f64> {
    let mut r = vec![1.0];
    r.extend_from_slice(t);
    if quadratic { for i in 0..t.len() { for j in i..t.len() { r.push(t[i] * t[j]); } } }
    r
}

struct Surface { coef: Vec<f64>, quadratic: bool, r2: f64 }

impl Surface {
    fn eval(&self, t: &[f64]) -> f64 { basis(t, self.quadratic).iter().zip(self.coef.iter()).map(|(a, b)| a * b).sum() }
}

pub fn run_fit(json_text: &str) -> Result<Vec<u8>, String> {
    let job: FitJob = serde_json::from_str(json_text).map_err(|e| format!("job.invalid:{e}"))?;
    let p = job.parameters.len();
    if p == 0 || job.inputs.is_empty() { return Err("doe.noData".into()); }
    let norm = |x: &[f64]| -> Vec<f64> { job.parameters.iter().zip(x.iter()).map(|(q, v)| if q.max > q.min { 2.0 * (v - q.min) / (q.max - q.min) - 1.0 } else { 0.0 }).collect() };
    let t: Vec<Vec<f64>> = job.inputs.iter().map(|x| norm(x)).collect();
    let nq = 1 + p + p * (p + 1) / 2;
    let mut surfaces: HashMap<String, Surface> = HashMap::new();
    let mut report = serde_json::Map::new();
    for (name, y) in &job.outputs {
        let rows: Vec<(Vec<f64>, f64)> = t.iter().zip(y.iter()).filter(|(_, v)| v.is_finite()).map(|(a, b)| (a.clone(), *b)).collect();
        if rows.len() < p + 1 { continue; }
        let quadratic = rows.len() >= nq + 1;
        let x: Vec<Vec<f64>> = rows.iter().map(|r| basis(&r.0, quadratic)).collect();
        let yy: Vec<f64> = rows.iter().map(|r| r.1).collect();
        let Some(coef) = lstsq(&x, &yy) else { continue };
        let mean = yy.iter().sum::<f64>() / yy.len() as f64;
        let sst: f64 = yy.iter().map(|v| (v - mean).powi(2)).sum();
        let s = Surface { coef, quadratic, r2: 0.0 };
        let sse: f64 = rows.iter().map(|r| (s.eval(&r.0) - r.1).powi(2)).sum();
        let r2 = if sst > 0.0 { 1.0 - sse / sst } else { 1.0 };
        let sd = (sst / yy.len() as f64).sqrt().max(1e-300);
        // Sensitivity: change over each parameter's range (others at the centre), relative to the spread.
        let sens: Vec<f64> = (0..p).map(|i| { let mut a = vec![0.0; p]; let mut b = vec![0.0; p]; a[i] = -1.0; b[i] = 1.0; (s.eval(&b) - s.eval(&a)) / (2.0 * sd) }).collect();
        let predicted: Vec<f64> = t.iter().map(|r| s.eval(r)).collect();
        report.insert(name.clone(), json!({ "r2": r2, "quadratic": quadratic, "coefficients": s.coef, "sensitivity": sens, "predicted": predicted }));
        surfaces.insert(name.clone(), Surface { r2, ..s });
    }
    let mut out = Out::new();
    out.set("analysis", json!("fit"));
    out.set("surfaces", Value::Object(report));
    // Optimum on the surfaces by sampling (Latin hypercube + local refinement).
    if let Some(obj) = &job.objective {
        if let Some(sobj) = surfaces.get(&obj.output) {
            // The value to make small: the output, its negative, or its distance from a target.
            let cost = |v: f64| match obj.goal.as_str() { "max" => -v, "target" => (v - obj.target).abs(), _ => v };
            let feasible = |t: &[f64]| job.constraints.iter().all(|c| match surfaces.get(&c.output) {
                Some(s) => { let v = s.eval(t); c.min.map_or(true, |m| v >= m) && c.max.map_or(true, |m| v <= m) }
                None => true,
            });
            let unit = design(&job.parameters, "lhs", 4000, 7);
            let mut best: Option<(f64, Vec<f64>)> = None;
            for u in &unit {
                let t: Vec<f64> = u.iter().map(|v| 2.0 * v - 1.0).collect();
                if !feasible(&t) { continue; }
                let v = cost(sobj.eval(&t));
                if best.as_ref().map_or(true, |b| v < b.0) { best = Some((v, t)); }
            }
            if let Some((_, mut t)) = best {
                // Coordinate refinement.
                let mut step = 0.1;
                for _ in 0..60 {
                    let mut improved = false;
                    for i in 0..p {
                        for d in [-step, step] {
                            let mut q = t.clone();
                            q[i] = (q[i] + d).clamp(-1.0, 1.0);
                            if feasible(&q) && cost(sobj.eval(&q)) < cost(sobj.eval(&t)) { t = q; improved = true; }
                        }
                    }
                    if !improved { step *= 0.5; if step < 1e-4 { break; } }
                }
                let x: Vec<f64> = job.parameters.iter().zip(t.iter()).map(|(q, v)| q.min + (v + 1.0) / 2.0 * (q.max - q.min)).collect();
                let outputs: serde_json::Map<String, Value> = surfaces.iter().map(|(k, s)| (k.clone(), json!(s.eval(&t)))).collect();
                out.set("optimum", json!({ "inputs": x, "outputs": Value::Object(outputs), "r2": sobj.r2 }));
            } else {
                out.set("optimum", Value::Null);
            }
            // A 2D chart of the objective over the first two parameters.
            if p >= 2 {
                let n = 25;
                let mut grid = Vec::with_capacity(n * n);
                for j in 0..n { for i in 0..n {
                    let mut t = vec![0.0; p];
                    t[0] = -1.0 + 2.0 * i as f64 / (n - 1) as f64;
                    t[1] = -1.0 + 2.0 * j as f64 / (n - 1) as f64;
                    grid.push(sobj.eval(&t));
                } }
                let g = out.f32s(&grid);
                out.set("chart", json!({ "size": [n, n], "values": g, "x": [job.parameters[0].min, job.parameters[0].max], "y": [job.parameters[1].min, job.parameters[1].max] }));
            }
        }
    }
    // Several goals: the Pareto front on the surfaces, its candidates, and the solved points on the front.
    if !job.objectives.is_empty() {
        let n = job.inputs.len();
        let rows = pareto_rows(&job.objectives, &job.constraints, &job.outputs, n);
        if job.objectives.len() >= 2 {
            if let Some(mut v) = pareto(&job.parameters, &surfaces, &job.objectives, &job.constraints) { v["rows"] = json!(rows); out.set("pareto", v); }
        } else {
            out.set("pareto", json!({ "rows": rows }));
        }
    }
    Ok(out.finish())
}

// ───────────────────────── several objectives (goal-driven optimisation)

/// A goal on an output: minimise, maximise or reach a target, with an importance (weight).
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Goal {
    output: String,
    #[serde(default)]
    goal: String,
    #[serde(default)]
    target: f64,
    #[serde(default = "one")]
    importance: f64,
}
fn one() -> f64 { 1.0 }

impl Goal {
    /// The value to make small.
    fn cost(&self, v: f64) -> f64 { match self.goal.as_str() { "max" => -v, "target" => (v - self.target).abs(), _ => v } }
}

/// Whether a dominates b (all costs no worse, one better).
fn dominates(a: &[f64], b: &[f64]) -> bool { a.iter().zip(b).all(|(x, y)| x <= y) && a.iter().zip(b).any(|(x, y)| x < y) }

/// Non-dominated sorting: the rank of each point (0: the front).
fn ranks(costs: &[Vec<f64>]) -> Vec<usize> {
    let n = costs.len();
    let mut rank = vec![usize::MAX; n];
    let mut dominated_by = vec![0usize; n];
    let mut dominates_list: Vec<Vec<usize>> = vec![Vec::new(); n];
    for i in 0..n { for j in 0..n { if i != j {
        if dominates(&costs[i], &costs[j]) { dominates_list[i].push(j); } else if dominates(&costs[j], &costs[i]) { dominated_by[i] += 1; }
    } } }
    let mut current: Vec<usize> = (0..n).filter(|&i| dominated_by[i] == 0).collect();
    let mut r = 0;
    while !current.is_empty() {
        let mut next = Vec::new();
        for &i in &current { rank[i] = r; for &j in &dominates_list[i] { dominated_by[j] -= 1; if dominated_by[j] == 0 { next.push(j); } } }
        current = next;
        r += 1;
    }
    rank
}

/// Crowding distance of points within one front (larger: more isolated).
fn crowding(costs: &[Vec<f64>], members: &[usize]) -> Vec<f64> {
    let m = members.len();
    let mut d = vec![0.0; m];
    if m == 0 { return d; }
    let k = costs[members[0]].len();
    for o in 0..k {
        let mut order: Vec<usize> = (0..m).collect();
        order.sort_by(|&a, &b| costs[members[a]][o].partial_cmp(&costs[members[b]][o]).unwrap_or(std::cmp::Ordering::Equal));
        let (lo, hi) = (costs[members[order[0]]][o], costs[members[order[m - 1]]][o]);
        d[order[0]] = f64::INFINITY;
        d[order[m - 1]] = f64::INFINITY;
        if hi > lo { for w in 1..m.saturating_sub(1) { d[order[w]] += (costs[members[order[w + 1]]][o] - costs[members[order[w - 1]]][o]) / (hi - lo); } }
    }
    d
}

/// Keeps `keep` points: by rank, then by crowding within the last rank taken.
fn select(costs: &[Vec<f64>], keep: usize) -> Vec<usize> {
    let rank = ranks(costs);
    let maxr = rank.iter().copied().filter(|&r| r != usize::MAX).max().unwrap_or(0);
    let mut out = Vec::new();
    for r in 0..=maxr {
        let members: Vec<usize> = (0..costs.len()).filter(|&i| rank[i] == r).collect();
        if out.len() + members.len() <= keep { out.extend(members); continue; }
        let cd = crowding(costs, &members);
        let mut order: Vec<usize> = (0..members.len()).collect();
        order.sort_by(|&a, &b| cd[b].partial_cmp(&cd[a]).unwrap_or(std::cmp::Ordering::Equal));
        for &w in order.iter().take(keep - out.len()) { out.push(members[w]); }
        break;
    }
    out
}

/// The Pareto front of the goals on the response surfaces (inside the constraints), ranked by the
/// goals' combined desirability: a Latin hypercube to start, then generations of blended and mutated
/// designs kept by rank and crowding (NSGA-II on the surfaces).
fn pareto(params: &[Param], surfaces: &HashMap<String, Surface>, goals: &[Goal], constraints: &[Constraint]) -> Option<Value> {
    let p = params.len();
    let goals: Vec<&Goal> = goals.iter().filter(|g| surfaces.contains_key(&g.output)).collect();
    if goals.is_empty() { return None; }
    let feasible = |t: &[f64]| constraints.iter().all(|c| match surfaces.get(&c.output) {
        Some(s) => { let v = s.eval(t); c.min.map_or(true, |m| v >= m) && c.max.map_or(true, |m| v <= m) }
        None => true,
    });
    // A constraint violation counts against a design (so infeasible ones are kept only while needed).
    let violation = |t: &[f64]| constraints.iter().map(|c| match surfaces.get(&c.output) {
        Some(s) => { let v = s.eval(t); c.min.map_or(0.0, |m| (m - v).max(0.0)) + c.max.map_or(0.0, |m| (v - m).max(0.0)) }
        None => 0.0,
    }).sum::<f64>();
    let costs_of = |t: &[f64]| -> Vec<f64> {
        let v = violation(t);
        goals.iter().map(|g| g.cost(surfaces[&g.output].eval(t)) + 1e6 * v * (1.0 + g.cost(surfaces[&g.output].eval(t)).abs())).collect()
    };
    let mut rng = Rng(0x2545_F491_4F6C_DD1D);
    let mut pop: Vec<Vec<f64>> = design(params, "lhs", 600, 11).into_iter().map(|u| u.iter().map(|v| 2.0 * v - 1.0).collect()).collect();
    let size = 160;
    let mut costs: Vec<Vec<f64>> = pop.iter().map(|t| costs_of(t)).collect();
    let keep = select(&costs, size);
    pop = keep.iter().map(|&i| pop[i].clone()).collect();
    costs = keep.iter().map(|&i| costs[i].clone()).collect();
    for _gen in 0..60 {
        let mut children = Vec::with_capacity(size);
        for _ in 0..size {
            let a = &pop[(rng.next() * pop.len() as f64) as usize % pop.len()];
            let b = &pop[(rng.next() * pop.len() as f64) as usize % pop.len()];
            let child: Vec<f64> = (0..p).map(|i| {
                // Blend crossover (BLX-0.3) and a small Gaussian-like mutation.
                let (lo, hi) = (a[i].min(b[i]), a[i].max(b[i]));
                let span = hi - lo;
                let mut v = lo - 0.3 * span + rng.next() * 1.6 * span;
                if rng.next() < 1.0 / p as f64 { v += 0.2 * (rng.next() + rng.next() - 1.0); }
                v.clamp(-1.0, 1.0)
            }).collect();
            children.push(child);
        }
        let ccost: Vec<Vec<f64>> = children.iter().map(|t| costs_of(t)).collect();
        pop.extend(children);
        costs.extend(ccost);
        let keep = select(&costs, size);
        pop = keep.iter().map(|&i| pop[i].clone()).collect();
        costs = keep.iter().map(|&i| costs[i].clone()).collect();
    }
    // The feasible front, thinned to 60 by crowding.
    let rank = ranks(&costs);
    let mut front: Vec<usize> = (0..pop.len()).filter(|&i| rank[i] == 0 && feasible(&pop[i])).collect();
    if front.is_empty() { return Some(json!({ "front": [], "candidates": [], "feasible": false })); }
    if front.len() > 60 {
        let cd = crowding(&costs, &front);
        let mut order: Vec<usize> = (0..front.len()).collect();
        order.sort_by(|&a, &b| cd[b].partial_cmp(&cd[a]).unwrap_or(std::cmp::Ordering::Equal));
        front = order.iter().take(60).map(|&w| front[w]).collect();
    }
    // Desirability: each goal scaled 0 (worst on the front) … 1 (best), combined as a weighted geometric mean.
    let k = goals.len();
    let lo: Vec<f64> = (0..k).map(|o| front.iter().map(|&i| costs[i][o]).fold(f64::INFINITY, f64::min)).collect();
    let hi: Vec<f64> = (0..k).map(|o| front.iter().map(|&i| costs[i][o]).fold(f64::NEG_INFINITY, f64::max)).collect();
    let wsum: f64 = goals.iter().map(|g| g.importance.max(0.0)).sum::<f64>().max(1e-12);
    let desir = |i: usize| -> f64 {
        (0..k).map(|o| {
            let d = if hi[o] > lo[o] { (hi[o] - costs[i][o]) / (hi[o] - lo[o]) } else { 1.0 };
            d.clamp(1e-3, 1.0).powf(goals[o].importance.max(0.0) / wsum)
        }).product()
    };
    let to_x = |t: &[f64]| -> Vec<f64> { params.iter().zip(t).map(|(q, v)| q.min + (v + 1.0) / 2.0 * (q.max - q.min)).collect() };
    let outs = |t: &[f64]| -> serde_json::Map<String, Value> { surfaces.iter().map(|(name, s)| (name.clone(), json!(s.eval(t)))).collect() };
    let mut by_d: Vec<(usize, f64)> = front.iter().map(|&i| (i, desir(i))).collect();
    by_d.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    // Three candidates: the most desirable, then the most desirable ones not too near those taken.
    let mut cands: Vec<(usize, f64)> = Vec::new();
    for &(i, d) in &by_d {
        if cands.len() == 3 { break; }
        let near = cands.iter().any(|&(j, _)| pop[i].iter().zip(&pop[j]).map(|(a, b)| (a - b).powi(2)).sum::<f64>().sqrt() < 0.15);
        if !near { cands.push((i, d)); }
    }
    let front_json: Vec<Value> = front.iter().map(|&i| json!({ "inputs": to_x(&pop[i]), "outputs": outs(&pop[i]), "desirability": desir(i) })).collect();
    let cand_json: Vec<Value> = cands.iter().map(|&(i, d)| json!({ "inputs": to_x(&pop[i]), "outputs": outs(&pop[i]), "desirability": d })).collect();
    Some(json!({ "front": front_json, "candidates": cand_json, "feasible": true, "goals": goals.iter().map(|g| json!({ "output": g.output, "goal": g.goal, "target": g.target, "importance": g.importance })).collect::<Vec<_>>() }))
}

/// The design points (solved, real outputs) that no other solved point beats on every goal, inside the
/// constraints.
fn pareto_rows(goals: &[Goal], constraints: &[Constraint], outputs: &HashMap<String, Vec<f64>>, n: usize) -> Vec<usize> {
    let ok = |i: usize| constraints.iter().all(|c| match outputs.get(&c.output) {
        Some(v) => v[i].is_finite() && c.min.map_or(true, |m| v[i] >= m) && c.max.map_or(true, |m| v[i] <= m),
        None => true,
    });
    let rows: Vec<usize> = (0..n).filter(|&i| ok(i) && goals.iter().all(|g| outputs.get(&g.output).map_or(false, |v| v[i].is_finite()))).collect();
    let costs: Vec<Vec<f64>> = rows.iter().map(|&i| goals.iter().map(|g| g.cost(outputs[&g.output][i])).collect()).collect();
    let rank = ranks(&costs);
    rows.iter().enumerate().filter(|(k, _)| rank[*k] == 0).map(|(_, &i)| i).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::out::decode;

    #[test]
    fn designs_have_expected_sizes() {
        let p = vec![Param { name: "a".into(), min: 0.0, max: 1.0, levels: 3 }, Param { name: "b".into(), min: 0.0, max: 1.0, levels: 4 }];
        assert_eq!(design(&p, "fullFactorial", 0, 1).len(), 12);
        assert_eq!(design(&p, "ccd", 0, 1).len(), 1 + 4 + 4);
        assert_eq!(design(&p, "lhs", 20, 1).len(), 20);
    }

    #[test]
    fn fit_recovers_a_quadratic_and_finds_its_minimum() {
        let mut inputs = Vec::new();
        let mut y = Vec::new();
        for i in 0..5 { for j in 0..5 {
            let (a, b) = (i as f64, j as f64);
            inputs.push(vec![a, b]);
            y.push((a - 1.5).powi(2) + 2.0 * (b - 2.5).powi(2) + 3.0);
        } }
        let job = json!({ "parameters": [{ "name": "a", "min": 0, "max": 4 }, { "name": "b", "min": 0, "max": 4 }], "inputs": inputs, "outputs": { "f": y }, "objective": { "output": "f", "goal": "min" } });
        let (v, _) = decode(&run_fit(&job.to_string()).unwrap()).unwrap();
        assert!((v["surfaces"]["f"]["r2"].as_f64().unwrap() - 1.0).abs() < 1e-9);
        let x = &v["optimum"]["inputs"];
        assert!((x[0].as_f64().unwrap() - 1.5).abs() < 0.01 && (x[1].as_f64().unwrap() - 2.5).abs() < 0.01, "{x}");
    }

    fn two_goal_job(extra: Value) -> Value {
        // f1 = x², f2 = (x − 2)² over x ∈ [0, 2] (y does nothing): the Pareto set is all of x.
        let mut inputs = Vec::new();
        let (mut f1, mut f2) = (Vec::new(), Vec::new());
        for i in 0..5 { for j in 0..3 {
            let (x, y) = (0.5 * i as f64, j as f64);
            inputs.push(vec![x, y]);
            f1.push(x * x);
            f2.push((x - 2.0).powi(2));
        } }
        let mut job = json!({ "parameters": [{ "name": "x", "min": 0, "max": 2 }, { "name": "y", "min": 0, "max": 2 }], "inputs": inputs, "outputs": { "f1": f1, "f2": f2 },
            "objectives": [{ "output": "f1", "goal": "min", "importance": 1 }, { "output": "f2", "goal": "min", "importance": 1 }] });
        for (k, v) in extra.as_object().unwrap() { job[k] = v.clone(); }
        decode(&run_fit(&job.to_string()).unwrap()).unwrap().0
    }

    #[test]
    fn two_goals_give_their_pareto_front_and_a_balanced_candidate() {
        let v = two_goal_job(json!({}));
        let front = v["pareto"]["front"].as_array().unwrap();
        assert!(front.len() >= 20, "front of {} points", front.len());
        let (mut lo1, mut lo2) = (f64::INFINITY, f64::INFINITY);
        for q in front {
            let (a, b) = (q["outputs"]["f1"].as_f64().unwrap(), q["outputs"]["f2"].as_f64().unwrap());
            // On the front f2 = (√f1 − 2)².
            assert!((b - (a.max(0.0).sqrt() - 2.0).powi(2)).abs() < 0.02, "({a}, {b}) is not on the front");
            lo1 = lo1.min(a);
            lo2 = lo2.min(b);
        }
        assert!(lo1 < 0.02 && lo2 < 0.02, "the front reaches both ends ({lo1}, {lo2})");
        // Equal importance: the product (1 − x²/4)(1 − (x − 2)²/4) peaks at x = 1.
        let x = v["pareto"]["candidates"][0]["inputs"][0].as_f64().unwrap();
        assert!((x - 1.0).abs() < 0.05, "candidate x {x}");
        // Every solved point with x in [0, 2] is on the front (no point beats another on both).
        assert_eq!(v["pareto"]["rows"].as_array().unwrap().len(), 15);
    }

    #[test]
    fn importance_and_constraints_move_the_candidates() {
        let v = two_goal_job(json!({ "objectives": [{ "output": "f1", "goal": "min", "importance": 5 }, { "output": "f2", "goal": "min", "importance": 1 }] }));
        let x = v["pareto"]["candidates"][0]["inputs"][0].as_f64().unwrap();
        assert!(x < 0.8, "f1 weighed five times: candidate x {x}");
        let v = two_goal_job(json!({ "constraints": [{ "output": "f1", "max": 1.0 }] }));
        for q in v["pareto"]["front"].as_array().unwrap() { assert!(q["outputs"]["f1"].as_f64().unwrap() <= 1.0 + 1e-9, "the constraint holds on the front"); }
        // A target: f1 = 1 is reached at x = 1.
        let v = two_goal_job(json!({ "objectives": [{ "output": "f1", "goal": "target", "target": 1.0, "importance": 1 }, { "output": "f2", "goal": "max", "importance": 0.01 }] }));
        let x = v["pareto"]["candidates"][0]["inputs"][0].as_f64().unwrap();
        assert!((x - 1.0).abs() < 0.05, "target candidate x {x}");
    }
}
