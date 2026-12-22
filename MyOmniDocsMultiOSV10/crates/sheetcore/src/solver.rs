//! The Solver: finds values for variable cells that make an objective cell as large, as small or as
//! close to a value as possible, under constraints. Linear models go to a two-phase simplex; other
//! models to a reduced-gradient style method (an augmented Lagrangian with a projected gradient
//! inner loop, optionally from several starting points). Integer and binary variables are handled by
//! branch and bound; "all different" groups by trying every permutation (small groups only).
//! The evolutionary method (`evo`) is a genetic search with a penalty for broken constraints, for
//! models that are not smooth (IF, ABS, lookups …); it honours its population, mutation rate, seed
//! and time limit, and keeps integer, binary and all-different variables as such.
//! Everything runs on a scratch copy of the workbook: the real one only changes by ops.

use crate::addr::{cell_name, Rect};
use crate::calc::Key;
use crate::model::Doc;
use crate::value::Value;
use crate::workbook::Workbook;
use serde::{Deserialize, Serialize};

// ───────────────────────── the model (kept with the sheet)

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SolverModel {
    /// The objective cell, such as "B7".
    pub objective: String,
    /// max | min | value
    pub goal: String,
    /// The target for goal "value".
    pub value: f64,
    /// The variable cells, such as "B2:B4" or "B2:B4,D2".
    pub variables: String,
    pub constraints: Vec<SolverConstraint>,
    /// Variables without a lower bound of their own are kept ≥ 0.
    pub non_negative: bool,
    /// auto | simplex | grg | evo
    pub method: String,
    pub precision: f64,
    pub max_iterations: u32,
    /// Seconds (0 = no limit).
    pub max_time: f64,
    /// Integer optimality in percent.
    pub int_tolerance: f64,
    pub multistart: bool,
    pub seed: u64,
    /// Evolutionary method: members of each generation.
    pub population: u32,
    /// Evolutionary method: the chance (0‥1) that a value of a child is changed at random.
    pub mutation: f64,
    /// Evolutionary method: seconds without a better member before the search stops (0 = never).
    pub no_improve: f64,
}

impl Default for SolverModel {
    fn default() -> Self {
        SolverModel {
            objective: String::new(),
            goal: "max".into(),
            value: 0.0,
            variables: String::new(),
            constraints: Vec::new(),
            non_negative: true,
            method: "auto".into(),
            precision: 1e-6,
            max_iterations: 1000,
            max_time: 0.0,
            int_tolerance: 1.0,
            multistart: false,
            seed: 1,
            population: 100,
            mutation: 0.075,
            no_improve: 30.0,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SolverConstraint {
    /// A cell or range.
    pub left: String,
    /// <= | >= | = | int | bin | dif
    pub op: String,
    /// A number, a cell or a range of the left side's size (unused for int, bin, dif).
    pub right: String,
}

// ───────────────────────── results

#[derive(Debug, Clone, PartialEq)]
pub enum Status {
    /// A solution that meets every constraint and the optimality conditions.
    Optimal,
    /// A solution; the method converged (local optimum for non-linear models).
    Converged,
    Infeasible,
    Unbounded,
    /// The iteration or time limit stopped the search; the best point found is kept.
    Limit,
}

impl Status {
    pub fn key(&self) -> &'static str {
        match self {
            Status::Optimal => "optimal",
            Status::Converged => "converged",
            Status::Infeasible => "infeasible",
            Status::Unbounded => "unbounded",
            Status::Limit => "limit",
        }
    }
    pub fn found(&self) -> bool {
        matches!(self, Status::Optimal | Status::Converged | Status::Limit)
    }
}

pub struct Solution {
    pub status: Status,
    /// The variable cells (sheet, row, column) and their values.
    pub cells: Vec<Key>,
    pub original: Vec<f64>,
    pub values: Vec<f64>,
    pub objective: f64,
    pub original_objective: f64,
    pub linear: bool,
    pub iterations: u32,
    /// For the sensitivity report: per variable (reduced cost or gradient), per constraint row (shadow price / multiplier).
    pub reduced: Vec<f64>,
    pub duals: Vec<f64>,
    /// The objective coefficients (linear models).
    pub coeffs: Vec<f64>,
    /// Constraint rows: (left cell, operator, right value now, left value now).
    pub rows: Vec<RowInfo>,
    /// Per variable: (lower limit, objective there, upper limit, objective there).
    pub limits: Vec<(f64, f64, f64, f64)>,
    pub objective_cell: Key,
    pub integer: Vec<bool>,
}

#[derive(Clone, Debug)]
pub struct RowInfo {
    pub cell: Key,
    pub op: String,
    pub rhs_text: String,
    pub left: f64,
    pub right: f64,
}

// ───────────────────────── reading the model

#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Sense {
    Le,
    Ge,
    Eq,
}

#[derive(Clone, Debug)]
enum Rhs {
    Num(f64),
    Cell(Key),
}

#[derive(Clone, Debug)]
struct Con {
    lhs: Key,
    sense: Sense,
    rhs: Rhs,
    rhs_text: String,
    op: String,
}

fn cells_of(doc: &Doc, home: usize, text: &str) -> Result<Vec<Key>, String> {
    let mut out = Vec::new();
    for part in text.split([',', ';']).map(str::trim).filter(|p| !p.is_empty()) {
        let (si, r) = crate::pivot::resolve(doc, home, part).ok_or_else(|| format!("invalid: {part} is not a cell or range"))?;
        if r.area() > 10_000 {
            return Err(format!("invalid: {part} is too large"));
        }
        for row in r.r1..=r.r2 {
            for col in r.c1..=r.c2 {
                out.push((si, row, col));
            }
        }
    }
    Ok(out)
}

struct Problem {
    t: Workbook,
    vars: Vec<Key>,
    obj: Key,
    /// +1 to minimize the objective, -1 to maximize; 0 for "value" (then a constraint holds it).
    sign: f64,
    cons: Vec<Con>,
    lower: Vec<f64>,
    upper: Vec<f64>,
    ints: Vec<bool>,
    difs: Vec<Vec<usize>>,
    evals: u32,
    limit: Limit,
    /// The last Lagrange multipliers of the non-linear method.
    multipliers: Vec<f64>,
}

struct Limit {
    max_evals: u32,
    #[cfg(not(target_arch = "wasm32"))]
    deadline: Option<std::time::Instant>,
}

impl Limit {
    fn over(&self, evals: u32) -> bool {
        if evals > self.max_evals {
            return true;
        }
        #[cfg(not(target_arch = "wasm32"))]
        if let Some(d) = self.deadline {
            return std::time::Instant::now() > d;
        }
        false
    }
}

fn scratch(wb: &Workbook) -> Workbook {
    let mut t = Workbook::from_doc(wb.doc.clone(), wb.styles.clone(), &wb.lang);
    t.now_ms = wb.now_ms;
    t.tz_minutes = wb.tz_minutes;
    t.seed = wb.seed;
    t
}

impl Problem {
    fn new(wb: &Workbook, si: usize, m: &SolverModel) -> Result<Problem, String> {
        let doc = &wb.doc;
        let obj = *cells_of(doc, si, &m.objective)?.first().ok_or("invalid: the objective cell is missing")?;
        let vars = cells_of(doc, si, &m.variables)?;
        if vars.is_empty() {
            return Err("invalid: there are no variable cells".into());
        }
        if vars.len() > 400 {
            return Err("invalid: too many variable cells (400 at most)".into());
        }
        for &(s, r, c) in &vars {
            if doc.sheets[s].get(r, c).is_some_and(|x| x.formula.is_some()) {
                return Err(format!("invalid: the variable cell {} holds a formula", cell_name(r, c)));
            }
        }
        let n = vars.len();
        let mut lower = vec![f64::NEG_INFINITY; n];
        let mut upper = vec![f64::INFINITY; n];
        let mut ints = vec![false; n];
        let mut difs = Vec::new();
        let mut cons = Vec::new();
        let pos = |k: &Key| vars.iter().position(|v| v == k);
        for c in &m.constraints {
            let left = cells_of(doc, si, &c.left)?;
            match c.op.as_str() {
                "int" | "bin" | "dif" => {
                    let idx: Vec<usize> = left.iter().map(|k| pos(k).ok_or_else(|| format!("invalid: {} is not a variable cell", cell_name(k.1, k.2)))).collect::<Result<_, _>>()?;
                    match c.op.as_str() {
                        "int" => idx.iter().for_each(|&i| ints[i] = true),
                        "bin" => idx.iter().for_each(|&i| {
                            ints[i] = true;
                            lower[i] = lower[i].max(0.0);
                            upper[i] = upper[i].min(1.0);
                        }),
                        _ => {
                            let k = idx.len() as f64;
                            for &i in &idx {
                                ints[i] = true;
                                lower[i] = lower[i].max(1.0);
                                upper[i] = upper[i].min(k);
                            }
                            difs.push(idx);
                        }
                    }
                }
                op => {
                    let sense = match op {
                        "<=" => Sense::Le,
                        ">=" => Sense::Ge,
                        "=" => Sense::Eq,
                        other => return Err(format!("invalid: unknown constraint {other}")),
                    };
                    let rt = c.right.trim();
                    let rhs: Vec<(Rhs, String)> = match rt.trim_start_matches('=').parse::<f64>() {
                        Ok(v) => left.iter().map(|_| (Rhs::Num(v), crate::value::num_text(v))).collect(),
                        Err(_) => {
                            let right = cells_of(doc, si, rt)?;
                            if right.len() == 1 {
                                left.iter().map(|_| (Rhs::Cell(right[0]), cell_name(right[0].1, right[0].2))).collect()
                            } else if right.len() == left.len() {
                                right.iter().map(|k| (Rhs::Cell(*k), cell_name(k.1, k.2))).collect()
                            } else {
                                return Err(format!("invalid: {} and {} are not the same size", c.left, c.right));
                            }
                        }
                    };
                    for (k, (r, text)) in left.iter().zip(rhs) {
                        // A variable against a constant is a bound.
                        if let (Some(i), Rhs::Num(v)) = (pos(k), &r) {
                            match sense {
                                Sense::Le => upper[i] = upper[i].min(*v),
                                Sense::Ge => lower[i] = lower[i].max(*v),
                                Sense::Eq => {
                                    lower[i] = lower[i].max(*v);
                                    upper[i] = upper[i].min(*v);
                                }
                            }
                        }
                        cons.push(Con { lhs: *k, sense, rhs: r, rhs_text: text, op: op.to_string() });
                    }
                }
            }
        }
        if m.non_negative {
            for l in lower.iter_mut() {
                if !l.is_finite() {
                    *l = 0.0;
                }
            }
        }
        let sign = match m.goal.as_str() {
            "min" => 1.0,
            "value" => {
                cons.push(Con { lhs: obj, sense: Sense::Eq, rhs: Rhs::Num(m.value), rhs_text: crate::value::num_text(m.value), op: "=".into() });
                0.0
            }
            _ => -1.0,
        };
        let limit = Limit {
            max_evals: (m.max_iterations.max(10) as u64 * (n as u64 + 2) * 20).min(2_000_000) as u32,
            #[cfg(not(target_arch = "wasm32"))]
            deadline: (m.max_time > 0.0).then(|| std::time::Instant::now() + std::time::Duration::from_secs_f64(m.max_time)),
        };
        Ok(Problem { t: scratch(wb), vars, obj, sign, cons, lower, upper, ints, difs, evals: 0, limit, multipliers: Vec::new() })
    }

    fn num(&self, k: Key) -> Option<f64> {
        match self.t.doc.sheets[k.0].value(k.1, k.2) {
            Value::Num(v) if v.is_finite() => Some(*v),
            Value::Empty => Some(0.0),
            Value::Bool(b) => Some(*b as u8 as f64),
            _ => None,
        }
    }

    /// Puts `x` in the variable cells and recalculates. Returns the objective (to minimize) and g (each ≤ 0 or = 0).
    fn eval(&mut self, x: &[f64]) -> Option<(f64, Vec<f64>)> {
        self.evals += 1;
        let mut changed = Vec::with_capacity(x.len());
        for (k, v) in self.vars.iter().zip(x) {
            let cell = self.t.doc.sheet_mut(k.0).cell_mut(k.1, k.2);
            cell.value = Value::Num(*v);
            cell.input = crate::value::num_text(*v);
            changed.push(*k);
        }
        self.t.recalc(&changed);
        let f = self.num(self.obj)?;
        let mut g = Vec::with_capacity(self.cons.len());
        for c in &self.cons {
            let l = self.num(c.lhs)?;
            let r = match c.rhs {
                Rhs::Num(v) => v,
                Rhs::Cell(k) => self.num(k)?,
            };
            g.push(match c.sense {
                Sense::Le | Sense::Eq => l - r,
                Sense::Ge => r - l,
            });
        }
        Some((self.sign * f, g))
    }

    fn violation(&self, g: &[f64]) -> f64 {
        self.cons.iter().zip(g).map(|(c, v)| if c.sense == Sense::Eq { v.abs() } else { v.max(0.0) }).fold(0.0, f64::max)
    }

    fn clamp(&self, x: &mut [f64], lo: &[f64], hi: &[f64]) {
        for i in 0..x.len() {
            x[i] = x[i].max(lo[i]).min(hi[i]);
        }
    }
}

// ───────────────────────── linear programs

#[derive(Debug, PartialEq)]
pub(crate) enum LpStatus {
    Optimal,
    Infeasible,
    Unbounded,
}

/// min c·x  s.t.  rows (a, sense, b), lo ≤ x ≤ hi. Two-phase simplex on a dense tableau with Bland's rule.
pub(crate) struct Lp {
    pub c: Vec<f64>,
    pub rows: Vec<(Vec<f64>, Sense, f64)>,
    pub lo: Vec<f64>,
    pub hi: Vec<f64>,
}

impl Lp {
    pub(crate) fn solve(&self) -> (LpStatus, Vec<f64>, f64) {
        let n = self.c.len();
        // Variables: x_j = lo_j + y_j (lo finite), x_j = hi_j - y_j (only hi finite), x_j = y+ - y- (free).
        enum Map {
            Lo(usize, f64),
            Hi(usize, f64),
            Free(usize, usize),
        }
        let mut maps = Vec::with_capacity(n);
        let mut m = 0usize;
        for j in 0..n {
            if self.lo[j] > self.hi[j] + 1e-12 {
                return (LpStatus::Infeasible, vec![0.0; n], 0.0);
            }
            if self.lo[j].is_finite() {
                maps.push(Map::Lo(m, self.lo[j]));
                m += 1;
            } else if self.hi[j].is_finite() {
                maps.push(Map::Hi(m, self.hi[j]));
                m += 1;
            } else {
                maps.push(Map::Free(m, m + 1));
                m += 2;
            }
        }
        // Rows in y: a·x = Σ a_j (lo_j + y_j) …
        let mut rows: Vec<(Vec<f64>, Sense, f64)> = Vec::new();
        let tr = |a: &[f64], b: f64| -> (Vec<f64>, f64) {
            let mut ay = vec![0.0; m];
            let mut bb = b;
            for (j, mp) in maps.iter().enumerate() {
                match *mp {
                    Map::Lo(k, l) => {
                        ay[k] += a[j];
                        bb -= a[j] * l;
                    }
                    Map::Hi(k, h) => {
                        ay[k] -= a[j];
                        bb -= a[j] * h;
                    }
                    Map::Free(p, q) => {
                        ay[p] += a[j];
                        ay[q] -= a[j];
                    }
                }
            }
            (ay, bb)
        };
        for (a, s, b) in &self.rows {
            let (ay, bb) = tr(a, *b);
            rows.push((ay, *s, bb));
        }
        // Upper bounds of variables with both bounds.
        for (j, mp) in maps.iter().enumerate() {
            if let Map::Lo(k, l) = *mp {
                if self.hi[j].is_finite() {
                    let mut a = vec![0.0; m];
                    a[k] = 1.0;
                    rows.push((a, Sense::Le, self.hi[j] - l));
                }
            }
        }
        let (cy, c0) = {
            let (cy, b) = tr(&self.c, 0.0);
            (cy, -b)
        };
        let (st, y) = simplex(&cy, &rows, m);
        let mut x = vec![0.0; n];
        for (j, mp) in maps.iter().enumerate() {
            x[j] = match *mp {
                Map::Lo(k, l) => l + y[k],
                Map::Hi(k, h) => h - y[k],
                Map::Free(p, q) => y[p] - y[q],
            };
        }
        let obj = self.c.iter().zip(&x).map(|(a, b)| a * b).sum::<f64>();
        let _ = c0;
        (st, x, obj)
    }
}

/// min c·y, rows, y ≥ 0.
fn simplex(c: &[f64], rows: &[(Vec<f64>, Sense, f64)], m: usize) -> (LpStatus, Vec<f64>) {
    let eps = 1e-9;
    let nr = rows.len();
    // Columns: y (m), slack/surplus (one per non-equality row), artificial (per ≥ / = row, and ≤ rows with b < 0).
    let mut slack_col = vec![None; nr];
    let mut art_col = vec![None; nr];
    let mut ncol = m;
    let mut norm: Vec<(Vec<f64>, Sense, f64)> = Vec::with_capacity(nr);
    for (a, s, b) in rows {
        let (mut a, mut s, mut b) = (a.clone(), *s, *b);
        if b < 0.0 {
            a.iter_mut().for_each(|v| *v = -*v);
            b = -b;
            s = match s {
                Sense::Le => Sense::Ge,
                Sense::Ge => Sense::Le,
                Sense::Eq => Sense::Eq,
            };
        }
        norm.push((a, s, b));
    }
    for (i, (_, s, _)) in norm.iter().enumerate() {
        if *s != Sense::Eq {
            slack_col[i] = Some(ncol);
            ncol += 1;
        }
    }
    let first_art = ncol;
    for (i, (_, s, _)) in norm.iter().enumerate() {
        if *s != Sense::Le {
            art_col[i] = Some(ncol);
            ncol += 1;
        }
    }
    let w = ncol + 1; // last column: right-hand side
    let mut tab = vec![vec![0.0; w]; nr];
    let mut basis = vec![0usize; nr];
    for (i, (a, s, b)) in norm.iter().enumerate() {
        tab[i][..m].copy_from_slice(&a[..m]);
        if let Some(k) = slack_col[i] {
            tab[i][k] = if *s == Sense::Le { 1.0 } else { -1.0 };
        }
        if let Some(k) = art_col[i] {
            tab[i][k] = 1.0;
            basis[i] = k;
        } else {
            basis[i] = slack_col[i].unwrap_or(0);
        }
        tab[i][w - 1] = *b;
    }
    let pivot = |tab: &mut Vec<Vec<f64>>, obj: &mut Vec<f64>, r: usize, k: usize| {
        let p = tab[r][k];
        for v in tab[r].iter_mut() {
            *v /= p;
        }
        let row = tab[r].clone();
        for (i, t) in tab.iter_mut().enumerate() {
            if i != r && t[k].abs() > 0.0 {
                let f = t[k];
                for (a, b) in t.iter_mut().zip(&row) {
                    *a -= f * b;
                }
            }
        }
        let f = obj[k];
        if f != 0.0 {
            for (a, b) in obj.iter_mut().zip(&row) {
                *a -= f * b;
            }
        }
    };
    // Reduced costs row: obj[j] = c_j - z_j; obj[w-1] = -objective.
    let run = |tab: &mut Vec<Vec<f64>>, basis: &mut Vec<usize>, obj: &mut Vec<f64>, allowed: usize| -> Result<(), LpStatus> {
        for _ in 0..50_000 {
            let Some(k) = (0..allowed).find(|&j| obj[j] < -eps) else { return Ok(()) };
            let mut best: Option<(usize, f64)> = None;
            for (i, t) in tab.iter().enumerate() {
                if t[k] > eps {
                    let ratio = t[w - 1] / t[k];
                    match best {
                        Some((bi, br)) if ratio > br + 1e-12 || ((ratio - br).abs() <= 1e-12 && basis[i] > basis[bi]) => {}
                        _ => best = Some((i, ratio)),
                    }
                }
            }
            let Some((r, _)) = best else { return Err(LpStatus::Unbounded) };
            pivot(tab, obj, r, k);
            basis[r] = k;
        }
        Ok(())
    };
    // Phase 1.
    if art_col.iter().any(|a| a.is_some()) {
        let mut obj = vec![0.0; w];
        for (i, a) in art_col.iter().enumerate() {
            if a.is_some() {
                for j in 0..w {
                    if j < first_art || j == w - 1 {
                        obj[j] -= tab[i][j];
                    }
                }
            }
        }
        let _ = run(&mut tab, &mut basis, &mut obj, ncol);
        if -obj[w - 1] > 1e-7 * (1.0 + norm.iter().map(|r| r.2.abs()).fold(0.0, f64::max)) {
            return (LpStatus::Infeasible, vec![0.0; m]);
        }
        // Drive artificial variables out of the basis.
        for i in 0..nr {
            if basis[i] >= first_art {
                if let Some(k) = (0..first_art).find(|&j| tab[i][j].abs() > eps) {
                    let mut dummy = vec![0.0; w];
                    pivot(&mut tab, &mut dummy, i, k);
                    basis[i] = k;
                }
            }
        }
    }
    // Phase 2 (artificial columns are not allowed to enter).
    let mut obj = vec![0.0; w];
    obj[..m].copy_from_slice(&c[..m]);
    for i in 0..nr {
        let b = basis[i];
        let f = obj[b];
        if f != 0.0 {
            for j in 0..w {
                obj[j] -= f * tab[i][j];
            }
        }
    }
    if let Err(e) = run(&mut tab, &mut basis, &mut obj, first_art) {
        return (e, vec![0.0; m]);
    }
    let mut y = vec![0.0; m];
    for i in 0..nr {
        if basis[i] < m {
            y[basis[i]] = tab[i][w - 1];
        }
    }
    (LpStatus::Optimal, y)
}

// ───────────────────────── solving

/// The linear model at x0 when the problem is linear: (objective coefficients, constraint rows a·x (sense) b).
fn linearize(p: &mut Problem, x0: &[f64]) -> Option<(Vec<f64>, Vec<(Vec<f64>, Sense, f64)>)> {
    let n = x0.len();
    let (f0, g0) = p.eval(x0)?;
    let mut cf = vec![0.0; n];
    let mut cg = vec![vec![0.0; n]; g0.len()];
    for j in 0..n {
        let h = (x0[j].abs() * 1e-3).max(1.0);
        let mut x = x0.to_vec();
        x[j] += h;
        let (f1, g1) = p.eval(&x)?;
        x[j] += h;
        let (f2, g2) = p.eval(&x)?;
        let near = |a: f64, b: f64| (a - b).abs() <= 1e-7 * (1.0 + a.abs().max(b.abs()));
        let d1 = (f1 - f0) / h;
        if !near(d1, (f2 - f1) / h) {
            return None;
        }
        cf[j] = d1;
        for i in 0..g0.len() {
            let d = (g1[i] - g0[i]) / h;
            if !near(d, (g2[i] - g1[i]) / h) {
                return None;
            }
            cg[i][j] = d;
        }
    }
    // A second point, off the axes, must agree too.
    let x1: Vec<f64> = x0.iter().enumerate().map(|(j, v)| v + 1.0 + 0.37 * j as f64).collect();
    let (f1, g1) = p.eval(&x1)?;
    let pred = |c: &[f64], v0: f64| v0 + c.iter().zip(x0.iter().zip(&x1)).map(|(a, (u, w))| a * (w - u)).sum::<f64>();
    let close = |a: f64, b: f64| (a - b).abs() <= 1e-6 * (1.0 + a.abs().max(b.abs()));
    if !close(pred(&cf, f0), f1) {
        return None;
    }
    for i in 0..g0.len() {
        if !close(pred(&cg[i], g0[i]), g1[i]) {
            return None;
        }
    }
    // g_i(x) = g0_i + a_i·(x − x0) (≤ 0 or = 0) → a_i·x (sense) a_i·x0 − g0_i
    let rows = cg
        .iter()
        .zip(&g0)
        .zip(&p.cons)
        .map(|((a, g), c)| {
            let b = a.iter().zip(x0).map(|(u, v)| u * v).sum::<f64>() - g;
            (a.clone(), if c.sense == Sense::Eq { Sense::Eq } else { Sense::Le }, b)
        })
        .collect();
    Some((cf, rows))
}

struct Relaxed {
    x: Vec<f64>,
    obj: f64,
}

enum Relax {
    Linear(Vec<f64>, Vec<(Vec<f64>, Sense, f64)>),
    NonLinear,
}

/// Minimizes over the box [lo, hi] with the problem's constraints. None = no feasible point found.
fn relax(p: &mut Problem, how: &Relax, lo: &[f64], hi: &[f64], start: &[f64], precision: f64, multistart: bool, seed: u64, unbounded: &mut bool) -> Option<Relaxed> {
    match how {
        Relax::Linear(c, rows) => {
            let lp = Lp { c: c.clone(), rows: rows.clone(), lo: lo.to_vec(), hi: hi.to_vec() };
            let (st, x, obj) = lp.solve();
            match st {
                LpStatus::Optimal => Some(Relaxed { x, obj }),
                LpStatus::Unbounded => {
                    *unbounded = true;
                    None
                }
                LpStatus::Infeasible => None,
            }
        }
        Relax::NonLinear => {
            let mut best: Option<Relaxed> = None;
            let mut rng = Rng::new(seed);
            let starts = if multistart { 12 } else { 1 };
            for k in 0..starts {
                let mut x0 = start.to_vec();
                if k > 0 {
                    for j in 0..x0.len() {
                        let (a, b) = (if lo[j].is_finite() { lo[j] } else { start[j] - 10.0 * (start[j].abs() + 1.0) }, if hi[j].is_finite() { hi[j] } else { start[j] + 10.0 * (start[j].abs() + 1.0) });
                        x0[j] = a + (b - a) * rng.next();
                    }
                }
                p.clamp(&mut x0, lo, hi);
                if let Some(r) = augmented(p, &x0, lo, hi, precision, unbounded) {
                    if best.as_ref().is_none_or(|b| r.obj < b.obj - 1e-12) {
                        best = Some(r);
                    }
                }
                if p.limit.over(p.evals) {
                    break;
                }
            }
            best
        }
    }
}

/// Augmented Lagrangian; the inner minimization is a projected gradient with Barzilai–Borwein steps.
fn augmented(p: &mut Problem, x0: &[f64], lo: &[f64], hi: &[f64], precision: f64, unbounded: &mut bool) -> Option<Relaxed> {
    let n = x0.len();
    let mc = p.cons.len();
    let eqs: Vec<bool> = p.cons.iter().map(|c| c.sense == Sense::Eq).collect();
    let mut lam = vec![0.0; mc];
    let mut mu = 10.0;
    let mut x = x0.to_vec();
    let mut last_viol = f64::INFINITY;
    let lagr = |f: f64, g: &[f64], lam: &[f64], mu: f64| -> f64 {
        let mut v = f;
        for i in 0..g.len() {
            if eqs[i] {
                v += lam[i] * g[i] + 0.5 * mu * g[i] * g[i];
            } else {
                let t = (lam[i] + mu * g[i]).max(0.0);
                v += (t * t - lam[i] * lam[i]) / (2.0 * mu);
            }
        }
        v
    };
    let mut fx = None;
    for _outer in 0..40 {
        // Inner loop.
        let val = |p: &mut Problem, x: &[f64], lam: &[f64], mu: f64| -> Option<(f64, f64, Vec<f64>)> {
            let (f, g) = p.eval(x)?;
            Some((lagr(f, &g, lam, mu), f, g))
        };
        let (mut lv, _, _) = val(p, &x, &lam, mu)?;
        let mut step = 1.0;
        let mut prev: Option<(Vec<f64>, Vec<f64>)> = None;
        for _ in 0..300 {
            // Gradient by central differences.
            let mut grad = vec![0.0; n];
            for j in 0..n {
                let h = 1e-6 * x[j].abs().max(1.0);
                let mut xp = x.clone();
                xp[j] = (x[j] + h).min(hi[j]);
                let mut xm = x.clone();
                xm[j] = (x[j] - h).max(lo[j]);
                let d = xp[j] - xm[j];
                if d <= 0.0 {
                    continue;
                }
                let (a, _, _) = val(p, &xp, &lam, mu)?;
                let (b, _, _) = val(p, &xm, &lam, mu)?;
                grad[j] = (a - b) / d;
            }
            if let Some((px, pg)) = &prev {
                let s: Vec<f64> = x.iter().zip(px).map(|(a, b)| a - b).collect();
                let y: Vec<f64> = grad.iter().zip(pg).map(|(a, b)| a - b).collect();
                let sy: f64 = s.iter().zip(&y).map(|(a, b)| a * b).sum();
                let ss: f64 = s.iter().map(|a| a * a).sum();
                if sy > 1e-16 {
                    step = (ss / sy).clamp(1e-10, 1e10);
                }
            }
            // Projected step with backtracking.
            let mut moved = false;
            let mut t = step;
            for _ in 0..40 {
                let mut xn: Vec<f64> = x.iter().zip(&grad).map(|(a, g)| a - t * g).collect();
                p.clamp(&mut xn, lo, hi);
                let dec: f64 = grad.iter().zip(xn.iter().zip(&x)).map(|(g, (a, b))| g * (a - b)).sum();
                if let Some((nv, _, _)) = val(p, &xn, &lam, mu) {
                    if nv <= lv + 1e-4 * dec {
                        prev = Some((x.clone(), grad.clone()));
                        let change = xn.iter().zip(&x).map(|(a, b)| (a - b).abs()).fold(0.0, f64::max);
                        let gain = lv - nv;
                        x = xn;
                        lv = nv;
                        moved = change > precision * 1e-3 * (1.0 + x.iter().map(|v| v.abs()).fold(0.0, f64::max)) && gain.abs() > 1e-15;
                        break;
                    }
                }
                t *= 0.5;
            }
            if lv < -1e30 || x.iter().any(|v| v.abs() > 1e30) {
                *unbounded = true;
                return None;
            }
            if !moved || p.limit.over(p.evals) {
                break;
            }
        }
        let (f, g) = p.eval(&x)?;
        let viol = p.violation(&g);
        fx = Some(f);
        if viol <= precision.max(1e-9) * 10.0 {
            break;
        }
        for i in 0..mc {
            lam[i] = if eqs[i] { lam[i] + mu * g[i] } else { (lam[i] + mu * g[i]).max(0.0) };
        }
        if viol > 0.25 * last_viol {
            mu *= 10.0;
        }
        last_viol = viol;
        if p.limit.over(p.evals) || mu > 1e12 {
            break;
        }
    }
    let (_, g) = p.eval(&x)?;
    if p.violation(&g) > precision.max(1e-9) * 100.0 * (1.0 + x.iter().map(|v| v.abs()).fold(0.0, f64::max)) {
        return None;
    }
    let _ = fx;
    let (f, _) = p.eval(&x)?;
    p.multipliers = lam;
    Some(Relaxed { x, obj: f })
}

/// A small, seedable generator (xorshift64*).
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Rng {
        Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }
    /// Uniform in [0, 1).
    pub fn next(&mut self) -> f64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        (x.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11) as f64 / (1u64 << 53) as f64
    }
}

/// The evolutionary method: a genetic search over the box (variables without bounds get a box around
/// their start), with tournament choice, blend crossover, mutation, a penalty for broken constraints
/// and the best members carried over. Integer variables are rounded; all-different groups are kept
/// permutations. Stops at the iteration or time limit, or after `no_improve` seconds (or 200
/// generations) without a better member. None = no member met the constraints.
fn evolve(p: &mut Problem, lo: &[f64], hi: &[f64], start: &[f64], m: &SolverModel, cut: &mut bool) -> Option<Relaxed> {
    let n = start.len();
    let size = m.population.clamp(4, 2000) as usize;
    let rate = if m.mutation.is_finite() { m.mutation.clamp(0.0, 1.0) } else { 0.075 };
    let mut rng = Rng::new(m.seed.max(1));
    let (a, b): (Vec<f64>, Vec<f64>) = (0..n)
        .map(|j| {
            let w = 10.0 * (start[j].abs() + 1.0);
            let a = if lo[j].is_finite() { lo[j] } else if hi[j].is_finite() { hi[j].min(start[j]) - w } else { start[j] - w };
            let b = if hi[j].is_finite() { hi[j] } else { a.max(start[j]) + w };
            (a, b.max(a))
        })
        .unzip();
    let difs = p.difs.clone();
    let ints = p.ints.clone();
    let fix = |x: &mut Vec<f64>, rng: &mut Rng| {
        for j in 0..n {
            x[j] = x[j].max(a[j]).min(b[j]);
            if ints[j] {
                x[j] = x[j].round().max(a[j].ceil()).min(b[j].floor().max(a[j].ceil()));
            }
        }
        // An all-different group: its values in rank order become 1‥k (ties broken at random).
        for g in &difs {
            let mut order: Vec<(f64, usize)> = g.iter().map(|&j| (x[j] + rng.next() * 1e-6, j)).collect();
            order.sort_by(|u, v| u.0.total_cmp(&v.0));
            for (k, (_, j)) in order.into_iter().enumerate() {
                x[j] = (k + 1) as f64;
            }
        }
    };
    // Fitness: the objective, and the constraint violation ranked first (a feasible member always wins).
    let score = |p: &mut Problem, x: &[f64]| -> (f64, f64) {
        match p.eval(x) {
            Some((f, g)) => (p.violation(&g), if f.is_finite() { f } else { f64::INFINITY }),
            None => (f64::INFINITY, f64::INFINITY),
        }
    };
    let better = |u: (f64, f64), v: (f64, f64)| -> bool {
        let tol = 1e-7;
        match (u.0 <= tol, v.0 <= tol) {
            (true, true) => u.1 < v.1,
            (true, false) => true,
            (false, true) => false,
            (false, false) => u.0 < v.0,
        }
    };
    let mut pop: Vec<(Vec<f64>, (f64, f64))> = Vec::with_capacity(size);
    for k in 0..size {
        let mut x: Vec<f64> = if k == 0 { start.to_vec() } else { (0..n).map(|j| a[j] + (b[j] - a[j]) * rng.next()).collect() };
        fix(&mut x, &mut rng);
        let s = score(p, &x);
        pop.push((x, s));
        if p.limit.over(p.evals) {
            *cut = true;
            break;
        }
    }
    let best_of = |pop: &[(Vec<f64>, (f64, f64))]| -> usize { (0..pop.len()).fold(0, |bi, i| if better(pop[i].1, pop[bi].1) { i } else { bi }) };
    let mut best = pop[best_of(&pop)].clone();
    let mut still = 0u32;
    #[cfg(not(target_arch = "wasm32"))]
    let mut since = std::time::Instant::now();
    let elite = (size / 10).max(1);
    while !*cut {
        pop.sort_by(|u, v| if better(u.1, v.1) { std::cmp::Ordering::Less } else if better(v.1, u.1) { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Equal });
        let mut next: Vec<(Vec<f64>, (f64, f64))> = pop[..elite.min(pop.len())].to_vec();
        let pick = |rng: &mut Rng, pop: &[(Vec<f64>, (f64, f64))]| -> usize {
            let i = (rng.next() * pop.len() as f64) as usize % pop.len();
            let j = (rng.next() * pop.len() as f64) as usize % pop.len();
            if better(pop[i].1, pop[j].1) { i } else { j }
        };
        while next.len() < size {
            let (u, v) = (pick(&mut rng, &pop), pick(&mut rng, &pop));
            let mut x: Vec<f64> = (0..n)
                .map(|j| {
                    let t = rng.next() * 1.5 - 0.25;
                    pop[u].0[j] + t * (pop[v].0[j] - pop[u].0[j])
                })
                .collect();
            for j in 0..n {
                if rng.next() < rate {
                    // Half the mutations are small steps, half are a new value anywhere in the box.
                    x[j] = if rng.next() < 0.5 { x[j] + (rng.next() - 0.5) * 0.2 * (b[j] - a[j]) } else { a[j] + (b[j] - a[j]) * rng.next() };
                }
            }
            fix(&mut x, &mut rng);
            let s = score(p, &x);
            next.push((x, s));
            if p.limit.over(p.evals) {
                *cut = true;
                break;
            }
        }
        pop = next;
        let i = best_of(&pop);
        if better(pop[i].1, best.1) && (best.1 .0 > 1e-7 || best.1 .1 - pop[i].1 .1 > m.precision.max(1e-12) * (1.0 + best.1 .1.abs())) {
            best = pop[i].clone();
            still = 0;
            #[cfg(not(target_arch = "wasm32"))]
            {
                since = std::time::Instant::now();
            }
        } else {
            still += 1;
        }
        #[cfg(not(target_arch = "wasm32"))]
        if m.no_improve > 0.0 && since.elapsed().as_secs_f64() > m.no_improve {
            break;
        }
        if still >= 200 {
            break;
        }
    }
    (best.1 .0 <= 1e-7).then(|| Relaxed { obj: best.1 .1, x: best.0 })
}

/// Branch and bound over the relaxation for integer variables.
#[allow(clippy::too_many_arguments)]
fn branch(p: &mut Problem, how: &Relax, lo: Vec<f64>, hi: Vec<f64>, start: &[f64], m: &SolverModel, best: &mut Option<Relaxed>, nodes: &mut u32, unbounded: &mut bool, cut: &mut bool) {
    *nodes += 1;
    if *nodes > 20_000 || p.limit.over(p.evals) {
        *cut = true;
        return;
    }
    let Some(r) = relax(p, how, &lo, &hi, start, m.precision, m.multistart && *nodes == 1, m.seed, unbounded) else { return };
    if let Some(b) = best {
        let tol = (m.int_tolerance / 100.0) * b.obj.abs().max(1e-9);
        if r.obj >= b.obj - tol.max(1e-9) {
            return;
        }
    }
    let frac = |v: f64| (v - v.round()).abs();
    let pick = (0..r.x.len()).filter(|&j| p.ints[j] && frac(r.x[j]) > 1e-6).max_by(|&a, &b| frac(r.x[a]).partial_cmp(&frac(r.x[b])).unwrap_or(std::cmp::Ordering::Equal));
    let Some(j) = pick else {
        let mut x = r.x.clone();
        for k in 0..x.len() {
            if p.ints[k] {
                x[k] = x[k].round();
            }
        }
        // All-different groups must hold.
        let ok = p.difs.iter().all(|g| {
            let mut v: Vec<i64> = g.iter().map(|&k| x[k] as i64).collect();
            v.sort_unstable();
            v.windows(2).all(|w| w[0] != w[1])
        });
        if ok {
            *best = Some(Relaxed { x, obj: r.obj });
        }
        return;
    };
    let v = r.x[j];
    let (mut hi1, mut lo2) = (hi.clone(), lo.clone());
    hi1[j] = v.floor();
    lo2[j] = v.ceil();
    // The nearer side first.
    if v - v.floor() < 0.5 {
        branch(p, how, lo.clone(), hi1, &r.x, m, best, nodes, unbounded, cut);
        branch(p, how, lo2, hi, &r.x, m, best, nodes, unbounded, cut);
    } else {
        branch(p, how, lo2, hi.clone(), &r.x, m, best, nodes, unbounded, cut);
        branch(p, how, lo, hi1, &r.x, m, best, nodes, unbounded, cut);
    }
}

fn permutations(k: usize) -> Vec<Vec<usize>> {
    let mut out = Vec::new();
    let mut a: Vec<usize> = (1..=k).collect();
    fn heap(n: usize, a: &mut Vec<usize>, out: &mut Vec<Vec<usize>>) {
        if n <= 1 {
            out.push(a.clone());
            return;
        }
        for i in 0..n {
            heap(n - 1, a, out);
            if n % 2 == 0 {
                a.swap(i, n - 1);
            } else {
                a.swap(0, n - 1);
            }
        }
    }
    heap(k, &mut a, &mut out);
    out
}

impl Problem {
    fn multipliers_len(&self) -> usize {
        self.cons.len()
    }
}

/// Solves the model on sheet `si`. The workbook is not changed.
pub fn solve(wb: &Workbook, si: usize, m: &SolverModel) -> Result<Solution, String> {
    let mut p = Problem::new(wb, si, m)?;
    let n = p.vars.len();
    let original: Vec<f64> = p.vars.iter().map(|k| p.num(*k).unwrap_or(0.0)).collect();
    let original_objective = p.num(p.obj).ok_or("invalid: the objective cell does not hold a number")?;
    if p.t.doc.sheets[p.obj.0].get(p.obj.1, p.obj.2).is_none_or(|c| c.formula.is_none()) {
        return Err("invalid: the objective cell must contain a formula".into());
    }
    let mut start = original.clone();
    let (lo, hi) = (p.lower.clone(), p.upper.clone());
    p.clamp(&mut start, &lo, &hi);
    let want_linear = m.method != "grg" && m.method != "evo";
    let lin = if want_linear { linearize(&mut p, &start) } else { None };
    if m.method == "simplex" && lin.is_none() {
        return Err("invalid: the model is not linear; choose the non-linear method".into());
    }
    let linear = lin.is_some();
    let how = match lin {
        Some((c, rows)) => Relax::Linear(c, rows),
        None => Relax::NonLinear,
    };
    let mut unbounded = false;
    let mut cut = false;
    let mut best: Option<Relaxed> = None;
    if m.method == "evo" {
        best = evolve(&mut p, &lo, &hi, &start, m, &mut cut);
    } else if !p.difs.is_empty() && p.difs.iter().all(|g| g.len() <= 7) && p.difs.iter().map(|g| g.len()).product::<usize>() <= 5040 {
        // Every permutation of each group: the group's variables are fixed, the rest is solved.
        let groups = p.difs.clone();
        let perms: Vec<Vec<Vec<usize>>> = groups.iter().map(|g| permutations(g.len())).collect();
        let mut idx = vec![0usize; groups.len()];
        loop {
            let (mut l, mut h) = (lo.clone(), hi.clone());
            for (gi, g) in groups.iter().enumerate() {
                for (k, &j) in g.iter().enumerate() {
                    l[j] = perms[gi][idx[gi]][k] as f64;
                    h[j] = l[j];
                }
            }
            let mut nodes = 0;
            let mut local: Option<Relaxed> = None;
            branch(&mut p, &how, l, h, &start, m, &mut local, &mut nodes, &mut unbounded, &mut cut);
            if let Some(r) = local {
                if best.as_ref().is_none_or(|b| r.obj < b.obj) {
                    best = Some(r);
                }
            }
            // Next combination.
            let mut gi = 0;
            loop {
                if gi == groups.len() {
                    break;
                }
                idx[gi] += 1;
                if idx[gi] < perms[gi].len() {
                    break;
                }
                idx[gi] = 0;
                gi += 1;
            }
            if gi == groups.len() || p.limit.over(p.evals) {
                if p.limit.over(p.evals) {
                    cut = true;
                }
                break;
            }
        }
    } else if !p.difs.is_empty() {
        return Err("invalid: an all-different group may have 7 cells at most".into());
    } else if p.ints.iter().any(|&b| b) {
        let mut nodes = 0;
        branch(&mut p, &how, lo.clone(), hi.clone(), &start, m, &mut best, &mut nodes, &mut unbounded, &mut cut);
    } else {
        best = relax(&mut p, &how, &lo, &hi, &start, m.precision, m.multistart, m.seed, &mut unbounded);
        if p.limit.over(p.evals) {
            cut = true;
        }
    }
    let objective_cell = p.obj;
    let integer = p.ints.clone();
    let iterations = p.evals;
    let Some(best) = best else {
        let status = if unbounded { Status::Unbounded } else if cut { Status::Limit } else { Status::Infeasible };
        let status = if status == Status::Limit { Status::Infeasible } else { status };
        return Ok(Solution {
            status,
            cells: p.vars.clone(),
            original: original.clone(),
            values: original,
            objective: original_objective,
            original_objective,
            linear,
            iterations,
            reduced: vec![],
            duals: vec![],
            coeffs: vec![],
            rows: vec![],
            limits: vec![],
            objective_cell,
            integer,
        });
    };
    let x = best.x.clone();
    let _ = p.eval(&x);
    let objective = p.num(p.obj).unwrap_or(f64::NAN);
    let rows: Vec<RowInfo> = p
        .cons
        .clone()
        .iter()
        .map(|c| RowInfo {
            cell: c.lhs,
            op: c.op.clone(),
            rhs_text: c.rhs_text.clone(),
            left: p.num(c.lhs).unwrap_or(f64::NAN),
            right: match c.rhs {
                Rhs::Num(v) => v,
                Rhs::Cell(k) => p.num(k).unwrap_or(f64::NAN),
            },
        })
        .collect();
    // Sensitivity: for linear models by re-solving with small changes; otherwise from gradients and multipliers.
    let (mut reduced, mut duals, mut coeffs) = (vec![0.0; n], vec![0.0; rows.len()], vec![]);
    // The user's objective is sign × the internal (minimized) one.
    let sgn = if p.sign == 0.0 { 1.0 } else { p.sign };
    match &how {
        Relax::Linear(c, lrows) if !integer.iter().any(|&b| b) => {
            coeffs = c.iter().map(|v| v * if p.sign == 0.0 { 0.0 } else { p.sign }).collect();
            let base = best.obj;
            for (i, row) in lrows.iter().enumerate() {
                let d = 1e-4 * row.2.abs().max(1.0);
                let mut rr = lrows.clone();
                rr[i].2 += d;
                let lp = Lp { c: c.clone(), rows: rr, lo: lo.clone(), hi: hi.clone() };
                let (st, _, o) = lp.solve();
                // Shadow price: ∂objective/∂(right-hand side of the row).
                duals[i] = if st == LpStatus::Optimal { sgn * (o - base) / d } else { 0.0 };
            }
            for j in 0..n {
                // A variable at a bound: the objective's rate when it is pushed off the bound.
                let at_lo = (x[j] - lo[j]).abs() < 1e-9;
                let at_hi = (hi[j] - x[j]).abs() < 1e-9;
                if !(at_lo || at_hi) {
                    continue;
                }
                let d = 1e-4 * x[j].abs().max(1.0);
                let (mut l2, mut h2) = (lo.clone(), hi.clone());
                if at_lo {
                    l2[j] = x[j] + d;
                } else {
                    h2[j] = x[j] - d;
                }
                let lp = Lp { c: c.clone(), rows: lrows.clone(), lo: l2, hi: h2 };
                let (st, _, o) = lp.solve();
                if st == LpStatus::Optimal {
                    reduced[j] = sgn * (o - base) / d * if at_lo { 1.0 } else { -1.0 };
                }
            }
        }
        _ => {
            // Reduced gradient: the objective's gradient at the solution; multipliers from the last run.
            let (f0, _) = p.eval(&x).unwrap_or((0.0, vec![]));
            for j in 0..n {
                let h = 1e-6 * x[j].abs().max(1.0);
                let mut xp = x.clone();
                xp[j] += h;
                if let Some((f1, _)) = p.eval(&xp) {
                    reduced[j] = sgn * (f1 - f0) / h;
                }
            }
            if p.multipliers.len() == p.multipliers_len() {
                // g = lhs − rhs (≤, =) or rhs − lhs (≥), so ∂F*/∂rhs = −λ or +λ.
                duals = p.multipliers.iter().zip(&p.cons).map(|(v, c)| if c.sense == Sense::Ge { v * sgn } else { -v * sgn }).collect();
            }
            let _ = p.eval(&x);
        }
    }
    // Limits: each variable alone, the others fixed, as far as the constraints allow.
    let mut limits = Vec::with_capacity(n);
    for j in 0..n {
        let feasible = |p: &mut Problem, v: f64| -> Option<f64> {
            let mut xx = x.clone();
            xx[j] = v;
            let (_, g) = p.eval(&xx)?;
            (p.violation(&g) <= 1e-7 * (1.0 + v.abs())).then(|| p.num(p.obj).unwrap_or(f64::NAN))
        };
        let far = |p: &mut Problem, dir: f64| -> (f64, f64) {
            let bound = if dir < 0.0 { lo[j] } else { hi[j] };
            let mut good = x[j];
            let mut good_obj = feasible(p, good).unwrap_or(objective);
            if bound.is_finite() {
                if let Some(o) = feasible(p, bound) {
                    return (bound, o);
                }
            }
            let mut step = x[j].abs().max(1.0);
            let mut bad = None;
            for _ in 0..60 {
                let mut v = good + dir * step;
                if bound.is_finite() && (v - bound) * dir > 0.0 {
                    v = bound;
                }
                match feasible(p, v) {
                    Some(o) => {
                        good = v;
                        good_obj = o;
                        if v == bound {
                            break;
                        }
                        step *= 2.0;
                    }
                    None => {
                        bad = Some(v);
                        break;
                    }
                }
            }
            if let Some(mut b) = bad {
                for _ in 0..50 {
                    let mid = 0.5 * (good + b);
                    match feasible(p, mid) {
                        Some(o) => {
                            good = mid;
                            good_obj = o;
                        }
                        None => b = mid,
                    }
                }
            }
            (good, good_obj)
        };
        let (l, lo_obj) = far(&mut p, -1.0);
        let (u, up_obj) = far(&mut p, 1.0);
        limits.push((l, lo_obj, u, up_obj));
    }
    let _ = p.eval(&x);
    let status = if cut && m.method != "evo" { Status::Limit } else if linear { Status::Optimal } else { Status::Converged };
    Ok(Solution {
        status,
        cells: p.vars.clone(),
        original,
        values: x,
        objective,
        original_objective,
        linear,
        iterations,
        reduced,
        duals,
        coeffs,
        rows,
        limits,
        objective_cell,
        integer,
    })
}

// ───────────────────────── reports

/// A label for a cell: the nearest text to its left and the nearest text above it.
pub fn label(doc: &Doc, k: Key) -> String {
    let s = &doc.sheets[k.0];
    let text = |r: u32, c: u32| match s.value(r, c) {
        Value::Str(t) if !t.trim().is_empty() => Some(t.trim().to_string()),
        _ => None,
    };
    let left = (0..k.2).rev().find_map(|c| text(k.1, c));
    let up = (0..k.1).rev().take(200).find_map(|r| text(r, k.2));
    match (left, up) {
        (Some(a), Some(b)) => format!("{a} {b}"),
        (Some(a), None) => a,
        (None, Some(b)) => b,
        (None, None) => String::new(),
    }
}

fn abs_name(doc: &Doc, home: usize, k: Key) -> String {
    let r = Rect::new(k.1, k.2, k.1, k.2);
    let a = format!("${}${}", crate::addr::col_name(r.c1), r.r1 + 1);
    if k.0 == home {
        a
    } else {
        format!("'{}'!{a}", doc.sheets[k.0].name.replace('\'', "''"))
    }
}

/// The report rows (text and numbers): answer, sensitivity or limits.
pub fn report(doc_before: &Doc, home: usize, m: &SolverModel, s: &Solution, kind: &str, ko: bool) -> Vec<Vec<Value>> {
    let tx = |en: &str, k: &str| Value::Str(if ko { k } else { en }.to_string());
    let num = Value::Num;
    let name = |k: Key| Value::Str(abs_name(doc_before, home, k));
    let lab = |k: Key| Value::Str(label(doc_before, k));
    let mut out: Vec<Vec<Value>> = Vec::new();
    let goal = match m.goal.as_str() {
        "min" => tx("Min", "최소"),
        "value" => tx("Value of", "지정값"),
        _ => tx("Max", "최대"),
    };
    match kind {
        "answer" => {
            out.push(vec![tx("Answer Report", "해답 보고서")]);
            out.push(vec![tx(
                &format!("Result: {}", status_text(&s.status, false)),
                &format!("결과: {}", status_text(&s.status, true)),
            )]);
            out.push(vec![tx(&format!("Engine: {}", if s.linear { "Simplex LP" } else { "Nonlinear (GRG)" }), &format!("엔진: {}", if s.linear { "단순 LP" } else { "비선형(GRG)" })), tx(&format!("Evaluations: {}", s.iterations), &format!("계산 횟수: {}", s.iterations))]);
            out.push(vec![]);
            out.push(vec![tx("Objective Cell", "목표 셀"), goal]);
            out.push(vec![tx("Cell", "셀"), tx("Name", "이름"), tx("Original Value", "원래 값"), tx("Final Value", "최종 값")]);
            out.push(vec![name(s.objective_cell), lab(s.objective_cell), num(s.original_objective), num(s.objective)]);
            out.push(vec![]);
            out.push(vec![tx("Variable Cells", "변수 셀")]);
            out.push(vec![tx("Cell", "셀"), tx("Name", "이름"), tx("Original Value", "원래 값"), tx("Final Value", "최종 값"), tx("Integer", "정수")]);
            for (i, k) in s.cells.iter().enumerate() {
                out.push(vec![name(*k), lab(*k), num(s.original[i]), num(s.values[i]), if s.integer.get(i).copied().unwrap_or(false) { tx("Integer", "정수") } else { tx("Contin", "연속") }]);
            }
            out.push(vec![]);
            out.push(vec![tx("Constraints", "제한 조건")]);
            out.push(vec![tx("Cell", "셀"), tx("Name", "이름"), tx("Cell Value", "셀 값"), tx("Formula", "수식"), tx("Status", "상태"), tx("Slack", "여유")]);
            for r in &s.rows {
                let slack = (r.left - r.right).abs();
                let binding = slack <= 1e-7 * (1.0 + r.right.abs());
                out.push(vec![
                    name(r.cell),
                    lab(r.cell),
                    num(r.left),
                    Value::Str(format!("{}{}{}", abs_name(doc_before, home, r.cell), r.op, r.rhs_text)),
                    if binding { tx("Binding", "바인딩") } else { tx("Not Binding", "바인딩 안 됨") },
                    num(if binding { 0.0 } else { slack }),
                ]);
            }
        }
        "sensitivity" => {
            out.push(vec![tx("Sensitivity Report", "민감도 보고서")]);
            out.push(vec![]);
            out.push(vec![tx("Variable Cells", "변수 셀")]);
            if s.linear {
                out.push(vec![tx("Cell", "셀"), tx("Name", "이름"), tx("Final Value", "최종 값"), tx("Reduced Cost", "감소 비용"), tx("Objective Coefficient", "목표 계수")]);
            } else {
                out.push(vec![tx("Cell", "셀"), tx("Name", "이름"), tx("Final Value", "최종 값"), tx("Reduced Gradient", "감소 경사")]);
            }
            for (i, k) in s.cells.iter().enumerate() {
                let mut row = vec![name(*k), lab(*k), num(s.values[i]), num(clean(s.reduced.get(i).copied().unwrap_or(0.0)))];
                if s.linear {
                    row.push(num(clean(s.coeffs.get(i).copied().unwrap_or(0.0))));
                }
                out.push(row);
            }
            out.push(vec![]);
            out.push(vec![tx("Constraints", "제한 조건")]);
            if s.linear {
                out.push(vec![tx("Cell", "셀"), tx("Name", "이름"), tx("Final Value", "최종 값"), tx("Shadow Price", "잠재 가격"), tx("Constraint R.H. Side", "제한 조건 우변")]);
            } else {
                out.push(vec![tx("Cell", "셀"), tx("Name", "이름"), tx("Final Value", "최종 값"), tx("Lagrange Multiplier", "라그랑주 승수")]);
            }
            for (i, r) in s.rows.iter().enumerate() {
                let mut row = vec![name(r.cell), lab(r.cell), num(r.left), num(clean(s.duals.get(i).copied().unwrap_or(0.0)))];
                if s.linear {
                    row.push(num(r.right));
                }
                out.push(row);
            }
        }
        _ => {
            out.push(vec![tx("Limits Report", "한계값 보고서")]);
            out.push(vec![]);
            out.push(vec![tx("Objective", "목표"), tx("Cell", "셀"), tx("Name", "이름"), tx("Value", "값")]);
            out.push(vec![Value::Empty, name(s.objective_cell), lab(s.objective_cell), num(s.objective)]);
            out.push(vec![]);
            out.push(vec![tx("Variable", "변수"), tx("Cell", "셀"), tx("Name", "이름"), tx("Value", "값"), tx("Lower Limit", "하한"), tx("Objective Result", "목표 결과"), tx("Upper Limit", "상한"), tx("Objective Result", "목표 결과")]);
            for (i, k) in s.cells.iter().enumerate() {
                let (l, lo, u, uo) = s.limits.get(i).copied().unwrap_or((f64::NAN, f64::NAN, f64::NAN, f64::NAN));
                out.push(vec![Value::Empty, name(*k), lab(*k), num(s.values[i]), num(clean(l)), num(lo), num(clean(u)), num(uo)]);
            }
        }
    }
    out
}

fn clean(v: f64) -> f64 {
    if v.abs() < 1e-9 {
        0.0
    } else {
        (v * 1e9).round() / 1e9
    }
}

pub fn status_text(s: &Status, ko: bool) -> &'static str {
    match (s, ko) {
        (Status::Optimal, false) => "Solver found a solution. All constraints and optimality conditions are satisfied.",
        (Status::Optimal, true) => "해를 찾았습니다. 모든 제한 조건과 최적 조건을 만족합니다.",
        (Status::Converged, false) => "Solver has converged to the current solution. All constraints are satisfied.",
        (Status::Converged, true) => "현재 해로 수렴했습니다. 모든 제한 조건을 만족합니다.",
        (Status::Infeasible, false) => "Solver could not find a feasible solution.",
        (Status::Infeasible, true) => "가능한 해를 찾지 못했습니다.",
        (Status::Unbounded, false) => "The objective cell values do not converge.",
        (Status::Unbounded, true) => "목표 셀 값이 수렴하지 않습니다.",
        (Status::Limit, false) => "Solver stopped at the iteration or time limit; the best point found is kept.",
        (Status::Limit, true) => "반복 횟수나 시간 한도에서 멈췄습니다. 찾은 가장 좋은 값을 남깁니다.",
    }
}

// ───────────────────────── xlsx: the hidden solver_* names

/// "B2:B4,D2" on sheet `name` → "Sheet1!$B$2:$B$4,Sheet1!$D$2" (other sheets' references kept).
fn abs_refs(name: &str, text: &str) -> String {
    text.split(',')
        .map(|part| {
            let part = part.trim();
            if part.contains('!') {
                return part.to_string();
            }
            match crate::addr::Rect::parse(part) {
                Some(r) => {
                    let a = |rr: u32, cc: u32| format!("${}${}", crate::addr::col_name(cc), rr + 1);
                    let body = if r.r1 == r.r2 && r.c1 == r.c2 { a(r.r1, r.c1) } else { format!("{}:{}", a(r.r1, r.c1), a(r.r2, r.c2)) };
                    format!("{}{body}", crate::formula::print_sheet_prefix(name))
                }
                None => part.to_string(),
            }
        })
        .collect::<Vec<_>>()
        .join(",")
}

/// The reverse of [`abs_refs`]: references to the sheet itself lose the sheet and the `$`.
fn local_refs(name: &str, text: &str) -> String {
    let own = crate::formula::print_sheet_prefix(name);
    text.split(',')
        .map(|part| {
            let part = part.trim();
            let body = part.strip_prefix(own.as_str()).or_else(|| part.strip_prefix(&format!("{name}!"))).unwrap_or(part);
            if body.contains('!') {
                body.to_string()
            } else {
                body.replace('$', "")
            }
        })
        .collect::<Vec<_>>()
        .join(",")
}

/// The definedName elements that keep a sheet's model in xlsx (local, hidden; the spreadsheet program's names).
pub fn xlsx_names(sheet_name: &str, local: usize, m: &SolverModel) -> String {
    let mut items: Vec<(String, String)> = Vec::new();
    let mut put = |k: &str, v: String| items.push((k.to_string(), v));
    if !m.objective.trim().is_empty() {
        put("solver_opt", abs_refs(sheet_name, &m.objective));
    }
    put("solver_typ", match m.goal.as_str() { "min" => "2", "value" => "3", _ => "1" }.into());
    put("solver_val", crate::value::num_text(m.value));
    if !m.variables.trim().is_empty() {
        put("solver_adj", abs_refs(sheet_name, &m.variables));
    }
    put("solver_num", m.constraints.len().to_string());
    for (i, c) in m.constraints.iter().enumerate() {
        let k = i + 1;
        put(&format!("solver_lhs{k}"), abs_refs(sheet_name, &c.left));
        let (rel, rhs) = match c.op.as_str() {
            "<=" => ("1", None),
            "=" => ("2", None),
            ">=" => ("3", None),
            "int" => ("4", Some("\"integer\"".to_string())),
            "bin" => ("5", Some("\"binary\"".to_string())),
            _ => ("6", Some("\"AllDifferent\"".to_string())),
        };
        put(&format!("solver_rel{k}"), rel.into());
        let rhs = rhs.unwrap_or_else(|| {
            let t = c.right.trim();
            if t.parse::<f64>().is_ok() {
                t.to_string()
            } else {
                abs_refs(sheet_name, t)
            }
        });
        put(&format!("solver_rhs{k}"), rhs);
    }
    put("solver_neg", if m.non_negative { "1" } else { "2" }.into());
    put("solver_eng", match m.method.as_str() { "simplex" => "2", "grg" => "1", "evo" => "3", _ => "0" }.into());
    put("solver_lin", if m.method == "simplex" { "1" } else { "2" }.into());
    put("solver_pre", crate::value::num_text(m.precision));
    put("solver_itr", m.max_iterations.to_string());
    put("solver_tim", if m.max_time > 0.0 { crate::value::num_text(m.max_time) } else { "2147483647".into() });
    put("solver_tol", crate::value::num_text(m.int_tolerance / 100.0));
    put("solver_msl", if m.multistart { "1" } else { "2" }.into());
    put("solver_rsd", m.seed.to_string());
    put("solver_ssz", m.population.to_string());
    put("solver_mrt", crate::value::num_text(m.mutation));
    put("solver_nwt", crate::value::num_text(m.no_improve));
    put("solver_ver", "3".into());
    let esc = |t: &str| t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;");
    items.iter().map(|(k, v)| format!("<definedName name=\"{k}\" localSheetId=\"{local}\" hidden=\"1\">{}</definedName>", esc(v))).collect()
}

/// Builds a model from the solver_* names read from xlsx (name → text). None without an objective or variables.
pub fn from_xlsx_names(sheet_name: &str, names: &[(String, String)]) -> Option<SolverModel> {
    let get = |k: &str| names.iter().find(|(n, _)| n.eq_ignore_ascii_case(k)).map(|(_, v)| v.trim().to_string());
    let num = |k: &str| get(k).and_then(|v| v.parse::<f64>().ok());
    let mut m = SolverModel::default();
    m.objective = local_refs(sheet_name, &get("solver_opt").unwrap_or_default());
    m.variables = local_refs(sheet_name, &get("solver_adj").unwrap_or_default());
    if m.objective.is_empty() && m.variables.is_empty() {
        return None;
    }
    m.goal = match num("solver_typ").unwrap_or(1.0) as i64 {
        2 => "min",
        3 => "value",
        _ => "max",
    }
    .into();
    m.value = num("solver_val").unwrap_or(0.0);
    let count = num("solver_num").unwrap_or(0.0).max(0.0) as usize;
    for k in 1..=count.min(1000) {
        let Some(lhs) = get(&format!("solver_lhs{k}")) else { continue };
        let op = match num(&format!("solver_rel{k}")).unwrap_or(1.0) as i64 {
            2 => "=",
            3 => ">=",
            4 => "int",
            5 => "bin",
            6 => "dif",
            _ => "<=",
        };
        let rhs = get(&format!("solver_rhs{k}")).unwrap_or_default();
        let right = if matches!(op, "int" | "bin" | "dif") { String::new() } else { local_refs(sheet_name, rhs.trim_start_matches('=')) };
        m.constraints.push(SolverConstraint { left: local_refs(sheet_name, &lhs), op: op.into(), right });
    }
    m.non_negative = num("solver_neg").unwrap_or(1.0) as i64 != 2;
    m.method = match num("solver_eng").map(|v| v as i64) {
        Some(2) => "simplex",
        Some(1) => "grg",
        Some(3) => "evo",
        _ => {
            if num("solver_lin").map(|v| v as i64) == Some(1) {
                "simplex"
            } else {
                "auto"
            }
        }
    }
    .into();
    if let Some(v) = num("solver_pre").filter(|v| *v > 0.0) {
        m.precision = v;
    }
    if let Some(v) = num("solver_itr").filter(|v| *v >= 1.0) {
        m.max_iterations = v.min(1e9) as u32;
    }
    if let Some(v) = num("solver_tim").filter(|v| *v > 0.0 && *v < 2147483647.0) {
        m.max_time = v;
    }
    if let Some(v) = num("solver_tol").filter(|v| *v >= 0.0) {
        m.int_tolerance = v * 100.0;
    }
    m.multistart = num("solver_msl").map(|v| v as i64) == Some(1);
    if let Some(v) = num("solver_rsd").filter(|v| *v >= 1.0) {
        m.seed = v as u64;
    }
    if let Some(v) = num("solver_ssz").filter(|v| *v >= 4.0) {
        m.population = v.min(2000.0) as u32;
    }
    if let Some(v) = num("solver_mrt").filter(|v| (0.0..=1.0).contains(v)) {
        m.mutation = v;
    }
    if let Some(v) = num("solver_nwt").filter(|v| *v >= 0.0) {
        m.no_improve = v;
    }
    Some(m)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book(rows: &[(u32, u32, &str)]) -> Workbook {
        let mut wb = Workbook::new("en");
        for (r, c, i) in rows {
            wb.set_input(0, *r, *c, i).unwrap();
        }
        wb.recalc_all();
        wb
    }

    fn con(l: &str, op: &str, r: &str) -> SolverConstraint {
        SolverConstraint { left: l.into(), op: op.into(), right: r.into() }
    }

    #[test]
    fn simplex_textbook_problem() {
        // max 3x + 5y  s.t. x ≤ 4, 2y ≤ 12, 3x + 2y ≤ 18  →  x = 2, y = 6, z = 36.
        let wb = book(&[(0, 0, "0"), (0, 1, "0"), (1, 0, "=3*A1+5*B1"), (2, 0, "=A1"), (2, 1, "=2*B1"), (2, 2, "=3*A1+2*B1")]);
        let m = SolverModel {
            objective: "A2".into(),
            goal: "max".into(),
            variables: "A1:B1".into(),
            constraints: vec![con("A3", "<=", "4"), con("B3", "<=", "12"), con("C3", "<=", "18")],
            ..Default::default()
        };
        let s = solve(&wb, 0, &m).unwrap();
        assert_eq!(s.status, Status::Optimal);
        assert!(s.linear);
        assert!((s.values[0] - 2.0).abs() < 1e-7 && (s.values[1] - 6.0).abs() < 1e-7, "{:?}", s.values);
        assert!((s.objective - 36.0).abs() < 1e-7);
        // Shadow prices of the textbook problem: 0, 1.5, 1.
        assert!((s.duals[1] - 1.5).abs() < 1e-3 && (s.duals[2] - 1.0).abs() < 1e-3 && s.duals[0].abs() < 1e-3, "{:?}", s.duals);
        let rep = report(&wb.doc, 0, &m, &s, "answer", false);
        assert!(rep.iter().any(|r| r.iter().any(|v| v == &Value::Str("Binding".into()))));
    }

    #[test]
    fn minimize_with_ge_and_eq() {
        // min 2x + 3y  s.t. x + y ≥ 10, x − y = 2  →  x = 6, y = 4, z = 24.
        let wb = book(&[(0, 0, "1"), (0, 1, "1"), (1, 0, "=2*A1+3*B1"), (2, 0, "=A1+B1"), (2, 1, "=A1-B1")]);
        let m = SolverModel { objective: "A2".into(), goal: "min".into(), variables: "A1:B1".into(), constraints: vec![con("A3", ">=", "10"), con("B3", "=", "2")], ..Default::default() };
        let s = solve(&wb, 0, &m).unwrap();
        assert!((s.values[0] - 6.0).abs() < 1e-7 && (s.values[1] - 4.0).abs() < 1e-7, "{:?}", s.values);
    }

    #[test]
    fn infeasible_and_unbounded() {
        let wb = book(&[(0, 0, "0"), (1, 0, "=A1")]);
        let m = SolverModel { objective: "A2".into(), variables: "A1".into(), constraints: vec![con("A1", ">=", "5"), con("A1", "<=", "3")], ..Default::default() };
        assert_eq!(solve(&wb, 0, &m).unwrap().status, Status::Infeasible);
        let m = SolverModel { objective: "A2".into(), variables: "A1".into(), ..Default::default() };
        assert_eq!(solve(&wb, 0, &m).unwrap().status, Status::Unbounded);
    }

    #[test]
    fn integer_knapsack() {
        // max 5a + 4b + 3c  s.t. 2a + 3b + c ≤ 5, 4a + b + 2c ≤ 11, 3a + 4b + 2c ≤ 8, integers  →  a=2, b=0, c=1, z=13.
        let wb = book(&[
            (0, 0, "0"),
            (0, 1, "0"),
            (0, 2, "0"),
            (1, 0, "=5*A1+4*B1+3*C1"),
            (2, 0, "=2*A1+3*B1+C1"),
            (2, 1, "=4*A1+B1+2*C1"),
            (2, 2, "=3*A1+4*B1+2*C1"),
        ]);
        let m = SolverModel {
            objective: "A2".into(),
            variables: "A1:C1".into(),
            constraints: vec![con("A3", "<=", "5"), con("B3", "<=", "11"), con("C3", "<=", "8"), con("A1:C1", "int", "")],
            int_tolerance: 0.0,
            ..Default::default()
        };
        let s = solve(&wb, 0, &m).unwrap();
        assert!((s.objective - 13.0).abs() < 1e-7, "{:?} {}", s.values, s.objective);
    }

    #[test]
    fn binary_and_all_different() {
        // Pick at most 2 of 3 items (binary) to maximize value.
        let wb = book(&[(0, 0, "0"), (0, 1, "0"), (0, 2, "0"), (1, 0, "=4*A1+7*B1+5*C1"), (2, 0, "=A1+B1+C1")]);
        let m = SolverModel { objective: "A2".into(), variables: "A1:C1".into(), constraints: vec![con("A1:C1", "bin", ""), con("A3", "<=", "2")], int_tolerance: 0.0, ..Default::default() };
        let s = solve(&wb, 0, &m).unwrap();
        assert_eq!(s.values.iter().map(|v| v.round() as i64).collect::<Vec<_>>(), vec![0, 1, 1]);
        // Assignment: min Σ cost[i][x_i] with x a permutation of 1..3 via CHOOSE.
        let wb = book(&[(0, 0, "1"), (0, 1, "2"), (0, 2, "3"), (1, 0, "=CHOOSE(A1,9,2,7)+CHOOSE(B1,6,4,3)+CHOOSE(C1,5,8,1)")]);
        let m = SolverModel { objective: "A2".into(), goal: "min".into(), variables: "A1:C1".into(), constraints: vec![con("A1:C1", "dif", "")], method: "grg".into(), ..Default::default() };
        let s = solve(&wb, 0, &m).unwrap();
        // Best: A1=2 (2), B1=1 (6)… check the minimum by brute force: perms of costs.
        assert!((s.objective - 9.0).abs() < 1e-9, "{:?} {}", s.values, s.objective);
    }

    #[test]
    fn nonlinear_constrained() {
        // min (x−1)² + (y−2)²  s.t. x + y ≤ 2  →  x = 0.5, y = 1.5.
        let wb = book(&[(0, 0, "0"), (0, 1, "0"), (1, 0, "=(A1-1)^2+(B1-2)^2"), (2, 0, "=A1+B1")]);
        let m = SolverModel { objective: "A2".into(), goal: "min".into(), variables: "A1:B1".into(), constraints: vec![con("A3", "<=", "2")], ..Default::default() };
        let s = solve(&wb, 0, &m).unwrap();
        assert!(!s.linear);
        assert_eq!(s.status, Status::Converged);
        assert!((s.values[0] - 0.5).abs() < 1e-3 && (s.values[1] - 1.5).abs() < 1e-3, "{:?}", s.values);
        // Rosenbrock, unconstrained (free variables), from (−1.2, 1): minimum at (1, 1).
        let wb = book(&[(0, 0, "-1.2"), (0, 1, "1"), (1, 0, "=100*(B1-A1^2)^2+(1-A1)^2")]);
        let m = SolverModel { objective: "A2".into(), goal: "min".into(), variables: "A1:B1".into(), non_negative: false, max_iterations: 5000, ..Default::default() };
        let s = solve(&wb, 0, &m).unwrap();
        assert!((s.values[0] - 1.0).abs() < 2e-2 && (s.values[1] - 1.0).abs() < 4e-2, "{:?}", s.values);
    }

    #[test]
    fn evolutionary_non_smooth() {
        // min |x − 3| + |y + 2| (not smooth), x, y free in [−10, 10] → (3, −2).
        let wb = book(&[(0, 0, "0"), (0, 1, "0"), (1, 0, "=ABS(A1-3)+ABS(B1+2)")]);
        let m = SolverModel {
            objective: "A2".into(),
            goal: "min".into(),
            variables: "A1:B1".into(),
            non_negative: false,
            constraints: vec![con("A1:B1", ">=", "-10"), con("A1:B1", "<=", "10")],
            method: "evo".into(),
            population: 60,
            mutation: 0.1,
            seed: 7,
            max_iterations: 100_000,
            ..Default::default()
        };
        let s = solve(&wb, 0, &m).unwrap();
        assert!(s.status.found(), "{:?}", s.status);
        assert!((s.values[0] - 3.0).abs() < 0.05 && (s.values[1] + 2.0).abs() < 0.05, "{:?}", s.values);
        // The same seed gives the same answer.
        let again = solve(&wb, 0, &m).unwrap();
        assert_eq!(s.values, again.values);
        // Integer variables stay integers; a constraint is met: max x + y, x + y ≤ 7.5 (cells), x, y int in [0, 5].
        let wb = book(&[(0, 0, "0"), (0, 1, "0"), (1, 0, "=A1+B1")]);
        let m = SolverModel {
            objective: "A2".into(),
            goal: "max".into(),
            variables: "A1:B1".into(),
            constraints: vec![con("A1:B1", "int", ""), con("A1:B1", "<=", "5"), con("A2", "<=", "7.5")],
            method: "evo".into(),
            seed: 3,
            max_iterations: 100_000,
            ..Default::default()
        };
        let s = solve(&wb, 0, &m).unwrap();
        assert_eq!(s.values.iter().sum::<f64>(), 7.0, "{:?}", s.values);
        assert!(s.values.iter().all(|v| v.fract() == 0.0));
        // The options go through the file names.
        let names: Vec<(String, String)> = {
            let text = xlsx_names("Sheet1", 0, &SolverModel { objective: "A2".into(), variables: "A1".into(), method: "evo".into(), population: 77, mutation: 0.2, ..Default::default() });
            let wrapped = format!("<r>{text}</r>");
            let doc = roxmltree::Document::parse(&wrapped).unwrap();
            doc.root_element().children().filter(|n| n.is_element()).map(|n| (n.attribute("name").unwrap().to_string(), n.text().unwrap_or("").to_string())).collect()
        };
        let back = from_xlsx_names("Sheet1", &names).unwrap();
        assert_eq!((back.method.as_str(), back.population, back.mutation), ("evo", 77, 0.2));
    }

    #[test]
    fn value_of_goal() {
        let wb = book(&[(0, 0, "1"), (1, 0, "=A1*A1")]);
        let m = SolverModel { objective: "A2".into(), goal: "value".into(), value: 49.0, variables: "A1".into(), ..Default::default() };
        let s = solve(&wb, 0, &m).unwrap();
        assert!((s.values[0] - 7.0).abs() < 1e-3, "{:?}", s.values);
    }

    #[test]
    fn xlsx_names_round_trip() {
        let m = SolverModel {
            objective: "D5".into(),
            goal: "min".into(),
            variables: "B2:B4,D2".into(),
            constraints: vec![
                SolverConstraint { left: "B2:B4".into(), op: "<=".into(), right: "C2:C4".into() },
                SolverConstraint { left: "B2".into(), op: ">=".into(), right: "1.5".into() },
                SolverConstraint { left: "B3".into(), op: "int".into(), right: String::new() },
                SolverConstraint { left: "B2:B4".into(), op: "dif".into(), right: String::new() },
            ],
            non_negative: false,
            method: "simplex".into(),
            multistart: true,
            seed: 9,
            ..Default::default()
        };
        let xml = xlsx_names("My Sheet", 2, &m);
        assert!(xml.contains("<definedName name=\"solver_opt\" localSheetId=\"2\" hidden=\"1\">'My Sheet'!$D$5</definedName>"));
        assert!(xml.contains(">'My Sheet'!$B$2:$B$4,'My Sheet'!$D$2<"));
        let names: Vec<(String, String)> = xml
            .split("<definedName name=\"")
            .skip(1)
            .map(|p| {
                let (k, rest) = p.split_once('"').unwrap();
                let v = rest.split_once('>').unwrap().1.split_once("</definedName>").unwrap().0;
                (k.to_string(), v.replace("&quot;", "\"").replace("&amp;", "&"))
            })
            .collect();
        let back = from_xlsx_names("My Sheet", &names).unwrap();
        assert_eq!(back, m);
    }
}
