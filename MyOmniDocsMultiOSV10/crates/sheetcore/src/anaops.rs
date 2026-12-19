//! The analysis area's ops and API methods: Solver, the data analysis tools, Flash Fill,
//! Fill Series, the advanced filter, Consolidate and the user's custom lists.

use crate::addr::{cell_name, col_name, rect_from_json, Rect, MAX_COLS, MAX_ROWS};
use crate::analysis;
use crate::calc::Key;
use crate::eval::criteria::Criteria;
use crate::eval::V;
use crate::flashfill;
use crate::model::{Chart, Sheet, Style};
use crate::ops::Effects;
use crate::solver::{self, SolverModel};
use crate::value::Value;
use crate::workbook::Workbook;
use serde_json::{json, Value as Json};
use std::sync::{Arc, Mutex};

type Res<T> = Result<T, String>;

pub fn handles(kind: &str) -> bool {
    matches!(kind, "solverModel" | "solve" | "analysis" | "flashFill" | "fillSeries" | "advancedFilter" | "consolidate")
}

/// API methods that read a workbook.
pub const BOOK_METHODS: &[&str] = &["sheet.solve", "sheet.flashFillPreview"];
/// API methods without a workbook.
pub const FREE_METHODS: &[&str] = &["sheet.setLists", "sheet.lists"];

fn sheet_of(wb: &Workbook, op: &Json) -> Res<usize> {
    let s = op.get("sheet").and_then(|v| v.as_f64()).map(|v| v as usize).unwrap_or(wb.doc.active);
    if s < wb.doc.sheets.len() {
        Ok(s)
    } else {
        Err(format!("no sheet {s}"))
    }
}

fn text<'a>(op: &'a Json, k: &str) -> &'a str {
    op.get(k).and_then(|v| v.as_str()).unwrap_or("")
}

fn flag(op: &Json, k: &str) -> bool {
    op.get(k).and_then(|v| v.as_bool()).unwrap_or(false)
}

fn ko(wb: &Workbook) -> bool {
    wb.lang.starts_with("ko")
}

/// A range given as text ("Sheet2!A1:C9", "A1") or as `{r1,c1,r2,c2}` (then on `home`).
fn range_of(wb: &Workbook, home: usize, v: Option<&Json>) -> Option<(usize, Rect)> {
    match v? {
        Json::String(t) if !t.trim().is_empty() => crate::pivot::resolve(&wb.doc, home, t),
        other => rect_from_json(other).map(|r| (home, r)),
    }
}

fn unique_sheet_name(wb: &Workbook, base: &str) -> String {
    if wb.doc.sheet_index(base).is_none() {
        return base.to_string();
    }
    (2..).map(|i| format!("{base} ({i})")).find(|n| wb.doc.sheet_index(n).is_none()).unwrap()
}

/// Numbered names such as "Answer Report 1", "Answer Report 2".
fn numbered_sheet_name(wb: &Workbook, base: &str) -> String {
    (1..).map(|i| format!("{base} {i}")).find(|n| wb.doc.sheet_index(n).is_none()).unwrap()
}

fn insert_sheet(wb: &mut Workbook, after: usize, name: &str) -> usize {
    let at = (after + 1).min(wb.doc.sheets.len());
    wb.doc.sheets.insert(at, Arc::new(Sheet::new(name)));
    wb.doc.active = at;
    at
}

/// Writes a value as the user would type it.
fn put(wb: &mut Workbook, si: usize, r: u32, c: u32, v: &Value, fmt: &str) -> Res<()> {
    if r >= MAX_ROWS || c >= MAX_COLS {
        return Err("invalid: the output does not fit on the sheet".into());
    }
    let input = crate::io::input_for_value(v, fmt);
    wb.set_input(si, r, c, &input)
}

fn style_cell(wb: &mut Workbook, si: usize, r: u32, c: u32, style: u32) {
    let s = wb.doc.sheet_mut(si);
    s.cell_mut(r, c).style = style;
    s.tidy(r, c);
}

/// Writes a table of values at (si, r0, c0); bold header cells and number formats as given.
fn write_table(wb: &mut Workbook, si: usize, r0: u32, c0: u32, rows: &[Vec<Value>], bold: &[(u32, u32)], formats: &[(u32, u32, &str)], fx: &mut Effects) -> Res<()> {
    for (r, row) in rows.iter().enumerate() {
        for (c, v) in row.iter().enumerate() {
            let (rr, cc) = (r0 + r as u32, c0 + c as u32);
            let fmt = formats.iter().find(|f| f.0 == r as u32 && f.1 == c as u32).map(|f| f.2).unwrap_or("General");
            put(wb, si, rr, cc, v, fmt)?;
            fx.changed.push((si, rr, cc));
        }
    }
    if !bold.is_empty() {
        let b = wb.styles.add(Style { bold: Some(true), ..Default::default() });
        for (r, c) in bold {
            if rows.get(*r as usize).is_some_and(|row| (*c as usize) < row.len()) {
                style_cell(wb, si, r0 + r, c0 + c, b);
            }
        }
    }
    let mut seen: Vec<&str> = Vec::new();
    for f in formats {
        if !seen.contains(&f.2) {
            seen.push(f.2);
        }
    }
    for code in seen {
        let st = wb.styles.add(Style { num_fmt: Some(code.to_string()), ..Default::default() });
        for f in formats.iter().filter(|f| f.2 == code) {
            if rows.get(f.0 as usize).is_some_and(|row| (f.1 as usize) < row.len()) {
                style_cell(wb, si, r0 + f.0, c0 + f.1, st);
            }
        }
    }
    Ok(())
}

/// Where the output goes: a new sheet (named `sheetName` or `default_name`) or the cell `at`.
fn output_place(wb: &mut Workbook, home: usize, op: &Json, default_name: &str) -> Res<(usize, u32, u32, bool)> {
    if text(op, "output") == "range" {
        let (si, r) = range_of(wb, home, op.get("at")).ok_or("invalid: choose an output cell")?;
        return Ok((si, r.r1, r.c1, false));
    }
    let want = text(op, "sheetName").trim();
    let name = if want.is_empty() { unique_sheet_name(wb, default_name) } else { want.to_string() };
    if wb.doc.sheet_index(&name).is_some() {
        return Err(format!("invalid: a sheet named {name} already exists"));
    }
    if name.chars().any(|c| matches!(c, ':' | '\\' | '/' | '?' | '*' | '[' | ']')) || name.chars().count() > 31 {
        return Err("invalid: bad sheet name".into());
    }
    Ok((insert_sheet(wb, home, &name), 0, 0, true))
}

fn col_x(sheet: &Sheet, c: u32) -> f64 {
    (0..c).map(|i| sheet.col_widths.get(&i).copied().unwrap_or(sheet.default_col_width)).sum()
}
fn row_y(sheet: &Sheet, r: u32) -> f64 {
    (0..r).map(|i| sheet.row_heights.get(&i).copied().unwrap_or(sheet.default_row_height)).sum()
}

// ───────────────────────── ops

pub fn apply_op(wb: &mut Workbook, kind: &str, op: &Json, fx: &mut Effects) -> Res<()> {
    let si = sheet_of(wb, op)?;
    match kind {
        "solverModel" => {
            let model: Option<SolverModel> = match op.get("model") {
                None | Some(Json::Null) => None,
                Some(v) => Some(serde_json::from_value(v.clone()).map_err(|e| format!("bad model: {e}"))?),
            };
            wb.doc.sheet_mut(si).solver = model;
        }
        "solve" => solve_op(wb, si, op, fx)?,
        "analysis" => analysis_op(wb, si, op, fx)?,
        "flashFill" => {
            let (r, c) = (op.get("r").and_then(|v| v.as_u64()).ok_or("missing r")? as u32, op.get("c").and_then(|v| v.as_u64()).ok_or("missing c")? as u32);
            let fills = flash_fill(wb, si, r, c)?;
            if fills.is_empty() {
                return Err("invalid: Flash Fill found no pattern".into());
            }
            for (rr, t) in fills {
                put(wb, si, rr, c, &Value::Str(t), "General")?;
                fx.changed.push((si, rr, c));
            }
            fx.count = Some(fx.changed.len());
        }
        "fillSeries" => fill_series(wb, si, op, fx)?,
        "advancedFilter" => advanced_filter(wb, si, op, fx)?,
        "consolidate" => consolidate(wb, si, op, fx)?,
        other => return Err(format!("unknown op: {other}")),
    }
    Ok(())
}

fn model_of(wb: &Workbook, si: usize, op: &Json) -> Res<SolverModel> {
    match op.get("model") {
        Some(v) if !v.is_null() => serde_json::from_value(v.clone()).map_err(|e| format!("bad model: {e}")),
        _ => wb.doc.sheets[si].solver.clone().ok_or_else(|| "invalid: there is no Solver model on this sheet".into()),
    }
}

fn solve_op(wb: &mut Workbook, si: usize, op: &Json, fx: &mut Effects) -> Res<()> {
    let m = model_of(wb, si, op)?;
    let s = solver::solve(wb, si, &m)?;
    let before = wb.doc.clone();
    // The model is kept with the sheet, as the spreadsheet program keeps it.
    wb.doc.sheet_mut(si).solver = Some(m.clone());
    let keep = op.get("keep").and_then(|v| v.as_bool()).unwrap_or(true);
    if keep && !s.values.is_empty() && s.status != solver::Status::Unbounded {
        for (k, v) in s.cells.iter().zip(&s.values) {
            let fmt = wb.styles.num_fmt(wb.doc.sheets[k.0].get(k.1, k.2).map_or(0, |c| c.style)).to_string();
            let keep_style = wb.doc.sheets[k.0].get(k.1, k.2).map(|c| c.style);
            put(wb, k.0, k.1, k.2, &Value::Num(crate::value::round15(*v)), &fmt)?;
            if let Some(st) = keep_style {
                style_cell(wb, k.0, k.1, k.2, st);
            }
            fx.changed.push(*k);
        }
    }
    let kinds: Vec<String> = op.get("reports").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    let k = ko(wb);
    let mut after = si;
    for kind in kinds {
        let base = match (kind.as_str(), k) {
            ("answer", false) => "Answer Report",
            ("answer", true) => "해답 보고서",
            ("sensitivity", false) => "Sensitivity Report",
            ("sensitivity", true) => "민감도 보고서",
            ("limits", false) => "Limits Report",
            ("limits", true) => "한계값 보고서",
            _ => return Err(format!("invalid: unknown report {kind}")),
        };
        let rows = solver::report(&before, si, &m, &s, &kind, k);
        let name = numbered_sheet_name(wb, base);
        let at = insert_sheet(wb, after, &name);
        after = at;
        let bold: Vec<(u32, u32)> = rows
            .iter()
            .enumerate()
            .filter(|(i, r)| *i == 0 || (r.len() > 1 && r.iter().all(|v| matches!(v, Value::Str(_) | Value::Empty)) && r.iter().filter(|v| matches!(v, Value::Str(_))).count() > 2))
            .flat_map(|(i, r)| (0..r.len() as u32).map(move |c| (i as u32, c)))
            .collect();
        write_table(wb, at, 0, 0, &rows, &bold, &[], fx)?;
        let sh = wb.doc.sheet_mut(at);
        for (c, w) in [(0u32, 90.0), (1, 150.0), (2, 110.0), (3, 110.0), (4, 110.0), (5, 110.0), (6, 110.0)] {
            sh.col_widths.insert(c, w);
        }
        fx.full = true;
    }
    if !keep {
        // Nothing but the model (and reports) changes.
        fx.full = true;
    }
    Ok(())
}

fn tool_title(tool: &str, ko: bool) -> &'static str {
    match (tool, ko) {
        ("descriptive", false) => "Descriptive Statistics",
        ("descriptive", true) => "기술 통계법",
        ("histogram", false) => "Histogram",
        ("histogram", true) => "히스토그램",
        ("correlation", false) => "Correlation",
        ("correlation", true) => "상관 분석",
        ("covariance", false) => "Covariance",
        ("covariance", true) => "공분산 분석",
        ("regression", false) => "Regression",
        ("regression", true) => "회귀 분석",
        ("tTestPaired" | "tTestEqual" | "tTestUnequal", false) => "t-Test",
        ("tTestPaired" | "tTestEqual" | "tTestUnequal", true) => "t-검정",
        ("zTest", false) => "z-Test",
        ("zTest", true) => "z-검정",
        ("fTest", false) => "F-Test",
        ("fTest", true) => "F-검정",
        ("anova1" | "anova2" | "anova2rep", false) => "ANOVA",
        ("anova1" | "anova2" | "anova2rep", true) => "분산 분석",
        ("movingAverage", false) => "Moving Average",
        ("movingAverage", true) => "이동 평균법",
        ("smoothing", false) => "Exponential Smoothing",
        ("smoothing", true) => "지수 평활법",
        ("random", false) => "Random Numbers",
        ("random", true) => "난수 생성",
        ("sampling", false) => "Sampling",
        ("sampling", true) => "표본 추출",
        ("rank", false) => "Rank and Percentile",
        ("rank", true) => "순위와 백분율",
        ("fourier", false) => "Fourier Analysis",
        ("fourier", true) => "푸리에 분석",
        (_, false) => "Analysis",
        (_, true) => "분석",
    }
}

fn analysis_op(wb: &mut Workbook, si: usize, op: &Json, fx: &mut Effects) -> Res<()> {
    let tool = text(op, "tool");
    let k = ko(wb);
    let empty = json!({});
    let params = op.get("params").unwrap_or(&empty);
    let seed = wb.seed ^ (wb.now() * 1000.0) as u64;
    let out = analysis::run(&wb.doc, si, tool, params, k, seed.max(1))?;
    let (at, r0, c0, fresh) = output_place(wb, si, op, tool_title(tool, k))?;
    write_table(wb, at, r0, c0, &out.rows, &out.bold, &out.formats, fx)?;
    let width = out.width();
    if fresh {
        let sh = wb.doc.sheet_mut(at);
        sh.col_widths.insert(0, if matches!(tool, "random" | "sampling" | "fourier" | "movingAverage" | "smoothing") { 90.0 } else { 160.0 });
        for c in 1..width.min(40) {
            sh.col_widths.insert(c, 96.0);
        }
    }
    // Charts to the right of the table.
    let sheet_name = wb.doc.sheets[at].name.clone();
    let prefix = crate::formula::print_sheet_prefix(&sheet_name);
    for (i, ch) in out.charts.iter().enumerate() {
        let sh = &wb.doc.sheets[at];
        let x = col_x(sh, c0 + width + 1);
        let y = row_y(sh, r0) + 280.0 * i as f64;
        let id = (1..).map(|n| format!("ana{n}")).find(|id| !sh.charts.iter().any(|c| &c.id == id)).unwrap();
        let data = format!("{prefix}{}:{}", cell_name(r0 + ch.r1, c0 + ch.c1), cell_name(r0 + ch.r2, c0 + ch.c2));
        let chart = Chart { id, kind: ch.kind.into(), title: ch.title.clone(), data, headers: true, x, y, w: 440.0, h: 260.0, legend: "bottom".into(), ..Default::default() };
        wb.doc.sheet_mut(at).charts.push(chart);
    }
    fx.full = true;
    Ok(())
}

// ───────────────────────── Flash Fill

/// The fills Flash Fill would make for the column `c`, around row `r`: (row, text).
pub fn flash_fill(wb: &Workbook, si: usize, r: u32, c: u32) -> Res<Vec<(u32, String)>> {
    let sheet = &wb.doc.sheets[si];
    let has = |rr: u32, cc: u32| sheet.get(rr, cc).is_some_and(|x| !matches!(x.value, Value::Empty));
    // Source columns: the filled columns touching the target column, around the rows near r.
    let near = |cc: u32| (r.saturating_sub(3)..=r + 3).any(|rr| has(rr, cc));
    let mut sources: Vec<u32> = Vec::new();
    let mut cc = c;
    while cc > 0 && sources.len() < 12 {
        cc -= 1;
        if !near(cc) {
            break;
        }
        sources.insert(0, cc);
    }
    let mut cc = c + 1;
    while cc < MAX_COLS && sources.len() < 24 && near(cc) {
        sources.push(cc);
        cc += 1;
    }
    if sources.is_empty() {
        return Err("invalid: Flash Fill needs data next to the column".into());
    }
    let any_source = |rr: u32| sources.iter().any(|&s| has(rr, s));
    let mut top = r;
    while top > 0 && any_source(top - 1) {
        top -= 1;
    }
    let mut bottom = r;
    while bottom + 1 < MAX_ROWS && any_source(bottom + 1) && bottom - top < 100_000 {
        bottom += 1;
    }
    let row_src = |rr: u32| -> Vec<String> { sources.iter().map(|&s| wb.display(si, rr, s)).collect() };
    let mut examples: Vec<(u32, Vec<String>, String)> = (top..=bottom).filter(|&rr| has(rr, c)).map(|rr| (rr, row_src(rr), wb.display(si, rr, c))).collect();
    if examples.is_empty() {
        return Err("invalid: type an example in the column first".into());
    }
    let learn = |ex: &[(u32, Vec<String>, String)]| flashfill::learn(&ex.iter().map(|e| (e.1.clone(), e.2.clone())).collect::<Vec<_>>());
    let mut prog = learn(&examples);
    if prog.is_none() && examples.len() > 1 && examples[0].0 == top {
        // The first row may be a header.
        examples.remove(0);
        prog = learn(&examples);
    }
    let Some(prog) = prog else { return Ok(Vec::new()) };
    Ok((top..=bottom).filter(|&rr| !has(rr, c) && any_source(rr)).filter_map(|rr| prog.run(&row_src(rr)).map(|t| (rr, t))).collect())
}

// ───────────────────────── Fill Series

pub(crate) fn add_months(serial: f64, months: i64) -> f64 {
    let (y, m, d) = crate::dates::ymd(serial);
    let total = y * 12 + (m - 1) + months;
    let (ny, nm) = (total.div_euclid(12), total.rem_euclid(12) + 1);
    let day = d.min(crate::dates::days_in_month(ny, nm));
    crate::dates::serial(ny, nm, day).unwrap_or(serial) + serial.fract()
}

pub(crate) fn add_weekdays(serial: f64, k: i64) -> f64 {
    let mut s = serial;
    let step = if k >= 0 { 1.0 } else { -1.0 };
    let mut left = k.abs();
    while left > 0 {
        s += step;
        let wd = crate::dates::weekday(s);
        if wd != 1 && wd != 7 {
            left -= 1;
        }
    }
    s
}

fn fill_series(wb: &mut Workbook, si: usize, op: &Json, fx: &mut Effects) -> Res<()> {
    let (_, range) = range_of(wb, si, op.get("range")).ok_or("invalid: select the cells to fill")?;
    let rows_dir = text(op, "series") == "rows"; // each row filled left to right
    let kind = match text(op, "type") {
        "" => "linear",
        t => t,
    };
    let unit = match text(op, "unit") {
        "" => "day",
        u => u,
    };
    let step = op.get("step").and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|t| t.trim().parse().ok()))).unwrap_or(1.0);
    let stop = op.get("stop").and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|t| t.trim().parse().ok())));
    let trend = flag(op, "trend");
    let lines = if rows_dir { range.r1..=range.r2 } else { range.c1..=range.c2 };
    let single = if rows_dir { range.c1 == range.c2 } else { range.r1 == range.r2 };
    for line in lines {
        let pos = |k: u32| if rows_dir { (line, range.c1 + k) } else { (range.r1 + k, line) };
        let len = if single && stop.is_some() {
            // One start cell and a stop value: fill as far as the stop value needs.
            if rows_dir { MAX_COLS - range.c1 } else { MAX_ROWS - range.r1 }.min(100_000)
        } else if rows_dir {
            range.c2 - range.c1 + 1
        } else {
            range.r2 - range.r1 + 1
        };
        let sheet = &wb.doc.sheets[si];
        // The leading filled cells are the start values.
        let mut lead = 0u32;
        while lead < len && sheet.get(pos(lead).0, pos(lead).1).is_some_and(|c| !c.input.is_empty()) {
            lead += 1;
        }
        if lead == 0 {
            continue;
        }
        if kind == "autofill" {
            let (a, b) = (pos(0), pos(lead - 1));
            let (z1, z2) = pos(len - 1);
            let from = Rect::new(a.0, a.1, b.0, b.1);
            let to = Rect::new(a.0, a.1, z1, z2);
            crate::ops::apply_op(wb, &json!({ "op": "fill", "sheet": si, "from": { "r1": from.r1, "c1": from.c1, "r2": from.r2, "c2": from.c2 }, "to": { "r1": to.r1, "c1": to.c1, "r2": to.r2, "c2": to.c2 } }), fx)?;
            continue;
        }
        let starts: Vec<f64> = (0..lead).filter_map(|k| sheet.value(pos(k).0, pos(k).1).as_num()).collect();
        if starts.is_empty() {
            continue;
        }
        let style = sheet.get(pos(0).0, pos(0).1).map_or(0, |c| c.style);
        let fmt = wb.styles.num_fmt(style).to_string();
        // Value of item k (k = 0 is the first cell).
        let value = |k: u32| -> Option<f64> {
            let kf = k as f64;
            Some(match (kind, trend && starts.len() > 1) {
                ("linear", true) | ("growth", true) => {
                    let xs: Vec<f64> = (0..starts.len()).map(|i| i as f64).collect();
                    let ys: Vec<f64> = if kind == "growth" {
                        if starts.iter().any(|v| *v <= 0.0) {
                            return None;
                        }
                        starts.iter().map(|v| v.ln()).collect()
                    } else {
                        starts.clone()
                    };
                    let n = xs.len() as f64;
                    let (mx, my) = (xs.iter().sum::<f64>() / n, ys.iter().sum::<f64>() / n);
                    let sxx: f64 = xs.iter().map(|x| (x - mx).powi(2)).sum();
                    let b = xs.iter().zip(&ys).map(|(x, y)| (x - mx) * (y - my)).sum::<f64>() / sxx;
                    let a = my - b * mx;
                    if kind == "growth" {
                        (a + b * kf).exp()
                    } else {
                        a + b * kf
                    }
                }
                ("growth", false) => starts[0] * step.powf(kf),
                ("date", _) => match unit {
                    "weekday" => add_weekdays(starts[0], (step * kf).round() as i64),
                    "month" => add_months(starts[0], (step * kf).round() as i64),
                    "year" => add_months(starts[0], (step * kf).round() as i64 * 12),
                    _ => starts[0] + step * kf,
                },
                _ => starts[0] + step * kf,
            })
        };
        // Trend lines replace the start values too; plain series keep the first cell.
        let first = if trend && starts.len() > 1 { 0 } else { 1 };
        for k in first..len {
            let Some(v) = value(k) else { break };
            if let Some(s) = stop {
                if (step >= 0.0 && v > s + 1e-12) || (step < 0.0 && v < s - 1e-12) {
                    break;
                }
            }
            let (r, c) = pos(k);
            put(wb, si, r, c, &Value::Num(crate::value::round15(v)), &fmt)?;
            if style != 0 {
                style_cell(wb, si, r, c, style);
            }
            fx.changed.push((si, r, c));
        }
    }
    Ok(())
}

// ───────────────────────── advanced filter

enum Test {
    /// List column, criteria.
    Field(u32, Criteria),
    /// A formula (as written for the first data row) on the criteria sheet.
    Formula(usize, Box<crate::formula::Expr>),
}

fn criterion(v: &Value) -> Criteria {
    match v {
        Value::Str(t) => {
            let t = t.trim();
            let has_op = t.starts_with(['<', '>', '=']);
            if !has_op && !crate::eval::criteria::has_wildcards(t) && !t.is_empty() && crate::numfmt::parse_number_text(t, 2000).is_none() {
                // Plain text matches the values that begin with it.
                Criteria::parse(&V::Str(format!("{t}*")))
            } else {
                Criteria::parse(&V::Str(t.to_string()))
            }
        }
        other => Criteria::parse(&V::from_value(other)),
    }
}

fn advanced_filter(wb: &mut Workbook, si: usize, op: &Json, fx: &mut Effects) -> Res<()> {
    let (lsi, list) = range_of(wb, si, op.get("range")).ok_or("invalid: choose the list range")?;
    let list = crate::ops::clip_to_used(&wb.doc.sheets[lsi], list);
    if list.r2 <= list.r1 {
        return Err("invalid: the list needs a header row and data".into());
    }
    if flag(op, "clear") {
        let sh = wb.doc.sheet_mut(lsi);
        for r in list.r1 + 1..=list.r2 {
            sh.hidden_rows.remove(&r);
        }
        fx.full = true;
        return Ok(());
    }
    let headers: Vec<String> = (list.c1..=list.c2).map(|c| wb.doc.sheets[lsi].value(list.r1, c).plain_text().trim().to_lowercase()).collect();
    // Criteria rows: OR between rows, AND inside a row.
    let mut groups: Vec<Vec<Test>> = Vec::new();
    if let Some((csi, crit)) = range_of(wb, si, op.get("criteria")) {
        let crit = crate::ops::clip_to_used(&wb.doc.sheets[csi], crit);
        let cs = &wb.doc.sheets[csi];
        for r in crit.r1 + 1..=crit.r2 {
            let mut tests = Vec::new();
            for c in crit.c1..=crit.c2 {
                let Some(cell) = cs.get(r, c) else { continue };
                if matches!(cell.value, Value::Empty) && cell.formula.is_none() {
                    continue;
                }
                let head = cs.value(crit.r1, c).plain_text().trim().to_lowercase();
                match headers.iter().position(|h| !head.is_empty() && *h == head) {
                    Some(i) => tests.push(Test::Field(list.c1 + i as u32, criterion(&cell.value))),
                    None => match &cell.formula {
                        Some(f) => tests.push(Test::Formula(csi, Box::new((**f).clone()))),
                        None => return Err(format!("invalid: the criteria header {} is not a column of the list", cs.value(crit.r1, c).plain_text())),
                    },
                }
            }
            if !tests.is_empty() {
                groups.push(tests);
            }
        }
    }
    let first = list.r1 + 1;
    let holds = |wb: &Workbook, r: u32, t: &Test| -> bool {
        match t {
            Test::Field(c, cr) => cr.matches(&V::from_value(wb.doc.sheets[lsi].value(r, *c))),
            Test::Formula(csi, e) => {
                let mut e = (**e).clone();
                crate::formula::adjust::offset_relative(&mut e, r as i64 - first as i64, 0);
                match wb.evaluate(*csi, &crate::formula::print(&e)).0 {
                    Value::Bool(b) => b,
                    Value::Num(n) => n != 0.0,
                    _ => false,
                }
            }
        }
    };
    let mut keep: Vec<u32> = (first..=list.r2).filter(|&r| groups.is_empty() || groups.iter().any(|g| g.iter().all(|t| holds(wb, r, t)))).collect();
    // Output columns: the copy-to header names, or every column.
    let copy_to = range_of(wb, si, op.get("copyTo"));
    let mut cols: Vec<u32> = (list.c1..=list.c2).collect();
    if let Some((tsi, t)) = copy_to {
        let named: Vec<u32> = (t.c1..=t.c2.min(t.c1 + 255))
            .map(|c| wb.doc.sheets[tsi].value(t.r1, c).plain_text().trim().to_lowercase())
            .take_while(|h| !h.is_empty())
            .filter_map(|h| headers.iter().position(|x| *x == h).map(|i| list.c1 + i as u32))
            .collect();
        if !named.is_empty() {
            cols = named;
        }
    }
    if flag(op, "unique") {
        let mut seen = std::collections::HashSet::new();
        keep.retain(|&r| seen.insert(cols.iter().map(|&c| wb.display(lsi, r, c)).collect::<Vec<_>>().join("\u{1f}")));
    }
    match copy_to {
        None => {
            let sh = wb.doc.sheet_mut(lsi);
            for r in first..=list.r2 {
                if keep.contains(&r) {
                    sh.hidden_rows.remove(&r);
                } else {
                    sh.hidden_rows.insert(r);
                }
            }
            fx.count = Some(keep.len());
        }
        Some((tsi, t)) => {
            if tsi == lsi && t.r1 <= list.r2 && t.r1 + keep.len() as u32 >= list.r1 && t.c1 <= list.c2 && t.c1 + cols.len() as u32 > list.c1 {
                return Err("invalid: the copy cannot overlap the list".into());
            }
            for (j, &c) in cols.iter().enumerate() {
                let cells: Vec<(u32, Option<crate::model::Cell>)> = std::iter::once(list.r1).chain(keep.iter().copied()).map(|r| (r, wb.doc.sheets[lsi].get(r, c).cloned())).collect();
                for (i, (_, cell)) in cells.into_iter().enumerate() {
                    let (r, cc) = (t.r1 + i as u32, t.c1 + j as u32);
                    match cell {
                        Some(cell) => {
                            let fmt = wb.styles.num_fmt(cell.style).to_string();
                            put(wb, tsi, r, cc, &cell.value, &fmt)?;
                            style_cell(wb, tsi, r, cc, cell.style);
                        }
                        None => wb.set_input(tsi, r, cc, "")?,
                    }
                    fx.changed.push((tsi, r, cc));
                }
            }
            fx.count = Some(keep.len());
        }
    }
    fx.full = true;
    Ok(())
}

// ───────────────────────── consolidate

fn consolidate(wb: &mut Workbook, si: usize, op: &Json, fx: &mut Effects) -> Res<()> {
    let func = match text(op, "func") {
        "" | "sum" => "SUM",
        "count" => "COUNTA",
        "average" => "AVERAGE",
        "max" => "MAX",
        "min" => "MIN",
        "product" => "PRODUCT",
        "countNums" => "COUNT",
        "stdev" => "STDEV",
        "stdevp" => "STDEVP",
        "var" => "VAR",
        "varp" => "VARP",
        other => return Err(format!("invalid: unknown function {other}")),
    };
    let (top, left, links) = (flag(op, "topRow"), flag(op, "leftColumn"), flag(op, "links"));
    let (tsi, at) = range_of(wb, si, op.get("at")).ok_or("invalid: choose where the result goes")?;
    let srcs: Vec<(usize, Rect)> = op
        .get("sources")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|v| range_of(wb, si, Some(v))).collect())
        .unwrap_or_default();
    if srcs.is_empty() {
        return Err("invalid: add one or more source ranges".into());
    }
    let label = |s: usize, r: u32, c: u32| wb.doc.sheets[s].value(r, c).plain_text().trim().to_string();
    // Keys of rows and columns, in the order they first appear.
    let mut row_keys: Vec<String> = Vec::new();
    let mut col_keys: Vec<String> = Vec::new();
    // For each source: (output row index, output col index, source cell)
    let mut parts: Vec<Vec<Vec<Key>>> = Vec::new();
    let mut cells: Vec<(usize, usize, Key)> = Vec::new();
    for &(s, r) in &srcs {
        let r = crate::ops::clip_to_used(&wb.doc.sheets[s], r);
        let (dr, dc) = (r.r1 + top as u32, r.c1 + left as u32);
        for rr in dr..=r.r2 {
            let ri = if left {
                let k = label(s, rr, r.c1);
                if k.is_empty() {
                    continue;
                }
                match row_keys.iter().position(|x| x.eq_ignore_ascii_case(&k)) {
                    Some(i) => i,
                    None => {
                        row_keys.push(k);
                        row_keys.len() - 1
                    }
                }
            } else {
                (rr - dr) as usize
            };
            for cc in dc..=r.c2 {
                let ci = if top {
                    let k = label(s, r.r1, cc);
                    if k.is_empty() {
                        continue;
                    }
                    match col_keys.iter().position(|x| x.eq_ignore_ascii_case(&k)) {
                        Some(i) => i,
                        None => {
                            col_keys.push(k);
                            col_keys.len() - 1
                        }
                    }
                } else {
                    (cc - dc) as usize
                };
                cells.push((ri, ci, (s, rr, cc)));
            }
        }
    }
    let nrows = cells.iter().map(|c| c.0 + 1).max().unwrap_or(0);
    let ncols = cells.iter().map(|c| c.1 + 1).max().unwrap_or(0);
    parts.resize(nrows, vec![Vec::new(); ncols]);
    for (ri, ci, k) in cells {
        parts[ri][ci].push(k);
    }
    let (r0, c0) = (at.r1 + top as u32, at.c1 + left as u32);
    if top {
        for (j, k) in col_keys.iter().enumerate() {
            put(wb, tsi, at.r1, c0 + j as u32, &Value::Str(k.clone()), "General")?;
            fx.changed.push((tsi, at.r1, c0 + j as u32));
        }
    }
    if left {
        for (i, k) in row_keys.iter().enumerate() {
            put(wb, tsi, r0 + i as u32, at.c1, &Value::Str(k.clone()), "General")?;
            fx.changed.push((tsi, r0 + i as u32, at.c1));
        }
    }
    let target_name = wb.doc.sheets[tsi].name.clone();
    for (i, row) in parts.iter().enumerate() {
        for (j, refs) in row.iter().enumerate() {
            let (r, c) = (r0 + i as u32, c0 + j as u32);
            if refs.iter().any(|k| *k == (tsi, r, c)) {
                return Err("invalid: the result cannot overlap a source range".into());
            }
            if refs.is_empty() {
                continue;
            }
            let args: Vec<String> = refs
                .iter()
                .map(|k| {
                    let name = &wb.doc.sheets[k.0].name;
                    let pre = if *name == target_name { String::new() } else { crate::formula::print_sheet_prefix(name) };
                    format!("{pre}${}${}", col_name(k.2), k.1 + 1)
                })
                .collect();
            let formula = format!("={func}({})", args.join(","));
            // The format of the first source cell.
            let style = refs.iter().find_map(|k| wb.doc.sheets[k.0].get(k.1, k.2).map(|x| x.style)).unwrap_or(0);
            if links {
                wb.set_input(tsi, r, c, &formula)?;
            } else {
                let (v, _) = wb.evaluate(tsi, &formula);
                put(wb, tsi, r, c, &v, "General")?;
            }
            if style != 0 && wb.styles.num_fmt(style) != "General" {
                let fmt = wb.styles.num_fmt(style).to_string();
                let st = wb.styles.add(Style { num_fmt: Some(fmt), ..Default::default() });
                style_cell(wb, tsi, r, c, st);
            }
            fx.changed.push((tsi, r, c));
        }
    }
    fx.full = true;
    Ok(())
}

// ───────────────────────── custom lists

static LISTS: Mutex<Vec<Vec<String>>> = Mutex::new(Vec::new());

/// The user's lists (each two or more items).
pub fn lists() -> Vec<Vec<String>> {
    LISTS.lock().map(|l| l.clone()).unwrap_or_default()
}

pub fn set_lists(v: Vec<Vec<String>>) {
    if let Ok(mut l) = LISTS.lock() {
        *l = v.into_iter().map(|x| x.into_iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect::<Vec<_>>()).filter(|x| x.len() > 1).collect();
    }
}

/// Autofill with a user list: (items, index of the last source item, step) when every text is an item of one list.
pub fn user_series(texts: &[String]) -> Option<(Vec<String>, i64, i64)> {
    let all = lists();
    for list in all {
        let idx: Option<Vec<i64>> = texts.iter().map(|t| list.iter().position(|x| x.to_lowercase() == t.trim().to_lowercase()).map(|i| i as i64)).collect();
        if let Some(idx) = idx {
            let n = list.len() as i64;
            let step = if idx.len() > 1 { (idx[1] - idx[0]).rem_euclid(n) } else { 1 };
            let step = if step == 0 { 1 } else { step };
            return Some((list, *idx.last()?, step));
        }
    }
    None
}

// ───────────────────────── API methods

pub fn call_book(method: &str, wb: &mut Workbook, args: &Json) -> Res<Json> {
    let si = sheet_of(wb, args)?;
    match method {
        "sheet.solve" => {
            let m = model_of(wb, si, args)?;
            let s = solver::solve(wb, si, &m)?;
            let k = ko(wb);
            Ok(json!({
                "status": s.status.key(),
                "found": s.status.found(),
                "message": solver::status_text(&s.status, k),
                "objective": crate::value::num_json(crate::value::round15(s.objective)),
                "original": crate::value::num_json(s.original_objective),
                "linear": s.linear,
                "iterations": s.iterations,
                "cells": s.cells.iter().zip(&s.values).map(|(c, v)| json!({ "sheet": c.0, "r": c.1, "c": c.2, "cell": cell_name(c.1, c.2), "value": crate::value::num_json(crate::value::round15(*v)) })).collect::<Vec<_>>(),
            }))
        }
        "sheet.flashFillPreview" => {
            let r = args.get("r").and_then(|v| v.as_u64()).ok_or("missing r")? as u32;
            let c = args.get("c").and_then(|v| v.as_u64()).ok_or("missing c")? as u32;
            let fills = flash_fill(wb, si, r, c).unwrap_or_default();
            Ok(json!({ "fills": fills.iter().map(|(r, t)| json!({ "r": r, "text": t })).collect::<Vec<_>>() }))
        }
        other => Err(format!("unknown method: {other}")),
    }
}

pub fn call_free(method: &str, args: &Json) -> Res<Json> {
    match method {
        "sheet.setLists" => {
            let v: Vec<Vec<String>> = args.get("lists").and_then(|x| serde_json::from_value(x.clone()).ok()).unwrap_or_default();
            set_lists(v);
            Ok(json!({ "lists": lists() }))
        }
        "sheet.lists" => Ok(json!({ "lists": lists() })),
        other => Err(format!("unknown method: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book(rows: &[&[&str]]) -> Workbook {
        let mut wb = Workbook::new("en");
        for (r, row) in rows.iter().enumerate() {
            for (c, v) in row.iter().enumerate() {
                if !v.is_empty() {
                    wb.set_input(0, r as u32, c as u32, v).unwrap();
                }
            }
        }
        wb
    }
    fn run(wb: &mut Workbook, op: Json) -> Effects {
        crate::ops::apply(wb, &[op]).unwrap()
    }
    fn shown(wb: &Workbook, s: usize, a: &str) -> String {
        let (r, c) = crate::addr::parse_cell(a).unwrap();
        wb.display(s, r, c)
    }

    #[test]
    fn solve_keeps_values_saves_the_model_and_writes_reports() {
        // max 3x + 5y; x ≤ 4; 2y ≤ 12; 3x + 2y ≤ 18 → x = 2, y = 6, z = 36.
        let mut wb = book(&[&["0", "0"], &["=3*A1+5*B1"], &["=A1"], &["=2*B1"], &["=3*A1+2*B1"]]);
        let model = json!({ "objective": "A2", "goal": "max", "variables": "A1:B1", "constraints": [
            { "left": "A3", "op": "<=", "right": "4" }, { "left": "A4", "op": "<=", "right": "12" }, { "left": "A5", "op": "<=", "right": "18" } ] });
        let api = call_book("sheet.solve", &mut wb, &json!({ "sheet": 0, "model": model })).unwrap();
        assert_eq!(api["status"], "optimal");
        assert_eq!(api["objective"], 36);
        run(&mut wb, json!({ "op": "solve", "sheet": 0, "model": model, "keep": true, "reports": ["answer", "sensitivity", "limits"] }));
        assert_eq!(shown(&wb, 0, "A1"), "2");
        assert_eq!(shown(&wb, 0, "B1"), "6");
        assert_eq!(shown(&wb, 0, "A2"), "36");
        assert!(wb.doc.sheets[0].solver.is_some());
        let names: Vec<&str> = wb.doc.sheets.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, vec!["Sheet1", "Answer Report 1", "Sensitivity Report 1", "Limits Report 1"]);
        // The model survives json and xlsx.
        let j = crate::json::save(&wb);
        let back = crate::json::load(&j, "en").unwrap();
        assert_eq!(back.doc.sheets[0].solver, wb.doc.sheets[0].solver);
        let x = crate::io::xlsx::write(&wb).unwrap();
        let loaded = crate::io::xlsx::read(&x).unwrap();
        let m = loaded.doc.sheets[0].solver.clone().unwrap();
        assert_eq!(m.objective, "A2");
        assert_eq!(m.variables, "A1:B1");
        assert_eq!(m.constraints.len(), 3);
        assert_eq!(m.constraints[2].right, "18");
        // Restore: the values stay.
        let mut wb2 = book(&[&["0", "0"], &["=3*A1+5*B1"], &["=A1"], &["=2*B1"], &["=3*A1+2*B1"]]);
        run(&mut wb2, json!({ "op": "solve", "sheet": 0, "model": model, "keep": false }));
        assert_eq!(shown(&wb2, 0, "A1"), "0");
        assert!(wb2.doc.sheets[0].solver.is_some());
    }

    #[test]
    fn analysis_writes_a_new_sheet_or_a_range() {
        let mut wb = book(&[&["x", "y"], &["1", "3"], &["2", "5"], &["3", "7.5"], &["4", "8.5"], &["5", "11"]]);
        run(&mut wb, json!({ "op": "analysis", "sheet": 0, "tool": "descriptive", "params": { "input": "A1:B6", "labels": true } }));
        assert_eq!(wb.doc.sheets[1].name, "Descriptive Statistics");
        assert_eq!(shown(&wb, 1, "A1"), "x");
        assert_eq!(shown(&wb, 1, "A3"), "Mean");
        assert_eq!(shown(&wb, 1, "B3"), "3");
        run(&mut wb, json!({ "op": "analysis", "sheet": 0, "tool": "histogram", "output": "range", "at": "D1", "params": { "input": "B2:B6", "chart": true, "cumulative": true } }));
        assert_eq!(shown(&wb, 0, "D1"), "Bin");
        assert_eq!(wb.doc.sheets[0].charts.len(), 1);
        assert!(wb.doc.sheets[0].charts[0].data.starts_with("Sheet1!D1:"));
        let e = crate::ops::apply(&mut wb, &[json!({ "op": "analysis", "sheet": 0, "tool": "regression", "params": { "input": "B1:B6", "input2": "A1:A3", "labels": true } })]);
        assert!(e.is_err());
    }

    #[test]
    fn flash_fill_learns_and_fills() {
        let mut wb = book(&[&["Full name", "First"], &["Nancy Davolio", "Nancy"], &["Andrew Fuller", ""], &["Janet Leverling", ""]]);
        let pv = call_book("sheet.flashFillPreview", &mut wb, &json!({ "sheet": 0, "r": 2, "c": 1 })).unwrap();
        assert_eq!(pv["fills"].as_array().unwrap().len(), 2);
        run(&mut wb, json!({ "op": "flashFill", "sheet": 0, "r": 2, "c": 1 }));
        assert_eq!(shown(&wb, 0, "B3"), "Andrew");
        assert_eq!(shown(&wb, 0, "B4"), "Janet");
        assert_eq!(shown(&wb, 0, "B1"), "First");
        let mut wb = book(&[&["a", ""]]);
        assert!(crate::ops::apply(&mut wb, &[json!({ "op": "flashFill", "sheet": 0, "r": 0, "c": 1 })]).is_err());
    }

    #[test]
    fn fill_series_kinds() {
        let mut wb = book(&[&["2", "2024-01-31", "1", "1"], &["", "", "3", ""], &["", "", "", ""], &["", "", "", ""], &["", "", "", ""]]);
        run(&mut wb, json!({ "op": "fillSeries", "sheet": 0, "range": "A1:A5", "type": "growth", "step": 3 }));
        assert_eq!(shown(&wb, 0, "A5"), "162");
        run(&mut wb, json!({ "op": "fillSeries", "sheet": 0, "range": "B1:B4", "type": "date", "unit": "month", "step": 1 }));
        assert_eq!(wb.doc.sheets[0].get(1, 1).unwrap().input, "2024-02-29");
        assert_eq!(wb.doc.sheets[0].get(3, 1).unwrap().input, "2024-04-30");
        run(&mut wb, json!({ "op": "fillSeries", "sheet": 0, "range": "C1:C5", "type": "linear", "trend": true }));
        assert_eq!(shown(&wb, 0, "C5"), "9");
        run(&mut wb, json!({ "op": "fillSeries", "sheet": 0, "range": "D1", "type": "linear", "step": 2.5, "stop": 9 }));
        assert_eq!(shown(&wb, 0, "D4"), "8.5");
        assert_eq!(shown(&wb, 0, "D5"), "");
        // Weekdays skip the weekend: Friday 2024-01-05 → Monday 2024-01-08.
        let mut wb = book(&[&["2024-01-05"], &[""]]);
        run(&mut wb, json!({ "op": "fillSeries", "sheet": 0, "range": "A1:A2", "type": "date", "unit": "weekday" }));
        assert_eq!(wb.doc.sheets[0].get(1, 0).unwrap().input, "2024-01-08");
    }

    #[test]
    fn user_lists_drive_autofill() {
        set_lists(vec![vec!["Low".into(), "Mid".into(), "High".into()]]);
        let mut wb = book(&[&["Mid"], &[""], &[""]]);
        run(&mut wb, json!({ "op": "fill", "sheet": 0, "from": "A1", "to": "A3" }));
        assert_eq!(shown(&wb, 0, "A2"), "High");
        assert_eq!(shown(&wb, 0, "A3"), "Low");
        run(&mut wb, json!({ "op": "fillSeries", "sheet": 0, "range": "A1:A3", "type": "autofill" }));
        assert_eq!(shown(&wb, 0, "A3"), "Low");
        set_lists(vec![]);
    }

    #[test]
    fn advanced_filter_in_place_and_copy() {
        let mut wb = book(&[
            &["Name", "Dept", "Pay", "", "Dept", "Pay", "", ""],
            &["Ann", "Sales", "300", "", "Sales", ">250", "", ""],
            &["Bob", "Sales", "200", "", "IT", "", "", ""],
            &["Cy", "IT", "100", "", "", "", "", ""],
            &["Di", "HR", "500", "", "", "", "", ""],
            &["Ann", "Sales", "300", "", "", "", "", ""],
        ]);
        run(&mut wb, json!({ "op": "advancedFilter", "sheet": 0, "range": "A1:C6", "criteria": "E1:F3" }));
        let hidden: Vec<u32> = wb.doc.sheets[0].hidden_rows.iter().copied().collect();
        assert_eq!(hidden, vec![2, 4]);
        run(&mut wb, json!({ "op": "advancedFilter", "sheet": 0, "range": "A1:C6", "clear": true }));
        assert!(wb.doc.sheets[0].hidden_rows.is_empty());
        run(&mut wb, json!({ "op": "advancedFilter", "sheet": 0, "range": "A1:C6", "criteria": "E1:F3", "copyTo": "A10", "unique": true }));
        assert_eq!(shown(&wb, 0, "A10"), "Name");
        assert_eq!(shown(&wb, 0, "A11"), "Ann");
        assert_eq!(shown(&wb, 0, "A12"), "Cy");
        assert_eq!(shown(&wb, 0, "A13"), "");
        // A formula criterion under a blank header: pay above the average.
        wb.set_input(0, 0, 7, "").unwrap();
        wb.set_input(0, 1, 7, "=C2>AVERAGE($C$2:$C$6)").unwrap();
        run(&mut wb, json!({ "op": "advancedFilter", "sheet": 0, "range": "A1:C6", "criteria": "H1:H2", "copyTo": "E10" }));
        assert_eq!(shown(&wb, 0, "E11"), "Ann");
        assert_eq!(shown(&wb, 0, "E12"), "Di");
        assert_eq!(shown(&wb, 0, "E13"), "Ann");
        assert_eq!(shown(&wb, 0, "E14"), "");
    }

    #[test]
    fn consolidate_by_position_and_by_labels() {
        let mut wb = book(&[&["", "Q1", "Q2"], &["East", "1", "2"], &["West", "3", "4"]]);
        crate::ops::apply(&mut wb, &[json!({ "op": "addSheet", "name": "B" })]).unwrap();
        let b = wb.doc.sheet_index("B").unwrap();
        for (r, row) in [["", "Q2", "Q3"], ["West", "10", "20"], ["North", "5", "6"]].iter().enumerate() {
            for (c, v) in row.iter().enumerate() {
                if !v.is_empty() {
                    wb.set_input(b, r as u32, c as u32, v).unwrap();
                }
            }
        }
        run(&mut wb, json!({ "op": "consolidate", "sheet": 0, "at": "F1", "sources": ["Sheet1!A1:C3", "B!A1:C3"], "func": "sum", "topRow": true, "leftColumn": true }));
        assert_eq!(shown(&wb, 0, "G1"), "Q1");
        assert_eq!(shown(&wb, 0, "I1"), "Q3");
        assert_eq!(shown(&wb, 0, "F3"), "West");
        assert_eq!(shown(&wb, 0, "H3"), "14"); // West Q2: 4 + 10
        assert_eq!(shown(&wb, 0, "F4"), "North");
        assert_eq!(shown(&wb, 0, "I4"), "6");
        run(&mut wb, json!({ "op": "consolidate", "sheet": 0, "at": "F10", "sources": ["Sheet1!B2:C3", "B!B2:C3"], "func": "max", "links": true }));
        assert_eq!(shown(&wb, 0, "F10"), "10");
        assert!(wb.doc.sheets[0].get(9, 5).unwrap().input.starts_with("=MAX("));
    }
}
