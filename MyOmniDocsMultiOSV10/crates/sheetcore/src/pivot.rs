//! Pivot tables: a summary of a source range (header row + records), laid out in cells.
//!
//! Layout from the table's top-left cell: one row per report filter and a blank row (only
//! when there are filters on fields that are not row or column fields), the header rows,
//! one row per row-field item (a total row under each outer item), and the grand total row.

use crate::addr::{Rect, MAX_COLS, MAX_ROWS};
use crate::calc::Key;
use crate::formula::{self, Expr};
use crate::model::{Doc, Pivot, Style};
use crate::value::Value;
use crate::workbook::Workbook;
use std::cmp::Ordering;
use std::collections::BTreeMap;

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

fn keys_cmp(a: &[Value], b: &[Value]) -> Ordering {
    for (x, y) in a.iter().zip(b) {
        let o = item_cmp(x, y);
        if o != Ordering::Equal {
            return o;
        }
    }
    a.len().cmp(&b.len())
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
    let s = source(doc, home, text)?;
    let mut items = Vec::new();
    for i in 0..s.fields.len() {
        let mut vals: Vec<Value> = Vec::new();
        for rec in &s.records {
            if !vals.iter().any(|v| item_text(v) == item_text(&rec[i])) {
                vals.push(rec[i].clone());
            }
        }
        vals.sort_by(item_cmp);
        items.push(vals.iter().map(item_text).collect());
    }
    Ok((s.fields, items))
}

fn find(fields: &[String], name: &str) -> Result<usize, String> {
    fields
        .iter()
        .position(|f| f == name)
        .or_else(|| fields.iter().position(|f| f.eq_ignore_ascii_case(name)))
        .ok_or_else(|| format!("invalid: no field \"{name}\" in the source"))
}

#[derive(Default, Clone, Copy)]
struct Acc {
    n: f64,
    count: f64,
    sum: f64,
    min: f64,
    max: f64,
    prod: f64,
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
            _ => Value::Num(self.sum),
        }
    }
}

/// How a laid-out cell is styled.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Header,
    Label,
    Data,
    Total,
    TotalLabel,
}

pub struct Layout {
    pub cells: Vec<(u32, u32, Value, Kind, usize)>,
    pub rows: u32,
    pub cols: u32,
    pub fields: Vec<String>,
}

pub fn func_caption(func: &str, field: &str, ko: bool) -> String {
    if ko {
        let w = match func {
            "count" => "개수",
            "average" => "평균",
            "min" => "최소",
            "max" => "최대",
            "product" => "곱",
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
    let src = source(doc, home, &p.source)?;
    let f = &src.fields;
    let rows: Vec<usize> = p.rows.iter().map(|n| find(f, n)).collect::<Result<_, _>>()?;
    let cols: Vec<usize> = p.cols.iter().map(|n| find(f, n)).collect::<Result<_, _>>()?;
    let vals: Vec<(usize, String, String)> = p
        .values
        .iter()
        .map(|v| {
            let i = find(f, &v.field)?;
            let cap = if v.name.trim().is_empty() { func_caption(&v.func, &f[i], ko) } else { v.name.clone() };
            Ok((i, v.func.clone(), cap))
        })
        .collect::<Result<_, String>>()?;
    let filters: Vec<(usize, Option<Vec<String>>)> = p.filters.iter().map(|x| Ok((find(f, &x.field)?, x.items.clone()))).collect::<Result<_, String>>()?;
    let records: Vec<&Vec<Value>> = src.records.iter().filter(|rec| filters.iter().all(|(i, items)| items.as_ref().is_none_or(|l| l.contains(&item_text(&rec[*i]))))).collect();

    let key = |rec: &Vec<Value>, fs: &[usize]| -> Vec<Value> { fs.iter().map(|&i| rec[i].clone()).collect() };
    let text_key = |k: &[Value]| -> Vec<String> { k.iter().map(item_text).collect() };
    // Unique row and column keys, sorted.
    let mut row_keys: Vec<Vec<Value>> = Vec::new();
    let mut col_keys: Vec<Vec<Value>> = Vec::new();
    {
        let mut seen_r: BTreeMap<Vec<String>, ()> = BTreeMap::new();
        let mut seen_c: BTreeMap<Vec<String>, ()> = BTreeMap::new();
        for rec in &records {
            let rk = key(rec, &rows);
            if seen_r.insert(text_key(&rk), ()).is_none() {
                row_keys.push(rk);
            }
            let ck = key(rec, &cols);
            if seen_c.insert(text_key(&ck), ()).is_none() {
                col_keys.push(ck);
            }
        }
    }
    row_keys.sort_by(|a, b| keys_cmp(a, b));
    col_keys.sort_by(|a, b| keys_cmp(a, b));
    if col_keys.is_empty() {
        col_keys.push(Vec::new());
    }
    // Sums for (row prefix, col key) pairs: row prefixes of every length (for subtotals).
    let nv = vals.len().max(1);
    let mut acc: BTreeMap<(Vec<String>, Option<Vec<String>>), Vec<Acc>> = BTreeMap::new();
    for rec in &records {
        let rk = text_key(&key(rec, &rows));
        let ck = text_key(&key(rec, &cols));
        for depth in 0..=rk.len() {
            for c in [Some(ck.clone()), None] {
                let e = acc.entry((rk[..depth].to_vec(), c)).or_insert_with(|| vec![Acc::default(); nv]);
                for (j, (i, _, _)) in vals.iter().enumerate() {
                    e[j].add(&rec[*i]);
                }
            }
        }
    }
    let get = |rp: &[String], ck: Option<&Vec<String>>, j: usize| -> Value {
        match acc.get(&(rp.to_vec(), ck.cloned())) {
            Some(a) => a[j].result(&vals[j].1),
            None => Value::Empty,
        }
    };

    let mut out: Vec<(u32, u32, Value, Kind, usize)> = Vec::new();
    let s = |t: &str| Value::Str(t.to_string());
    let mut r = 0u32;
    let pages = page_filters(p);
    for &fi in &pages {
        let (i, items) = &filters[fi];
        let shown = match items {
            None => s(if ko { "(모두)" } else { "(All)" }),
            Some(l) if l.len() == 1 => s(&l[0]),
            Some(_) => s(if ko { "(다중 항목)" } else { "(Multiple Items)" }),
        };
        out.push((r, 0, s(&f[*i]), Kind::Header, 0));
        out.push((r, 1, shown, Kind::Label, 0));
        r += 1;
    }
    if !pages.is_empty() {
        r += 1;
    }
    let label_cols = rows.len().max(1) as u32;
    let multi = vals.len() > 1;
    let has_cols = !cols.is_empty();
    let total_word = if ko { "요약" } else { "Total" };
    let grand = if ko { "총합계" } else { "Grand Total" };
    // Header rows.
    let col_header_rows = if has_cols { cols.len() as u32 + u32::from(multi) } else { 0 };
    let data_cols: Vec<(Option<&Vec<Value>>, usize)> = {
        let mut v = Vec::new();
        for ck in &col_keys {
            for j in 0..vals.len() {
                v.push((has_cols.then_some(ck), j));
            }
        }
        if has_cols && p.row_totals {
            for j in 0..vals.len() {
                v.push((None, j));
            }
        }
        v
    };
    if has_cols {
        for (li, &fi) in cols.iter().enumerate() {
            let hr = r + li as u32;
            out.push((hr, label_cols - 1, s(&f[fi]), Kind::Header, 0));
            if li == 0 && label_cols > 1 && !multi && !vals.is_empty() {
                out.push((hr, 0, s(&vals[0].2), Kind::Header, 0));
            }
            let mut prev: Option<Vec<String>> = None;
            for (k, (ck, j)) in data_cols.iter().enumerate() {
                let c = label_cols + k as u32;
                match ck {
                    Some(ck) => {
                        let pre = text_key(&ck[..=li]);
                        if *j == 0 && prev.as_ref() != Some(&pre) {
                            out.push((hr, c, ck[li].clone(), Kind::Header, 0));
                        }
                        prev = Some(pre);
                    }
                    None => {
                        if li == 0 && *j == 0 {
                            out.push((hr, c, s(grand), Kind::Header, 0));
                        }
                        prev = None;
                    }
                }
            }
        }
        if multi {
            let hr = r + cols.len() as u32;
            for (k, (_, j)) in data_cols.iter().enumerate() {
                out.push((hr, label_cols + k as u32, s(&vals[*j].2), Kind::Header, 0));
            }
        }
    }
    // The row-field header row (with value captions when there are no column fields).
    let hr = r + col_header_rows;
    if rows.is_empty() {
        out.push((hr, 0, s(""), Kind::Header, 0));
    }
    for (li, &fi) in rows.iter().enumerate() {
        out.push((hr, li as u32, s(&f[fi]), Kind::Header, 0));
    }
    if !has_cols {
        for (j, v) in vals.iter().enumerate() {
            out.push((hr, label_cols + j as u32, s(&v.2), Kind::Header, 0));
        }
    } else {
        for k in 0..data_cols.len() {
            out.push((hr, label_cols + k as u32, s(""), Kind::Header, 0));
        }
    }
    r = hr + 1;
    let put_data = |out: &mut Vec<(u32, u32, Value, Kind, usize)>, r: u32, rp: &[String], kind: Kind| {
        for (k, (ck, j)) in data_cols.iter().enumerate() {
            let tk = ck.map(|c| text_key(c));
            let v = if has_cols { get(rp, tk.as_ref(), *j) } else { get(rp, None, *j) };
            out.push((r, label_cols + k as u32, v, kind, vals[*j].0));
        }
    };
    // Body.
    if !rows.is_empty() {
        let mut prev: Vec<String> = Vec::new();
        let subtotal_levels = if p.subtotals { rows.len().saturating_sub(1) } else { 0 };
        for (ri, rk) in row_keys.iter().enumerate() {
            let tk = text_key(rk);
            for li in 0..rows.len() {
                if prev.len() <= li || prev[..=li] != tk[..=li] {
                    let v = if rk[li].is_empty() { s(if ko { "(비어 있음)" } else { "(blank)" }) } else { rk[li].clone() };
                    out.push((r, li as u32, v, Kind::Label, 0));
                }
            }
            put_data(&mut out, r, &tk, Kind::Data);
            r += 1;
            prev = tk.clone();
            // Subtotal rows for outer levels that end here.
            let next = row_keys.get(ri + 1).map(|k| text_key(k));
            for li in (0..subtotal_levels).rev() {
                let ends = next.as_ref().is_none_or(|n| n[..=li] != tk[..=li]);
                if ends {
                    let label = format!("{} {}", item_text(&rk[li]), total_word);
                    out.push((r, li as u32, s(&label), Kind::TotalLabel, 0));
                    put_data(&mut out, r, &tk[..=li], Kind::Total);
                    r += 1;
                }
            }
        }
    }
    if p.col_totals || rows.is_empty() {
        out.push((r, 0, s(grand), Kind::TotalLabel, 0));
        put_data(&mut out, r, &[], Kind::Total);
        r += 1;
    }
    let cols_n = label_cols + data_cols.len().max(1) as u32;
    Ok(Layout { cells: out, rows: r, cols: cols_n, fields: src.fields.clone() })
}

/// Draws pivot `idx` of sheet `si` into its cells (clearing what it covered before).
pub fn draw(wb: &mut Workbook, si: usize, idx: usize) -> Result<Vec<Key>, String> {
    let p = wb.doc.sheets[si].pivots[idx].clone();
    let ko = wb.lang.starts_with("ko");
    let lay = layout(&wb.doc, si, &p, ko)?;
    let area = Rect::new(p.r, p.c, p.r + lay.rows.max(1) - 1, p.c + lay.cols.max(1) - 1);
    if area.r2 >= MAX_ROWS || area.c2 >= MAX_COLS {
        return Err("invalid: the pivot table does not fit on the sheet".into());
    }
    let src = source(&wb.doc, si, &p.source)?;
    if src.sheet == si && src.rect.intersects(&area) {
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
    // Styles.
    let src_fmts: Vec<Option<String>> = {
        let s = &wb.doc.sheets[src.sheet];
        (src.rect.c1..=src.rect.c2)
            .map(|c| (src.rect.r1 + 1..=src.rect.r2).find_map(|r| s.get(r, c).filter(|x| matches!(x.value, Value::Num(_))).map(|x| wb.styles.num_fmt(x.style).to_string())).filter(|f| f != "General"))
            .collect()
    };
    let head = wb.styles.add(Style { bold: Some(true), fill: Some("#dde7f5".into()), ..Default::default() });
    let total = wb.styles.add(Style { bold: Some(true), ..Default::default() });
    let mut fmt_styles: BTreeMap<(usize, bool), u32> = BTreeMap::new();
    for (r, c, v, kind, field) in lay.cells {
        let (rr, cc) = (p.r + r, p.c + c);
        let style = match kind {
            Kind::Header => head,
            Kind::TotalLabel => total,
            Kind::Label => 0,
            Kind::Data | Kind::Total => {
                let bold = kind == Kind::Total;
                match fmt_styles.get(&(field, bold)) {
                    Some(s) => *s,
                    None => {
                        let st = Style { bold: bold.then_some(true), num_fmt: src_fmts.get(field).cloned().flatten(), ..Default::default() };
                        let s = if st == Style::default() { 0 } else { wb.styles.add(st) };
                        fmt_styles.insert((field, bold), s);
                        s
                    }
                }
            }
        };
        let input = match &v {
            Value::Str(t) if t.is_empty() => String::new(),
            other => crate::io::input_for_value(other, "General"),
        };
        wb.set_input(si, rr, cc, &input)?;
        let sheet = wb.doc.sheet_mut(si);
        sheet.cell_mut(rr, cc).style = style;
        sheet.tidy(rr, cc);
        changed.push((si, rr, cc));
    }
    wb.doc.sheet_mut(si).pivots[idx].range = Some(area);
    crate::chartx::sync_pivot(wb, si, idx);
    Ok(changed)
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{PivotFilter, PivotValue};

    fn book() -> Workbook {
        let mut wb = Workbook::new("en");
        let rows = [
            ["Region", "Product", "Year", "Sales"],
            ["East", "Pens", "2025", "10"],
            ["East", "Pens", "2026", "20"],
            ["West", "Pens", "2025", "5"],
            ["East", "Ink", "2025", "7"],
            ["West", "Ink", "2026", "3"],
        ];
        for (r, row) in rows.iter().enumerate() {
            for (c, v) in row.iter().enumerate() {
                wb.set_input(0, r as u32, c as u32, v).unwrap();
            }
        }
        wb.recalc_all();
        wb
    }

    fn pivot() -> Pivot {
        Pivot {
            id: "p1".into(),
            source: "Sheet1!A1:D6".into(),
            r: 0,
            c: 6,
            rows: vec!["Region".into()],
            values: vec![PivotValue { field: "Sales".into(), func: "sum".into(), name: String::new() }],
            row_totals: true,
            col_totals: true,
            subtotals: true,
            ..Default::default()
        }
    }

    fn text(wb: &Workbook, r: u32, c: u32) -> String {
        wb.doc.sheets[0].value(r, c).plain_text()
    }

    #[test]
    fn rows_and_sum() {
        let mut wb = book();
        wb.doc.sheet_mut(0).pivots.push(pivot());
        draw(&mut wb, 0, 0).unwrap();
        assert_eq!(text(&wb, 0, 6), "Region");
        assert_eq!(text(&wb, 0, 7), "Sum of Sales");
        assert_eq!((text(&wb, 1, 6), text(&wb, 1, 7)), ("East".into(), "37".into()));
        assert_eq!((text(&wb, 2, 6), text(&wb, 2, 7)), ("West".into(), "8".into()));
        assert_eq!((text(&wb, 3, 6), text(&wb, 3, 7)), ("Grand Total".into(), "45".into()));
        assert_eq!(wb.doc.sheets[0].pivots[0].range, Some(Rect::new(0, 6, 3, 7)));
    }

    #[test]
    fn columns_filters_functions_subtotals() {
        let mut wb = book();
        let mut p = pivot();
        p.rows = vec!["Region".into(), "Product".into()];
        p.cols = vec!["Year".into()];
        p.values = vec![PivotValue { field: "Sales".into(), func: "count".into(), name: String::new() }, PivotValue { field: "Sales".into(), func: "max".into(), name: "Top".into() }];
        p.filters = vec![PivotFilter { field: "Product".into(), items: Some(vec!["Pens".into()]) }];
        wb.doc.sheet_mut(0).pivots.push(p);
        draw(&mut wb, 0, 0).unwrap();
        // Header rows: Year items, then value captions, then row fields.
        assert_eq!(text(&wb, 0, 7), "Year");
        assert_eq!(text(&wb, 0, 8), "2025");
        assert_eq!(text(&wb, 0, 10), "2026");
        assert_eq!(text(&wb, 0, 12), "Grand Total");
        assert_eq!(text(&wb, 1, 8), "Count of Sales");
        assert_eq!(text(&wb, 1, 9), "Top");
        assert_eq!(text(&wb, 2, 6), "Region");
        assert_eq!(text(&wb, 2, 7), "Product");
        // East / Pens: 2025 count 1 max 10; 2026 count 1 max 20; total count 2 max 20.
        assert_eq!(text(&wb, 3, 6), "East");
        assert_eq!(text(&wb, 3, 7), "Pens");
        assert_eq!((text(&wb, 3, 8), text(&wb, 3, 9), text(&wb, 3, 10), text(&wb, 3, 11)), ("1".into(), "10".into(), "1".into(), "20".into()));
        assert_eq!((text(&wb, 3, 12), text(&wb, 3, 13)), ("2".into(), "20".into()));
        assert_eq!(text(&wb, 4, 6), "East Total");
        assert_eq!(text(&wb, 5, 6), "West");
        assert_eq!(text(&wb, 6, 6), "West Total");
        assert_eq!(text(&wb, 7, 6), "Grand Total");
        assert_eq!(text(&wb, 7, 12), "3");
    }

    #[test]
    fn page_filter_rows_and_redraw() {
        let mut wb = book();
        let mut p = pivot();
        p.filters = vec![PivotFilter { field: "Year".into(), items: Some(vec!["2026".into()]) }];
        wb.doc.sheet_mut(0).pivots.push(p);
        draw(&mut wb, 0, 0).unwrap();
        assert_eq!((text(&wb, 0, 6), text(&wb, 0, 7)), ("Year".into(), "2026".into()));
        assert_eq!(text(&wb, 1, 6), "");
        assert_eq!(text(&wb, 2, 6), "Region");
        assert_eq!((text(&wb, 3, 6), text(&wb, 3, 7)), ("East".into(), "20".into()));
        assert_eq!((text(&wb, 5, 6), text(&wb, 5, 7)), ("Grand Total".into(), "23".into()));
        // Redraw with fewer rows clears the old cells.
        wb.doc.sheet_mut(0).pivots[0].filters.clear();
        wb.doc.sheet_mut(0).pivots[0].rows.clear();
        draw(&mut wb, 0, 0).unwrap();
        assert_eq!(text(&wb, 1, 6), "Grand Total");
        assert_eq!(text(&wb, 1, 7), "45");
        assert_eq!(text(&wb, 3, 6), "");
        // Cells in the way are not overwritten.
        wb.set_input(0, 5, 6, "x").unwrap();
        wb.doc.sheet_mut(0).pivots[0].rows = vec!["Product".into(), "Region".into()];
        assert!(draw(&mut wb, 0, 0).is_err());
    }

    #[test]
    fn field_list() {
        let wb = book();
        let (f, items) = fields(&wb.doc, 0, "A1:D6").unwrap();
        assert_eq!(f, vec!["Region", "Product", "Year", "Sales"]);
        assert_eq!(items[1], vec!["Ink", "Pens"]);
        assert_eq!(items[2], vec!["2025", "2026"]);
    }
}
