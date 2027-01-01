//! Pivot tables: a summary of a source range (header row + records), laid out in cells.
//!
//! `pivot/data.rs` reads the records and groups them, `engine.rs` sums them, `layout.rs` says what stands where,
//! `look.rs` has the styles, `edit.rs` the ops and what the page asks, and `calc.rs` the calculated formulas.

use crate::addr::{Rect, MAX_COLS, MAX_ROWS};
use crate::calc::Key;
use crate::formula::{self, Expr};
use crate::model::{Doc, Pivot};
use crate::value::Value;
use crate::workbook::Workbook;
use std::cmp::Ordering;

pub mod cache;
pub mod calc;
pub mod data;
pub mod edit;
pub mod engine;
pub mod layout;
pub mod look;
pub use layout::{Kind, Layout};

#[cfg(test)]
mod feature_tests;
#[cfg(test)]
mod tests;

/// A range text (`Sheet1!A1:D20` or `A1:D20` on `home`) → (sheet, rectangle).
pub fn resolve(doc: &Doc, home: usize, text: &str) -> Option<(usize, Rect)> {
    let t = text.trim().trim_start_matches('=');
    match formula::parse(t).ok()? {
        Expr::Ref(r) => {
            let si = match &r.sheet {
                Some(name) => doc.sheet_index(name)?,
                None => home,
            };
            let b = r.b.unwrap_or(r.a);
            let rect = Rect::new(r.a.row.unwrap_or(0), r.a.col.unwrap_or(0), b.row.unwrap_or(MAX_ROWS - 1), b.col.unwrap_or(MAX_COLS - 1));
            Some((si, Rect::new(rect.r1.min(rect.r2), rect.c1.min(rect.c2), rect.r1.max(rect.r2), rect.c1.max(rect.c2))))
        }
        _ => None,
    }
}

/// An item's text, as filters keep it.
pub fn item_text(v: &Value) -> String {
    v.plain_text()
}

fn rank(v: &Value) -> u8 {
    match v {
        Value::Num(_) => 0,
        Value::Str(_) => 1,
        Value::Bool(_) => 2,
        Value::Err(_) => 3,
        Value::Empty => 4,
    }
}

pub(crate) fn item_cmp(a: &Value, b: &Value) -> Ordering {
    rank(a).cmp(&rank(b)).then_with(|| match (a, b) {
        (Value::Num(x), Value::Num(y)) => x.partial_cmp(y).unwrap_or(Ordering::Equal),
        _ => item_text(a).to_lowercase().cmp(&item_text(b).to_lowercase()),
    })
}

/// The source: field names and records.
pub struct Source {
    pub fields: Vec<String>,
    pub records: Vec<Vec<Value>>,
    pub sheet: usize,
    pub rect: Rect,
}

pub fn source(doc: &Doc, home: usize, text: &str) -> Result<Source, String> {
    let (si, rect) = resolve(doc, home, text).ok_or("invalid: the source range is not valid")?;
    let sheet = &doc.sheets[si];
    let rect = crate::ops::clip_to_used(sheet, rect);
    if rect.rows() < 2 {
        return Err("invalid: the source needs a header row and at least one record".into());
    }
    let fields: Vec<String> = (rect.c1..=rect.c2)
        .map(|c| {
            let t = item_text(sheet.value(rect.r1, c)).trim().to_string();
            if t.is_empty() {
                format!("Column{}", c - rect.c1 + 1)
            } else {
                t
            }
        })
        .collect();
    let mut records = Vec::new();
    for r in rect.r1 + 1..=rect.r2 {
        let row: Vec<Value> = (rect.c1..=rect.c2).map(|c| sheet.value(r, c).clone()).collect();
        if row.iter().any(|v| !v.is_empty()) {
            records.push(row);
        }
    }
    Ok(Source { fields, records, sheet: si, rect })
}

/// The fields of a source range (for the page's field list).
pub fn fields(doc: &Doc, home: usize, text: &str) -> Result<(Vec<String>, Vec<Vec<String>>), String> {
    let p = Pivot { source: text.to_string(), ..Default::default() };
    let d = data::Data::new(doc, home, &p)?;
    Ok((d.src.fields.clone(), (0..d.width()).map(|c| d.items(c).iter().map(item_text).collect()).collect()))
}

#[derive(Default, Clone, Copy)]
pub struct Acc {
    n: f64,
    count: f64,
    sum: f64,
    min: f64,
    max: f64,
    prod: f64,
    /// The mean so far and the sum of squares about it.
    mean: f64,
    squares: f64,
}

impl Acc {
    fn add(&mut self, v: &Value) {
        if v.is_empty() {
            return;
        }
        self.count += 1.0;
        if let Value::Num(x) = v {
            if self.n == 0.0 {
                self.min = *x;
                self.max = *x;
                self.prod = 1.0;
            }
            self.n += 1.0;
            self.sum += x;
            self.min = self.min.min(*x);
            self.max = self.max.max(*x);
            self.prod *= x;
            let d = x - self.mean;
            self.mean += d / self.n;
            self.squares += d * (x - self.mean);
        }
    }
    fn result(&self, func: &str) -> Value {
        match func {
            "count" => Value::Num(self.count),
            "countNums" => Value::Num(self.n),
            _ if self.n == 0.0 => {
                if self.count == 0.0 {
                    Value::Empty
                } else if func == "sum" {
                    Value::Num(0.0)
                } else {
                    Value::Err(crate::value::ErrKind::Div0)
                }
            }
            "average" => Value::Num(self.sum / self.n),
            "min" => Value::Num(self.min),
            "max" => Value::Num(self.max),
            "product" => Value::Num(self.prod),
            "stdDev" | "var" if self.n < 2.0 => Value::Err(crate::value::ErrKind::Div0),
            "stdDev" => Value::Num((self.squares / (self.n - 1.0)).sqrt()),
            "stdDevp" => Value::Num((self.squares / self.n).sqrt()),
            "var" => Value::Num(self.squares / (self.n - 1.0)),
            "varp" => Value::Num(self.squares / self.n),
            _ => Value::Num(self.sum),
        }
    }
}

/// The caption of a value field without one of its own.
pub fn func_caption(func: &str, field: &str, ko: bool) -> String {
    if ko {
        let w = match func {
            "count" => "개수",
            "average" => "평균",
            "min" => "최소",
            "max" => "최대",
            "product" => "곱",
            "countNums" => "숫자 개수",
            "stdDev" => "표본 표준 편차",
            "stdDevp" => "표준 편차",
            "var" => "표본 분산",
            "varp" => "분산",
            _ => "합계",
        };
        format!("{w} : {field}")
    } else {
        let w = match func {
            "count" => "Count",
            "average" => "Average",
            "min" => "Min",
            "max" => "Max",
            "product" => "Product",
            "countNums" => "Count Numbers",
            "stdDev" => "StdDev",
            "stdDevp" => "StdDevp",
            "var" => "Var",
            "varp" => "Varp",
            _ => "Sum",
        };
        format!("{w} of {field}")
    }
}

/// Fields used as report filters (not also row or column fields, and not filtered only by a slicer).
pub fn page_filters(p: &Pivot) -> Vec<usize> {
    let by_slicer = |f: &str| p.extra.get("slicerFields").and_then(|v| v.as_array()).is_some_and(|a| a.iter().any(|x| x.as_str() == Some(f)));
    p.filters.iter().enumerate().filter(|(_, f)| !p.rows.contains(&f.field) && !p.cols.contains(&f.field) && !by_slicer(&f.field)).map(|(i, _)| i).collect()
}

/// A pivot table by its id: on the sheet itself first, then anywhere in the workbook.
pub fn locate(doc: &Doc, home: usize, id: &str) -> Option<(usize, usize)> {
    let on = |si: usize| doc.sheets.get(si)?.pivots.iter().position(|p| p.id == id).map(|i| (si, i));
    on(home).or_else(|| (0..doc.sheets.len()).find_map(on))
}

/// Lays the pivot table out (positions relative to its top-left cell).
pub fn layout(doc: &Doc, home: usize, p: &Pivot, ko: bool) -> Result<Layout, String> {
    layout::layout(doc, None, home, p, ko)
}

/// Periods beside today become the days they are now.
pub fn settle_periods(p: &mut Pivot, now: f64) {
    for f in &mut p.filters {
        if let Some(days) = f.period.as_deref().and_then(|x| crate::cf::period(x, now)) {
            f.days = Some([days.0, days.1]);
        }
    }
}

/// Draws pivot `idx` of sheet `si` into its cells (clearing what it covered before).
pub fn draw(wb: &mut Workbook, si: usize, idx: usize) -> Result<Vec<Key>, String> {
    let now = wb.now();
    settle_periods(&mut wb.doc.sheet_mut(si).pivots[idx], now);
    let p = wb.doc.sheets[si].pivots[idx].clone();
    let ko = wb.lang.starts_with("ko");
    let (lay, formats, src_sheet, src_rect) = {
        let e = engine::Engine::new(&wb.doc, si, &p, ko)?;
        let lay = layout::place(&e, Some(&wb.styles), ko);
        // The formats of the source columns in the table.
        let mut cols: Vec<usize> = lay.cells.iter().filter_map(|c| c.col).collect();
        cols.sort_unstable();
        cols.dedup();
        let formats: std::collections::HashMap<usize, Option<String>> = cols.into_iter().map(|c| (c, layout::source_format(&wb.doc, &wb.styles, &e, c))).collect();
        (lay, formats, e.data.src.sheet, e.data.src.rect)
    };
    let area = Rect::new(p.r, p.c, p.r + lay.rows.max(1) - 1, p.c + lay.cols.max(1) - 1);
    if area.r2 >= MAX_ROWS || area.c2 >= MAX_COLS {
        return Err("invalid: the pivot table does not fit on the sheet".into());
    }
    if src_sheet == si && src_rect.intersects(&area) {
        return Err("invalid: the pivot table would cover its own source".into());
    }
    let old = p.range;
    {
        let sheet = &wb.doc.sheets[si];
        for (i, other) in sheet.pivots.iter().enumerate() {
            if i != idx && other.range.is_some_and(|r| r.intersects(&area)) {
                return Err("invalid: pivot tables cannot overlap".into());
            }
        }
        let blocked = sheet.cells_in(area).any(|(r, c, cell)| cell.has_content() && !old.is_some_and(|o| o.contains(r, c)));
        if blocked {
            return Err("invalid: the pivot table would overwrite cells that are not empty".into());
        }
    }
    let mut changed = clear_area(wb, si, old);
    for cell in &lay.cells {
        let (rr, cc) = (p.r + cell.r, p.c + cell.c);
        let input = match &cell.v {
            Value::Str(t) if t.is_empty() => String::new(),
            // The text for empty cells may be a number.
            Value::Str(t) if cell.value.is_some() && t.parse::<f64>().is_ok() => t.clone(),
            other => crate::io::input_for_value(other, "General"),
        };
        wb.set_input(si, rr, cc, &input)?;
        wb.doc.sheet_mut(si).cell_mut(rr, cc).style = 0;
        changed.push((si, rr, cc));
    }
    for (r, c, style) in look::Look::of_in(&wb.doc, p.style.as_ref()).cells(&lay, &p, &formats) {
        let format = style.num_fmt.clone();
        let id = if style == Default::default() { 0 } else { wb.styles.add(style) };
        let cell = wb.doc.sheet_mut(si).cell_mut(p.r + r, p.c + c);
        cell.style = id;
        // Dates and percentages are edited as such.
        if let (Value::Num(_), Some(f)) = (&cell.value, format) {
            cell.input = crate::io::input_for_value(&cell.value, &f);
        }
    }
    widen(wb, si, &p, &lay);
    let keys: Vec<(u32, u32)> = wb.doc.sheets[si].cells_in(area).map(|(r, c, _)| (r, c)).collect();
    let sheet = wb.doc.sheet_mut(si);
    for (r, c) in keys {
        sheet.tidy(r, c);
    }
    sheet.pivots[idx].range = Some(area);
    crate::chartx::sync_pivot(wb, si, idx);
    Ok(changed)
}

/// Makes the columns wide enough for the table (never narrower): its texts, and the buttons beside the labels.
fn widen(wb: &mut Workbook, si: usize, p: &Pivot, lay: &Layout) {
    let mut need = std::collections::BTreeMap::new();
    let sheet = &wb.doc.sheets[si];
    for x in &lay.cells {
        let c = p.c + x.c;
        let Some(cell) = sheet.get(p.r + x.r, c) else { continue };
        let st = wb.styles.get(cell.style);
        let text = crate::numfmt::format(&cell.value, wb.styles.num_fmt(cell.style)).text;
        let bold = if st.bold == Some(true) { 1.08 } else { 1.0 };
        let buttons = if matches!(x.kind, Kind::Header | Kind::Label) { 20.0 } else { 0.0 };
        let w = crate::ops::text_px(&text, st.size.unwrap_or(11.0)) * bold + 14.0 + buttons + x.indent as f64 * 9.0;
        let e: &mut f64 = need.entry(c).or_insert(0.0);
        *e = e.max(w.min(400.0).round());
    }
    need.retain(|c, w| *w > sheet.col_width(*c) && !sheet.hidden_cols.contains(c));
    if !need.is_empty() {
        wb.doc.sheet_mut(si).col_widths.extend(need);
    }
}

/// Empties the cells a pivot table covered.
pub fn clear_area(wb: &mut Workbook, si: usize, area: Option<Rect>) -> Vec<Key> {
    let mut changed = Vec::new();
    if let Some(o) = area {
        let keys: Vec<(u32, u32)> = wb.doc.sheets[si].cells_in(o).map(|(r, c, _)| (r, c)).collect();
        for (r, c) in keys {
            let _ = wb.set_input(si, r, c, "");
            let sheet = wb.doc.sheet_mut(si);
            if let Some(cell) = sheet.cells.get_mut(&(r, c)) {
                cell.style = 0;
            }
            sheet.tidy(r, c);
            changed.push((si, r, c));
        }
    }
    changed
}
