//! Formatted tables (list objects) and slicers: binding structured references, the table styles,
//! header / total rows, calculated columns, growing a table as the user types next to it, and slicer items.

use crate::addr::{Rect, MAX_COLS, MAX_ROWS};
use crate::formula::adjust::offset_relative;
use crate::formula::{self, CRef, Expr, RefExpr, TableArea, TableRef};
use crate::model::{Doc, Sheet, Slicer, Style, Table, TableColumn};
use crate::numfmt;
use crate::workbook::Workbook;
use serde_json::{json, Value as Json};
use std::sync::Arc;

type Res<T> = Result<T, String>;

// ───────────────────────── finding tables

/// (sheet, index) of the table with this name (case-insensitive).
pub fn find(doc: &Doc, name: &str) -> Option<(usize, usize)> {
    doc.sheets.iter().enumerate().find_map(|(si, s)| s.tables.iter().position(|t| t.name.eq_ignore_ascii_case(name)).map(|ti| (si, ti)))
}

/// The table covering (r, c).
pub fn at(sheet: &Sheet, r: u32, c: u32) -> Option<usize> {
    sheet.tables.iter().position(|t| t.range.contains(r, c))
}

/// Whether a name is a valid table name (and not a cell reference).
pub fn valid_name(name: &str) -> bool {
    let mut ch = name.chars();
    let first_ok = ch.next().is_some_and(|c| c.is_alphabetic() || c == '_' || c == '\\');
    first_ok
        && name.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '.')
        && name.chars().count() <= 255
        && formula::parse(name).map(|e| matches!(e, Expr::Name(_))).unwrap_or(false)
        && !["R", "C"].contains(&name.to_ascii_uppercase().as_str())
}

/// The first free name `base1`, `base2`, … (tables and defined names share one namespace).
pub fn unique_name(doc: &Doc, base: &str) -> String {
    for i in 1.. {
        let n = format!("{base}{i}");
        if find(doc, &n).is_none() && !doc.names.iter().any(|d| d.name.eq_ignore_ascii_case(&n)) {
            return n;
        }
    }
    unreachable!()
}

fn cell_text(sheet: &Sheet, r: u32, c: u32) -> String {
    sheet.get(r, c).map(|x| crate::pivot::item_text(&x.value)).unwrap_or_default().trim().to_string()
}

/// Column names from the header cells (blank ones become `Column1`…; repeats get a number).
pub fn header_names(sheet: &Sheet, t: &Table) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for (i, c) in (t.range.c1..=t.range.c2).enumerate() {
        let mut n = if t.header { cell_text(sheet, t.range.r1, c) } else { String::new() };
        if n.is_empty() {
            n = t.columns.get(i).map(|x| x.name.clone()).filter(|x| !x.is_empty()).unwrap_or_else(|| format!("Column{}", i + 1));
        }
        n = unique_in(&out, &n);
        out.push(n);
    }
    out
}

fn unique_in(names: &[String], n: &str) -> String {
    if !names.iter().any(|x| x.eq_ignore_ascii_case(n)) {
        return n.to_string();
    }
    for k in 2.. {
        let m = format!("{n}{k}");
        if !names.iter().any(|x| x.eq_ignore_ascii_case(&m)) {
            return m;
        }
    }
    unreachable!()
}

// ───────────────────────── binding structured references

fn rect_ref(sheet: Option<String>, r: Rect) -> RefExpr {
    let a = CRef { row: Some(r.r1), col: Some(r.c1), row_abs: true, col_abs: true };
    let b = CRef { row: Some(r.r2), col: Some(r.c2), row_abs: true, col_abs: true };
    RefExpr { sheet, a, b: (r.r1 != r.r2 || r.c1 != r.c2).then_some(b), invalid: false }
}

/// The range a structured reference stands for, seen from (home, r, c).
fn resolve(doc: &Doc, home: usize, r: u32, c: u32, t: &TableRef) -> Option<(RefExpr, String, bool)> {
    let (si, ti) = match &t.table {
        Some(n) => find(doc, n)?,
        None => (home, at(&doc.sheets[home], r, c)?),
    };
    let tb = &doc.sheets[si].tables[ti];
    let (c1, c2) = match (&t.col1, &t.col2) {
        (Some(a), Some(b)) => {
            let (x, y) = (tb.col_of(a)?, tb.col_of(b)?);
            (x.min(y), x.max(y))
        }
        (Some(a), None) => (tb.col_of(a)?, tb.col_of(a)?),
        _ => (tb.range.c1, tb.range.c2),
    };
    let data = tb.data();
    let (r1, r2) = match t.area {
        TableArea::Data => {
            let d = data?;
            (d.r1, d.r2)
        }
        TableArea::All => (tb.range.r1, tb.range.r2),
        TableArea::Headers => (tb.header_row()?, tb.header_row()?),
        TableArea::Totals => (tb.totals_row()?, tb.totals_row()?),
        TableArea::ThisRow => {
            let d = data?;
            if si != home || r < d.r1 || r > d.r2 {
                return None;
            }
            (r, r)
        }
        TableArea::HeadersData => (tb.range.r1, data.map(|d| d.r2).unwrap_or(tb.range.r1)),
        TableArea::DataTotals => (data.map(|d| d.r1).or(tb.totals_row())?, tb.range.r2),
    };
    let sheet = (si != home).then(|| doc.sheets[si].name.clone());
    let inside = si == home && tb.range.contains(r, c);
    Some((rect_ref(sheet, Rect::new(r1, c1, r2, c2)), tb.name.clone(), inside))
}

fn has_table_refs(e: &Expr, doc: &Doc) -> bool {
    let mut any = false;
    e.walk(&mut |x| match x {
        Expr::Table(_) => any = true,
        Expr::Name(n) if find(doc, n).is_some() => any = true,
        _ => {}
    });
    any
}

/// Binds every structured reference of `e` (a plain table name becomes `Table[]`). Whether anything changed.
pub fn bind_expr(doc: &Doc, home: usize, r: u32, c: u32, e: &mut Expr) -> bool {
    let mut changed = false;
    e.walk_mut(&mut |x| {
        if let Expr::Name(n) = x {
            if find(doc, n).is_some() && !doc.names.iter().any(|d| d.name.eq_ignore_ascii_case(n)) {
                *x = Expr::Table(Box::new(TableRef { table: Some(n.clone()), area: TableArea::Data, col1: None, col2: None, bound: None, resolved: None }));
                changed = true;
            }
        }
        if let Expr::Table(t) = x {
            let got = resolve(doc, home, r, c, t);
            let (bound, resolved) = match &got {
                Some((b, n, _)) => (Some(b.clone()), Some(n.clone())),
                None => (None, None),
            };
            // A this-row reference inside its own table drops the table name, as typed.
            if let Some((_, n, true)) = &got {
                if t.area == TableArea::ThisRow && t.table.as_ref().is_some_and(|x| x.eq_ignore_ascii_case(n)) {
                    t.table = None;
                    changed = true;
                }
            }
            if t.bound != bound || t.resolved != resolved {
                t.bound = bound;
                t.resolved = resolved;
                changed = true;
            }
        }
    });
    changed
}

/// Binds the structured references of every formula; true when any formula changed.
pub fn rebind(wb: &mut Workbook) -> bool {
    let mut changed = false;
    for si in 0..wb.doc.sheets.len() {
        let keys: Vec<(u32, u32)> = wb.doc.sheets[si]
            .cells
            .iter()
            .filter(|(_, cell)| cell.formula.as_ref().is_some_and(|f| matches!(**f, Expr::Table(_)) || has_table_refs(f, &wb.doc)))
            .map(|(k, _)| *k)
            .collect();
        for (r, c) in keys {
            let Some(f) = wb.doc.sheets[si].get(r, c).and_then(|x| x.formula.clone()) else { continue };
            let mut e = (*f).clone();
            if bind_expr(&wb.doc, si, r, c, &mut e) {
                let cell = wb.doc.sheet_mut(si).cell_mut(r, c);
                cell.input = format!("={}", formula::print(&e));
                cell.formula = Some(Arc::new(e));
                changed = true;
            }
        }
    }
    if changed {
        wb.invalidate();
    }
    changed
}

/// Renames a table or its columns in every formula. `col`: (old, new) column names of table `table`.
pub fn rename_refs(wb: &mut Workbook, table: &str, new_table: Option<&str>, col: Option<(&str, &str)>) {
    for si in 0..wb.doc.sheets.len() {
        let keys: Vec<(u32, u32)> = wb.doc.sheets[si].cells.iter().filter(|(_, x)| x.formula.is_some()).map(|(k, _)| *k).collect();
        for (r, c) in keys {
            let Some(f) = wb.doc.sheets[si].get(r, c).and_then(|x| x.formula.clone()) else { continue };
            let mut e = (*f).clone();
            let mut changed = false;
            e.walk_mut(&mut |x| {
                if let Expr::Table(t) = x {
                    let target = t.table.clone().or_else(|| t.resolved.clone());
                    if !target.is_some_and(|n| n.eq_ignore_ascii_case(table)) {
                        return;
                    }
                    if let (Some(nn), Some(_)) = (new_table, &t.table) {
                        t.table = Some(nn.to_string());
                        changed = true;
                    }
                    if new_table.is_some() {
                        t.resolved = new_table.map(str::to_string);
                    }
                    if let Some((old, new)) = col {
                        for cn in [&mut t.col1, &mut t.col2] {
                            if cn.as_deref().is_some_and(|x| x.eq_ignore_ascii_case(old)) {
                                *cn = Some(new.to_string());
                                changed = true;
                            }
                        }
                    }
                }
            });
            if changed {
                let cell = wb.doc.sheet_mut(si).cell_mut(r, c);
                cell.input = format!("={}", formula::print(&e));
                cell.formula = Some(Arc::new(e));
            }
        }
    }
    // Calculated column formulas kept as text.
    for si in 0..wb.doc.sheets.len() {
        for ti in 0..wb.doc.sheets[si].tables.len() {
            for ci in 0..wb.doc.sheets[si].tables[ti].columns.len() {
                let Some(text) = wb.doc.sheets[si].tables[ti].columns[ci].formula.clone() else { continue };
                if let Ok(mut e) = formula::parse(text.trim_start_matches('=')) {
                    let mut changed = false;
                    e.walk_mut(&mut |x| {
                        if let Expr::Table(t) = x {
                            if let (Some(nn), Some(tn)) = (new_table, &t.table) {
                                if tn.eq_ignore_ascii_case(table) {
                                    t.table = Some(nn.to_string());
                                    changed = true;
                                }
                            }
                            if let Some((old, new)) = col {
                                let own = t.table.is_none() && wb.doc.sheets[si].tables[ti].name.eq_ignore_ascii_case(new_table.unwrap_or(table));
                                let named = t.table.as_deref().is_some_and(|x| x.eq_ignore_ascii_case(new_table.unwrap_or(table)));
                                if own || named {
                                    for cn in [&mut t.col1, &mut t.col2] {
                                        if cn.as_deref().is_some_and(|x| x.eq_ignore_ascii_case(old)) {
                                            *cn = Some(new.to_string());
                                            changed = true;
                                        }
                                    }
                                }
                            }
                        }
                    });
                    if changed {
                        wb.doc.sheet_mut(si).tables[ti].columns[ci].formula = Some(format!("={}", formula::print(&e)));
                    }
                }
            }
        }
    }
    wb.invalidate();
}

/// Replaces the structured references to `table` by plain references (before the table goes away).
pub fn unstructure(wb: &mut Workbook, table: &str) {
    for si in 0..wb.doc.sheets.len() {
        let keys: Vec<(u32, u32)> = wb.doc.sheets[si].cells.iter().filter(|(_, x)| x.formula.is_some()).map(|(k, _)| *k).collect();
        for (r, c) in keys {
            let Some(f) = wb.doc.sheets[si].get(r, c).and_then(|x| x.formula.clone()) else { continue };
            let mut e = (*f).clone();
            let mut changed = false;
            e.walk_mut(&mut |x| {
                if let Expr::Table(t) = x {
                    if t.resolved.as_deref().is_some_and(|n| n.eq_ignore_ascii_case(table)) {
                        *x = match &t.bound {
                            Some(b) => {
                                let mut b = b.clone();
                                if t.area == TableArea::ThisRow {
                                    b.a.row_abs = false;
                                    if let Some(bb) = &mut b.b {
                                        bb.row_abs = false;
                                    }
                                }
                                Expr::Ref(b)
                            }
                            None => Expr::Err(crate::value::ErrKind::Ref),
                        };
                        changed = true;
                    }
                }
            });
            if changed {
                let cell = wb.doc.sheet_mut(si).cell_mut(r, c);
                cell.input = format!("={}", formula::print(&e));
                cell.formula = Some(Arc::new(e));
            }
        }
    }
    wb.invalidate();
}

// ───────────────────────── table styles

/// How a table style looks: what the page paints under the cells (and what "convert to range" keeps).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Look {
    pub header_fill: Option<String>,
    pub header_color: Option<String>,
    pub band: Option<String>,
    pub band2: Option<String>,
    pub col_band: Option<String>,
    pub body_color: Option<String>,
    pub total_fill: Option<String>,
    pub border: Option<String>,
    pub header_border: Option<String>,
    pub total_border: Option<String>,
    pub emphasis_fill: Option<String>,
}

pub(crate) const ACCENTS: [u32; 7] = [0x000000, 0x4472c4, 0xed7d31, 0xa5a5a5, 0xffc000, 0x5b9bd5, 0x70ad47];

pub(crate) fn hex(c: u32) -> String {
    format!("#{c:06x}")
}

/// The colour mixed with white (`f` = 0 keeps it, 1 is white).
pub(crate) fn tint(c: u32, f: f64) -> String {
    let ch = |s: u32| {
        let v = ((c >> s) & 0xFF) as f64;
        (v + (255.0 - v) * f).round() as u32
    };
    hex(ch(16) << 16 | ch(8) << 8 | ch(0))
}

/// The colour mixed with black.
pub(crate) fn shade(c: u32, f: f64) -> String {
    let ch = |s: u32| ((((c >> s) & 0xFF) as f64) * (1.0 - f)).round() as u32;
    hex(ch(16) << 16 | ch(8) << 8 | ch(0))
}

/// The look of a built-in style name (`TableStyleLight1`‥21, `TableStyleMedium1`‥28, `TableStyleDark1`‥11; `None`).
pub fn look(name: &str) -> Look {
    let (family, n) = if let Some(n) = name.strip_prefix("TableStyleLight") {
        ("light", n.parse::<usize>().unwrap_or(1))
    } else if let Some(n) = name.strip_prefix("TableStyleMedium") {
        ("medium", n.parse::<usize>().unwrap_or(2))
    } else if let Some(n) = name.strip_prefix("TableStyleDark") {
        ("dark", n.parse::<usize>().unwrap_or(1))
    } else {
        return Look::default();
    };
    let n = n.max(1);
    let group = (n - 1) / 7;
    let acc = ACCENTS[(n - 1) % 7];
    let main = if acc == 0 { 0x404040 } else { acc };
    let mut l = Look::default();
    match (family, group) {
        ("light", 0) => {
            l.band = Some(tint(main, 0.8));
            l.header_border = Some(hex(main));
            l.border = Some(hex(main));
            l.total_border = Some(hex(main));
            l.header_color = Some(if acc == 0 { "#000000".into() } else { shade(main, 0.25) });
            l.body_color = l.header_color.clone();
        }
        ("light", 1) => {
            l.header_fill = Some(hex(main));
            l.header_color = Some("#ffffff".into());
            l.border = Some(hex(main));
            l.total_border = Some(hex(main));
        }
        ("light", _) => {
            l.band = Some(tint(main, 0.8));
            l.border = Some(hex(main));
            l.header_border = Some(hex(main));
            l.total_border = Some(hex(main));
        }
        ("medium", 0) | ("medium", 2) => {
            l.header_fill = Some(hex(main));
            l.header_color = Some("#ffffff".into());
            l.band = Some(tint(main, 0.8));
            l.band2 = Some(tint(main, 0.9));
            l.col_band = Some(tint(main, 0.75));
            l.total_border = Some(hex(main));
            if group == 2 {
                l.border = Some("#ffffff".into());
                l.band = Some(tint(main, 0.6));
                l.band2 = Some(tint(main, 0.8));
            }
        }
        ("medium", 1) => {
            l.header_fill = Some("#000000".into());
            l.header_color = Some("#ffffff".into());
            l.band = Some(tint(main, 0.6));
            l.band2 = Some(tint(main, 0.8));
            l.col_band = Some(tint(main, 0.5));
            l.border = Some("#ffffff".into());
            l.total_border = Some("#000000".into());
        }
        ("medium", _) => {
            l.header_fill = Some(tint(main, 0.4));
            l.band = Some(tint(main, 0.6));
            l.band2 = Some(tint(main, 0.8));
            l.col_band = Some(tint(main, 0.5));
            l.border = Some(hex(main));
            l.total_border = Some(hex(main));
        }
        ("dark", 0) => {
            l.header_fill = Some("#000000".into());
            l.header_color = Some("#ffffff".into());
            l.band = Some(shade(main, 0.25));
            l.band2 = Some(hex(main));
            l.col_band = Some(shade(main, 0.35));
            l.body_color = Some("#ffffff".into());
            l.total_fill = Some(shade(main, 0.5));
            l.emphasis_fill = Some(shade(main, 0.5));
        }
        _ => {
            l.header_fill = Some(hex(main));
            l.header_color = Some("#ffffff".into());
            l.band = Some(tint(main, 0.6));
            l.band2 = Some(tint(main, 0.8));
            l.col_band = Some(tint(main, 0.5));
            l.total_fill = Some(tint(main, 0.6));
        }
    }
    l
}

/// Every built-in style name, light first.
pub fn style_names() -> Vec<String> {
    let mut out = Vec::new();
    out.extend((1..=21).map(|i| format!("TableStyleLight{i}")));
    out.extend((1..=28).map(|i| format!("TableStyleMedium{i}")));
    out.extend((1..=11).map(|i| format!("TableStyleDark{i}")));
    out
}

pub fn look_json(l: &Look) -> Json {
    json!({
        "headerFill": l.header_fill, "headerColor": l.header_color, "band": l.band, "band2": l.band2, "colBand": l.col_band,
        "bodyColor": l.body_color, "totalFill": l.total_fill, "border": l.border, "headerBorder": l.header_border,
        "totalBorder": l.total_border, "emphasisFill": l.emphasis_fill,
    })
}

/// The fill and text colour a table gives cell (r, c): what the page paints and "convert to range" bakes in.
pub fn cell_look(t: &Table, l: &Look, r: u32, c: u32) -> (Option<String>, Option<String>, bool) {
    let header = t.header_row() == Some(r);
    let total = t.totals_row() == Some(r);
    if header {
        return (l.header_fill.clone(), l.header_color.clone(), true);
    }
    if total {
        return (l.total_fill.clone(), l.body_color.clone(), true);
    }
    let Some(d) = t.data() else { return (None, None, false) };
    let emph = (t.first_col && c == t.range.c1) || (t.last_col && c == t.range.c2);
    let row_i = r - d.r1;
    let col_i = c - t.range.c1;
    let fill = if emph && l.emphasis_fill.is_some() {
        l.emphasis_fill.clone()
    } else if t.banded_rows && row_i % 2 == 0 && l.band.is_some() {
        l.band.clone()
    } else if t.banded_rows && row_i % 2 == 1 && l.band2.is_some() {
        l.band2.clone()
    } else if t.banded_cols && col_i % 2 == 0 {
        l.col_band.clone().or(l.band.clone())
    } else {
        None
    };
    (fill, l.body_color.clone(), emph)
}

// ───────────────────────── total row

pub fn subtotal_code(f: &str) -> Option<u32> {
    Some(match f {
        "average" => 101,
        "countNums" => 102,
        "count" => 103,
        "max" => 104,
        "min" => 105,
        "stdDev" => 107,
        "sum" => 109,
        "var" => 110,
        _ => return None,
    })
}

fn col_token(name: &str) -> String {
    formula::structured::print_table_ref(
        &TableRef { table: None, area: TableArea::Data, col1: Some(name.to_string()), col2: None, bound: None, resolved: None },
        false,
    )
}

/// Writes the total row's cells from the columns' functions and labels.
pub fn write_totals(wb: &mut Workbook, si: usize, ti: usize) -> Res<()> {
    let t = wb.doc.sheets[si].tables[ti].clone();
    let Some(r) = t.totals_row() else { return Ok(()) };
    for (i, col) in t.columns.iter().enumerate() {
        let c = t.range.c1 + i as u32;
        let input = match col.total.as_deref() {
            Some("custom") => continue,
            Some(f) => match subtotal_code(f) {
                Some(code) => format!("=SUBTOTAL({code},{})", col_token(&col.name)),
                None => col.total_label.clone().unwrap_or_default(),
            },
            None => col.total_label.clone().unwrap_or_default(),
        };
        wb.set_input(si, r, c, &input)?;
    }
    Ok(())
}

// ───────────────────────── calculated columns

/// Fills the empty data cells of calculated columns (rows added to the table).
pub fn fill_calculated(wb: &mut Workbook, si: usize, ti: usize, rows: &[u32]) -> Res<()> {
    let t = wb.doc.sheets[si].tables[ti].clone();
    let Some(d) = t.data() else { return Ok(()) };
    for (i, col) in t.columns.iter().enumerate() {
        let Some(f) = &col.formula else { continue };
        let Ok(base) = formula::parse(f.trim_start_matches('=')) else { continue };
        let c = t.range.c1 + i as u32;
        for &r in rows {
            if r < d.r1 || r > d.r2 || wb.doc.sheets[si].get(r, c).is_some_and(|x| x.has_content()) {
                continue;
            }
            let mut e = base.clone();
            offset_relative(&mut e, r as i64 - d.r1 as i64, 0);
            wb.set_input(si, r, c, &format!("={}", formula::print(&e)))?;
        }
    }
    Ok(())
}

/// A formula typed into a table column: when the column's other data cells are empty (or it is already a
/// calculated column), the formula fills the whole column. Returns the cells written.
pub fn calculated_column(wb: &mut Workbook, si: usize, r: u32, c: u32, input: &str) -> Res<Vec<(u32, u32)>> {
    let mut out = Vec::new();
    if !input.starts_with('=') {
        return Ok(out);
    }
    let Some(ti) = at(&wb.doc.sheets[si], r, c) else { return Ok(out) };
    let t = wb.doc.sheets[si].tables[ti].clone();
    let Some(d) = t.data() else { return Ok(out) };
    if r < d.r1 || r > d.r2 || d.rows() < 2 {
        return Ok(out);
    }
    let ci = (c - t.range.c1) as usize;
    let others_empty = (d.r1..=d.r2).filter(|&x| x != r).all(|x| !wb.doc.sheets[si].get(x, c).is_some_and(|cell| cell.has_content()));
    if !others_empty && t.columns[ci].formula.is_none() {
        return Ok(out);
    }
    let Ok(e) = formula::parse(&input[1..]) else { return Ok(out) };
    let mut first = e.clone();
    offset_relative(&mut first, d.r1 as i64 - r as i64, 0);
    let text = format!("={}", formula::print(&first));
    wb.doc.sheet_mut(si).tables[ti].columns[ci].formula = Some(text);
    for x in d.r1..=d.r2 {
        if x == r {
            continue;
        }
        let mut e2 = first.clone();
        offset_relative(&mut e2, x as i64 - d.r1 as i64, 0);
        wb.set_input(si, x, c, &format!("={}", formula::print(&e2)))?;
        out.push((x, c));
    }
    Ok(out)
}

// ───────────────────────── growing and keeping tables in shape

/// Typing right below or right of a table makes it grow to take the cell in. Returns the rows added.
pub fn auto_expand(wb: &mut Workbook, si: usize, r: u32, c: u32, input: &str) -> Option<(usize, Vec<u32>)> {
    if input.is_empty() || at(&wb.doc.sheets[si], r, c).is_some() {
        return None;
    }
    let sheet = &wb.doc.sheets[si];
    let ti = sheet.tables.iter().position(|t| {
        (!t.totals && r == t.range.r2 + 1 && c >= t.range.c1 && c <= t.range.c2 && r < MAX_ROWS)
            || (c == t.range.c2 + 1 && r >= t.range.r1 && r <= t.range.r2 && c < MAX_COLS)
    })?;
    let t = &sheet.tables[ti];
    let mut nt = t.clone();
    let mut rows = Vec::new();
    if r == t.range.r2 + 1 {
        nt.range.r2 += 1;
        rows.push(r);
    } else {
        nt.range.c2 += 1;
    }
    // Never grow over another table or a pivot table.
    if sheet.tables.iter().enumerate().any(|(i, o)| i != ti && o.range.intersects(&nt.range)) || sheet.pivots.iter().any(|p| p.range.is_some_and(|x| x.intersects(&nt.range))) {
        return None;
    }
    wb.doc.sheet_mut(si).tables[ti] = nt;
    Some((ti, rows))
}

/// After structural changes: column names follow the header cells (renaming references), new columns get
/// a header, the total row is rewritten, and a table that lost its rows goes away.
pub fn normalize(wb: &mut Workbook, si: usize) -> Res<()> {
    let mut ti = 0;
    while ti < wb.doc.sheets[si].tables.len() {
        let t = wb.doc.sheets[si].tables[ti].clone();
        if t.range.r2 < t.range.r1 + t.header as u32 + t.totals as u32 {
            // No data row left.
            let name = t.name.clone();
            unstructure(wb, &name);
            wb.doc.sheet_mut(si).tables.remove(ti);
            continue;
        }
        let names = header_names(&wb.doc.sheets[si], &t);
        let mut cols: Vec<TableColumn> = Vec::new();
        let width = t.range.cols() as usize;
        let same_width = t.columns.len() == width;
        for (i, n) in names.iter().enumerate() {
            // Keep a column's settings by name, or by place when the width did not change.
            let old = t.columns.iter().find(|x| x.name.eq_ignore_ascii_case(n)).cloned().or_else(|| if same_width { t.columns.get(i).cloned() } else { None });
            let mut col = old.unwrap_or_default();
            if same_width {
                if let Some(prev) = t.columns.get(i) {
                    if !prev.name.eq_ignore_ascii_case(n) && !prev.name.is_empty() {
                        rename_refs(wb, &t.name, None, Some((&prev.name.clone(), n)));
                    }
                }
            }
            col.name = n.clone();
            cols.push(col);
        }
        if t.header {
            for (i, n) in names.iter().enumerate() {
                let c = t.range.c1 + i as u32;
                if cell_text(&wb.doc.sheets[si], t.range.r1, c) != *n {
                    wb.set_input(si, t.range.r1, c, n)?;
                }
            }
        }
        wb.doc.sheet_mut(si).tables[ti].columns = cols;
        ti += 1;
    }
    Ok(())
}

// ───────────────────────── creating

/// Makes a table of `range` (with `headers`: its first row names the columns; without, a header row is
/// inserted above the data).
pub fn create(wb: &mut Workbook, si: usize, range: Rect, headers: bool, style: Option<&str>, name: Option<&str>) -> Res<usize> {
    let mut range = range;
    if range.r2 >= MAX_ROWS || range.c2 >= MAX_COLS {
        return Err("invalid: the range is outside the sheet".into());
    }
    {
        let sheet = &wb.doc.sheets[si];
        if sheet.tables.iter().any(|t| t.range.intersects(&range)) {
            return Err("invalid: tables cannot overlap".into());
        }
        if sheet.pivots.iter().any(|p| p.range.is_some_and(|x| x.intersects(&range))) {
            return Err("invalid: a table cannot overlap a pivot table".into());
        }
        if sheet.merges.iter().any(|m| m.intersects(&range)) {
            return Err("invalid: a table cannot contain merged cells".into());
        }
        if sheet.filter.as_ref().is_some_and(|f| f.range.intersects(&range)) {
            return Err("invalid: remove the filter of this range first".into());
        }
    }
    if !headers {
        crate::ops::shift_cells(wb, si, Rect::new(range.r1, range.c1, range.r1, range.c2), "down")?;
        range.r2 += 1;
    }
    if range.rows() < 2 {
        range.r2 += 1;
    }
    let name = match name {
        Some(n) if !n.is_empty() => {
            if !valid_name(n) || find(&wb.doc, n).is_some() || wb.doc.names.iter().any(|d| d.name.eq_ignore_ascii_case(n)) {
                return Err("invalid: the table name is not valid or is already used".into());
            }
            n.to_string()
        }
        _ => unique_name(&wb.doc, if wb.lang.starts_with("ko") { "표" } else { "Table" }),
    };
    let t = Table { name, range, style: style.unwrap_or("TableStyleMedium2").to_string(), ..Default::default() };
    let sheet = wb.doc.sheet_mut(si);
    sheet.tables.push(t);
    let ti = sheet.tables.len() - 1;
    normalize(wb, si)?;
    Ok(ti)
}

/// Changes options: name, style, banding, emphasis, filter buttons, header row and total row.
pub fn update(wb: &mut Workbook, si: usize, ti: usize, patch: &Json) -> Res<()> {
    let get_b = |k: &str| patch.get(k).and_then(Json::as_bool);
    if let Some(n) = patch.get("name").and_then(Json::as_str) {
        let old = wb.doc.sheets[si].tables[ti].name.clone();
        if !n.eq_ignore_ascii_case(&old) || n != old {
            if !valid_name(n) || find(&wb.doc, n).is_some_and(|x| x != (si, ti)) || wb.doc.names.iter().any(|d| d.name.eq_ignore_ascii_case(n)) {
                return Err("invalid: the table name is not valid or is already used".into());
            }
            wb.doc.sheet_mut(si).tables[ti].name = n.to_string();
            rename_refs(wb, &old, Some(n), None);
            for s in 0..wb.doc.sheets.len() {
                for sl in &mut wb.doc.sheet_mut(s).slicers {
                    if sl.table.as_deref().is_some_and(|x| x.eq_ignore_ascii_case(&old)) {
                        sl.table = Some(n.to_string());
                    }
                }
            }
        }
    }
    {
        let t = &mut wb.doc.sheet_mut(si).tables[ti];
        if let Some(s) = patch.get("style").and_then(Json::as_str) {
            t.style = s.to_string();
        }
        if let Some(v) = get_b("bandedRows") {
            t.banded_rows = v;
        }
        if let Some(v) = get_b("bandedCols") {
            t.banded_cols = v;
        }
        if let Some(v) = get_b("firstCol") {
            t.first_col = v;
        }
        if let Some(v) = get_b("lastCol") {
            t.last_col = v;
        }
        if let Some(v) = get_b("filterButton") {
            t.filter_button = v;
            if !v {
                t.filter.clear();
            }
        }
    }
    if let Some(v) = get_b("totals") {
        set_totals(wb, si, ti, v)?;
    }
    if let Some(v) = get_b("header") {
        set_header(wb, si, ti, v)?;
    }
    Ok(())
}

fn row_free(sheet: &Sheet, r: u32, c1: u32, c2: u32) -> bool {
    (c1..=c2).all(|c| !sheet.get(r, c).is_some_and(|x| x.has_content())) && !sheet.tables.iter().any(|t| t.range.intersects(&Rect::new(r, c1, r, c2)))
}

fn set_totals(wb: &mut Workbook, si: usize, ti: usize, on: bool) -> Res<()> {
    let t = wb.doc.sheets[si].tables[ti].clone();
    if t.totals == on {
        return Ok(());
    }
    if on {
        let r = t.range.r2 + 1;
        if r >= MAX_ROWS || !row_free(&wb.doc.sheets[si], r, t.range.c1, t.range.c2) {
            return Err("invalid: the row below the table is not empty".into());
        }
        let ko = wb.lang.starts_with("ko");
        let tb = &mut wb.doc.sheet_mut(si).tables[ti];
        tb.totals = true;
        tb.range.r2 = r;
        let n = tb.columns.len();
        for (i, col) in tb.columns.iter_mut().enumerate() {
            if col.total.is_none() && col.total_label.is_none() {
                if i == 0 && n > 1 {
                    col.total_label = Some(if ko { "요약".into() } else { "Total".into() });
                } else if i + 1 == n {
                    col.total = Some("sum".into());
                }
            }
        }
        write_totals(wb, si, ti)?;
    } else {
        let r = t.range.r2;
        for c in t.range.c1..=t.range.c2 {
            wb.set_input(si, r, c, "")?;
        }
        let tb = &mut wb.doc.sheet_mut(si).tables[ti];
        tb.totals = false;
        tb.range.r2 -= 1;
    }
    Ok(())
}

fn set_header(wb: &mut Workbook, si: usize, ti: usize, on: bool) -> Res<()> {
    let t = wb.doc.sheets[si].tables[ti].clone();
    if t.header == on {
        return Ok(());
    }
    if on {
        if t.range.r1 == 0 || !row_free(&wb.doc.sheets[si], t.range.r1 - 1, t.range.c1, t.range.c2) {
            return Err("invalid: the row above the table is not empty".into());
        }
        let tb = &mut wb.doc.sheet_mut(si).tables[ti];
        tb.header = true;
        tb.range.r1 -= 1;
        let (r, c1) = (tb.range.r1, tb.range.c1);
        let names: Vec<String> = tb.columns.iter().map(|c| c.name.clone()).collect();
        for (i, n) in names.iter().enumerate() {
            wb.set_input(si, r, c1 + i as u32, n)?;
        }
    } else {
        if t.data().is_none_or(|d| d.rows() < 1) {
            return Err("invalid: the table needs a data row".into());
        }
        for c in t.range.c1..=t.range.c2 {
            wb.set_input(si, t.range.r1, c, "")?;
        }
        let tb = &mut wb.doc.sheet_mut(si).tables[ti];
        tb.header = false;
        tb.range.r1 += 1;
    }
    Ok(())
}

/// A new range for the table: the header row stays where it is, the columns follow the header cells.
pub fn resize(wb: &mut Workbook, si: usize, ti: usize, range: Rect) -> Res<()> {
    let t = wb.doc.sheets[si].tables[ti].clone();
    if range.r1 != t.range.r1 || !range.intersects(&t.range) {
        return Err("invalid: the header row must stay in the same row and the new range must overlap the table".into());
    }
    let sheet = &wb.doc.sheets[si];
    if sheet.tables.iter().enumerate().any(|(i, o)| i != ti && o.range.intersects(&range)) {
        return Err("invalid: tables cannot overlap".into());
    }
    if sheet.merges.iter().any(|m| m.intersects(&range)) {
        return Err("invalid: a table cannot contain merged cells".into());
    }
    let old_rows = t.data().map(|d| d.r2).unwrap_or(t.range.r1);
    if t.totals {
        // The total row moves to the new last row.
        for c in t.range.c1..=t.range.c2 {
            wb.set_input(si, t.range.r2, c, "")?;
        }
    }
    wb.doc.sheet_mut(si).tables[ti].range = range;
    normalize(wb, si)?;
    if let Some(ti2) = wb.doc.sheets[si].tables.iter().position(|x| x.name == t.name) {
        write_totals(wb, si, ti2)?;
        let d = wb.doc.sheets[si].tables[ti2].data();
        if let Some(d) = d {
            let rows: Vec<u32> = (old_rows + 1..=d.r2).collect();
            fill_calculated(wb, si, ti2, &rows)?;
        }
    }
    Ok(())
}

/// Bakes a table's look into the cells' own styles (for "convert to range").
pub fn bake(wb: &mut Workbook, si: usize, t: &Table) {
    let l = look(&t.style);
    for r in t.range.r1..=t.range.r2 {
        for c in t.range.c1..=t.range.c2 {
            let (fill, color, bold) = cell_look(t, &l, r, c);
            if fill.is_none() && color.is_none() && !bold {
                continue;
            }
            let base = wb.doc.sheets[si].get(r, c).map(|x| x.style).unwrap_or(0);
            let mut st: Style = wb.styles.get(base).clone();
            if st.fill.is_none() {
                st.fill = fill;
            }
            if st.color.is_none() {
                st.color = color;
            }
            if bold && st.bold.is_none() {
                st.bold = Some(true);
            }
            let i = wb.styles.add(st);
            wb.doc.sheet_mut(si).cell_mut(r, c).style = i;
        }
    }
}

// ───────────────────────── filtering

/// The rows of tables hidden by their filters.
pub fn filtered_rows(sheet: &Sheet, styles: &crate::model::Styles) -> Vec<u32> {
    let mut out = Vec::new();
    for t in &sheet.tables {
        if t.filter.is_empty() {
            continue;
        }
        let Some(d) = t.data() else { continue };
        let cols: Vec<(u32, &Json)> = t.filter.iter().filter_map(|(k, v)| k.parse::<u32>().ok().map(|c| (c, v))).collect();
        for r in d.r1..=d.r2 {
            for (c, crit) in &cols {
                let v = sheet.value(r, *c);
                let disp = sheet.get(r, *c).map(|cell| numfmt::format(&cell.value, styles.num_fmt(cell.style)).text).unwrap_or_default();
                if !crate::ops::criterion_holds(crit, v, &disp) {
                    out.push(r);
                    break;
                }
            }
        }
    }
    out
}

// ───────────────────────── slicers

/// A slicer's items: (text, selected, has data under the other filters).
pub fn slicer_items(doc: &Doc, styles: &crate::model::Styles, home: usize, s: &Slicer) -> Vec<(String, bool, bool)> {
    let disp = |sheet: &Sheet, r: u32, c: u32| sheet.get(r, c).map(|cell| numfmt::format(&cell.value, styles.num_fmt(cell.style)).text).unwrap_or_default();
    if let Some(tn) = &s.table {
        let Some((si, ti)) = find(doc, tn) else { return Vec::new() };
        let sheet = &doc.sheets[si];
        let t = &sheet.tables[ti];
        let (Some(c), Some(d)) = (t.col_of(&s.field), t.data()) else { return Vec::new() };
        let chosen: Option<Vec<String>> = t.filter.get(&c.to_string()).and_then(|v| v.get("values")).and_then(Json::as_array).map(|a| a.iter().map(|x| x.as_str().map(str::to_string).unwrap_or_else(|| x.to_string())).collect());
        let mut items: Vec<String> = Vec::new();
        for r in d.r1..=d.r2 {
            let v = disp(sheet, r, c);
            if !items.iter().any(|x| x == &v) {
                items.push(v);
            }
        }
        sort_items(&mut items);
        // Items left by the other columns' filters.
        let others: Vec<u32> = (d.r1..=d.r2).filter(|&r| !sheet.filtered_rows.contains(&r) || t.filter.len() == 1 && t.filter.contains_key(&c.to_string())).collect();
        return items
            .into_iter()
            .map(|it| {
                let sel = chosen.as_ref().is_none_or(|ch| ch.iter().any(|x| x.eq_ignore_ascii_case(&it)));
                let has = others.iter().any(|&r| disp(sheet, r, c) == it);
                (it, sel, has || sel)
            })
            .collect();
    }
    if let Some(pid) = &s.pivot {
        let Some((psi, pi)) = crate::pivot::locate(doc, home, pid) else { return Vec::new() };
        if s.timeline.is_some() {
            return Vec::new();
        }
        let p = &doc.sheets[psi].pivots[pi];
        let Ok(d) = crate::pivot::data::Data::new(doc, psi, p) else { return Vec::new() };
        let Ok(col) = d.find(&s.field) else { return Vec::new() };
        let chosen = p.filters.iter().find(|f| f.field.eq_ignore_ascii_case(&s.field)).and_then(|f| f.items.clone());
        return d.items(col).iter().map(crate::pivot::item_text).map(|it| (it.clone(), chosen.as_ref().is_none_or(|ch| ch.iter().any(|x| *x == it)), true)).collect();
    }
    Vec::new()
}

fn sort_items(items: &mut [String]) {
    items.sort_by(|a, b| match (a.parse::<f64>(), b.parse::<f64>()) {
        (Ok(x), Ok(y)) => x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal),
        (Ok(_), Err(_)) => std::cmp::Ordering::Less,
        (Err(_), Ok(_)) => std::cmp::Ordering::Greater,
        _ => {
            if a.is_empty() {
                std::cmp::Ordering::Greater
            } else if b.is_empty() {
                std::cmp::Ordering::Less
            } else {
                a.to_lowercase().cmp(&b.to_lowercase())
            }
        }
    });
}

/// Chooses a slicer's items (`None`: all): filters the table column or the pivot field.
pub fn slicer_select(wb: &mut Workbook, si: usize, id: &str, items: Option<Vec<String>>) -> Res<()> {
    let s = wb.doc.sheets[si].slicers.iter().find(|x| x.id == id).cloned().ok_or("invalid: no such slicer")?;
    if let Some(tn) = &s.table {
        let (tsi, ti) = find(&wb.doc, tn).ok_or("invalid: the slicer's table is gone")?;
        let c = wb.doc.sheets[tsi].tables[ti].col_of(&s.field).ok_or("invalid: the slicer's column is gone")?;
        let t = &mut wb.doc.sheet_mut(tsi).tables[ti];
        match items {
            None => {
                t.filter.remove(&c.to_string());
            }
            Some(list) => {
                t.filter.insert(c.to_string(), json!({ "values": list }));
            }
        }
        return Ok(());
    }
    if s.pivot.is_some() {
        return pivot_select(wb, si, &s, Some(items), None);
    }
    Err("invalid: the slicer has no source".into())
}

/// The pivot tables a slicer filters: (sheet, place).
pub fn slicer_pivots(doc: &Doc, home: usize, s: &Slicer) -> Vec<(usize, usize)> {
    let mut v: Vec<(usize, usize)> = s.pivot.iter().chain(&s.more).filter_map(|id| crate::pivot::locate(doc, home, id)).collect();
    let mut seen = std::collections::HashSet::new();
    v.retain(|x| seen.insert(*x));
    v
}

/// Filters a slicer's pivot tables: the items shown, or the days of a timeline (`Some(None)`: all).
fn pivot_select(wb: &mut Workbook, si: usize, s: &Slicer, items: Option<Option<Vec<String>>>, days: Option<Option<[f64; 2]>>) -> Res<()> {
    let targets = slicer_pivots(&wb.doc, si, s);
    if targets.is_empty() {
        return Err("invalid: the slicer's pivot table is gone".into());
    }
    let many = targets.len() > 1;
    for (psi, pi) in targets {
        let mut p = wb.doc.sheets[psi].pivots[pi].clone();
        let Ok(d) = crate::pivot::data::Data::new(&wb.doc, psi, &p) else { continue };
        // A connected table without the field stays as it is.
        let Ok(col) = d.find(&s.field) else { continue };
        let i = p.filters.iter().position(|f| f.field.eq_ignore_ascii_case(&s.field)).unwrap_or_else(|| {
            // Only the slicer filters this field: the pivot table gets no filter row for it.
            let list = p.extra.entry("slicerFields").or_insert_with(|| json!([]));
            if let Some(a) = list.as_array_mut().filter(|a| !a.iter().any(|x| x.as_str() == Some(&s.field))) {
                a.push(json!(s.field));
            }
            p.filters.push(crate::model::PivotFilter { field: s.field.clone(), ..Default::default() });
            p.filters.len() - 1
        });
        if let Some(list) = &items {
            // Another connected table may have other items: one that shows all it has is not filtered.
            let have: Vec<String> = d.items(col).iter().map(crate::pivot::item_text).collect();
            p.filters[i].items = list.clone().filter(|l| !many || !have.iter().all(|h| l.contains(h)));
        }
        if let Some(d) = days {
            p.filters[i].days = d;
        }
        p.filters.retain(|f| f.items.is_some() || f.days.is_some() || p.rows.contains(&f.field) || p.cols.contains(&f.field));
        if p == wb.doc.sheets[psi].pivots[pi] {
            continue;
        }
        wb.doc.sheet_mut(psi).pivots[pi] = p;
        crate::pivot::draw(wb, psi, pi)?;
    }
    Ok(())
}

/// What the page needs to draw a timeline: the days there are and the days chosen.
fn timeline_json(doc: &Doc, si: usize, s: &Slicer) -> Json {
    let (mut lo, mut hi, mut chosen) = (f64::INFINITY, f64::NEG_INFINITY, None);
    for (psi, pi) in slicer_pivots(doc, si, s) {
        let p = &doc.sheets[psi].pivots[pi];
        if let Some((a, b)) = days_of(doc, psi, p, &s.field) {
            (lo, hi) = (lo.min(a), hi.max(b));
        }
        chosen = chosen.or(p.filters.iter().find(|f| f.field.eq_ignore_ascii_case(&s.field)).and_then(|f| f.days));
    }
    if lo > hi {
        return json!({ "days": null });
    }
    json!({ "min": crate::pivot::data::iso(lo), "max": crate::pivot::data::iso(hi), "days": chosen.map(|d| d.map(crate::pivot::data::iso)) })
}

/// The first and last day in a source field of a pivot table.
pub fn days_of(doc: &Doc, home: usize, p: &crate::model::Pivot, field: &str) -> Option<(f64, f64)> {
    let src = crate::pivot::source(doc, home, &p.source).ok()?;
    let c = src.fields.iter().position(|f| f.eq_ignore_ascii_case(field))?;
    src.records.iter().filter_map(|r| r[c].as_num()).map(f64::floor).fold(None, |m, n| Some(m.map_or((n, n), |(a, b): (f64, f64)| (a.min(n), b.max(n)))))
}

/// A day given as a serial number or as `2025-03-01`.
fn day(v: &Json) -> Option<f64> {
    v.as_f64().or_else(|| {
        let mut p = v.as_str()?.splitn(3, '-').map(|x| x.parse::<i64>().ok());
        crate::dates::serial(p.next()??, p.next()??, p.next()??)
    })
}

/// The JSON the page gets for a sheet's tables (with the looks it paints from).
pub fn tables_json(sheet: &Sheet) -> Json {
    Json::Array(
        sheet
            .tables
            .iter()
            .map(|t| {
                let mut v = serde_json::to_value(t).unwrap_or(Json::Null);
                v["look"] = look_json(&look(&t.style));
                v
            })
            .collect(),
    )
}

/// A sheet's slicers with their items.
pub fn slicers_json(doc: &Doc, styles: &crate::model::Styles, si: usize) -> Json {
    Json::Array(
        doc.sheets[si]
            .slicers
            .iter()
            .map(|s| {
                let mut v = serde_json::to_value(s).unwrap_or(Json::Null);
                if s.timeline.is_some() {
                    v["span"] = timeline_json(doc, si, s);
                }
                let by = s.pivot.as_deref().and_then(|id| crate::pivot::locate(doc, si, id)).and_then(|(psi, pi)| doc.sheets[psi].pivots[pi].groups.iter().find(|g| g.name.eq_ignore_ascii_case(&s.field))).map(|g| g.by.clone());
                if let Some(by) = by {
                    v["by"] = json!(by);
                }
                v["items"] = Json::Array(slicer_items(doc, styles, si, s).into_iter().map(|(t, sel, has)| json!({ "text": t, "selected": sel, "has": has })).collect());
                v
            })
            .collect(),
    )
}

// ───────────────────────── ops

fn sheet_of(wb: &Workbook, op: &Json) -> Res<usize> {
    let s = op.get("sheet").and_then(Json::as_f64).map(|v| v as usize).unwrap_or(wb.doc.active);
    if s < wb.doc.sheets.len() {
        Ok(s)
    } else {
        Err(format!("no sheet {s}"))
    }
}

fn table_of(wb: &Workbook, si: usize, op: &Json) -> Res<usize> {
    let name = op.get("table").and_then(Json::as_str).unwrap_or("");
    wb.doc.sheets[si].tables.iter().position(|t| t.name.eq_ignore_ascii_case(name)).ok_or_else(|| format!("invalid: no table {name}"))
}

fn rect_arg(op: &Json, key: &str) -> Res<Rect> {
    op.get(key).and_then(crate::addr::rect_from_json).ok_or_else(|| format!("missing range {key}"))
}

/// The table and slicer ops (`tableCreate`, `tableUpdate`, `tableResize`, `tableTotal`, `tableConvert`,
/// `tableDelete`, `tableFilter`, `tableRow`, `slicer`, `slicerSelect`).
pub fn apply_op(wb: &mut Workbook, kind: &str, op: &Json, fx: &mut crate::ops::Effects) -> Res<()> {
    let si = sheet_of(wb, op)?;
    fx.full = true;
    match kind {
        "tableCreate" => {
            let range = rect_arg(op, "range")?;
            let headers = op.get("headers").and_then(Json::as_bool).unwrap_or(true);
            let ti = create(wb, si, range, headers, op.get("style").and_then(Json::as_str), op.get("name").and_then(Json::as_str))?;
            fx.count = Some(ti);
        }
        "tableUpdate" => {
            let ti = table_of(wb, si, op)?;
            update(wb, si, ti, op.get("patch").unwrap_or(&Json::Null))?;
        }
        "tableResize" => {
            let ti = table_of(wb, si, op)?;
            resize(wb, si, ti, rect_arg(op, "range")?)?;
        }
        "tableTotal" => {
            let ti = table_of(wb, si, op)?;
            let col = op.get("col").and_then(Json::as_str).unwrap_or("");
            let ci = wb.doc.sheets[si].tables[ti].columns.iter().position(|c| c.name.eq_ignore_ascii_case(col)).ok_or_else(|| format!("invalid: no column {col}"))?;
            let total = op.get("total").and_then(Json::as_str).filter(|x| !x.is_empty() && *x != "none");
            if total.is_some_and(|t| t != "custom" && subtotal_code(t).is_none()) {
                return Err("invalid: unknown total function".into());
            }
            if !wb.doc.sheets[si].tables[ti].totals {
                update(wb, si, ti, &json!({ "totals": true }))?;
            }
            let c = &mut wb.doc.sheet_mut(si).tables[ti].columns[ci];
            c.total = total.map(str::to_string);
            if let Some(l) = op.get("label").and_then(Json::as_str) {
                c.total_label = (!l.is_empty()).then(|| l.to_string());
            }
            if total.is_some() && op.get("label").is_none() {
                c.total_label = None;
            }
            write_totals(wb, si, ti)?;
        }
        "tableConvert" => {
            let ti = table_of(wb, si, op)?;
            let t = wb.doc.sheets[si].tables[ti].clone();
            bake(wb, si, &t);
            unstructure(wb, &t.name);
            let sheet = wb.doc.sheet_mut(si);
            sheet.tables.remove(ti);
            sheet.slicers.retain(|s| !s.table.as_deref().is_some_and(|x| x.eq_ignore_ascii_case(&t.name)));
        }
        "tableDelete" => {
            let ti = table_of(wb, si, op)?;
            let t = wb.doc.sheets[si].tables[ti].clone();
            unstructure(wb, &t.name);
            for r in t.range.r1..=t.range.r2 {
                for c in t.range.c1..=t.range.c2 {
                    if wb.doc.sheets[si].get(r, c).is_some() {
                        wb.set_input(si, r, c, "")?;
                        wb.doc.sheet_mut(si).cells.remove(&(r, c));
                    }
                }
            }
            let sheet = wb.doc.sheet_mut(si);
            sheet.tables.remove(ti);
            sheet.slicers.retain(|s| !s.table.as_deref().is_some_and(|x| x.eq_ignore_ascii_case(&t.name)));
        }
        "tableFilter" => {
            let ti = table_of(wb, si, op)?;
            let col = op.get("col").and_then(Json::as_f64).ok_or("missing col")? as u32;
            let t = &mut wb.doc.sheet_mut(si).tables[ti];
            if col < t.range.c1 || col > t.range.c2 {
                return Err("invalid: the column is outside the table".into());
            }
            match op.get("criteria") {
                None | Some(Json::Null) => {
                    t.filter.remove(&col.to_string());
                }
                Some(v) => {
                    t.filter.insert(col.to_string(), v.clone());
                }
            }
            if op.get("clearAll").and_then(Json::as_bool) == Some(true) {
                t.filter.clear();
            }
        }
        "tableRow" => {
            // Inserts (`n` > 0) or deletes (`n` < 0) table rows at row `at` (the cells right of and left of the
            // table stay where they are).
            let ti = table_of(wb, si, op)?;
            let t = wb.doc.sheets[si].tables[ti].clone();
            let at = op.get("at").and_then(Json::as_f64).ok_or("missing at")? as u32;
            let n = op.get("n").and_then(Json::as_f64).unwrap_or(1.0) as i64;
            let d = t.data().ok_or("invalid: the table has no data rows")?;
            if n > 0 {
                if at < d.r1 || at > d.r2 + 1 {
                    return Err("invalid: the row is outside the table".into());
                }
                crate::ops::shift_cells(wb, si, Rect::new(at, t.range.c1, at + n as u32 - 1, t.range.c2), "down")?;
                // A row added under the last data row belongs to the table too.
                if at == d.r2 + 1 {
                    if let Some(ti2) = find(&wb.doc, &t.name).map(|x| x.1) {
                        let tb = &mut wb.doc.sheet_mut(si).tables[ti2];
                        if tb.range.r2 < t.range.r2 + n as u32 {
                            tb.range.r2 = t.range.r2 + n as u32;
                        }
                    }
                }
                if let Some(ti2) = find(&wb.doc, &t.name).map(|x| x.1) {
                    let rows: Vec<u32> = (at..at + n as u32).collect();
                    fill_calculated(wb, si, ti2, &rows)?;
                }
            } else if n < 0 {
                let k = (-n) as u32;
                if at < d.r1 || at + k - 1 > d.r2 {
                    return Err("invalid: the rows are outside the table's data".into());
                }
                if k >= d.rows() {
                    return Err("invalid: a table keeps at least one data row".into());
                }
                crate::ops::shift_cells(wb, si, Rect::new(at, t.range.c1, at + k - 1, t.range.c2), "up")?;
            }
        }
        "slicer" => {
            let id = op.get("id").and_then(Json::as_str).unwrap_or("").to_string();
            let idx = wb.doc.sheets[si].slicers.iter().position(|s| !id.is_empty() && s.id == id);
            match op.get("slicer") {
                None | Some(Json::Null) => {
                    let i = idx.ok_or_else(|| format!("no slicer {id}"))?;
                    let s = wb.doc.sheets[si].slicers[i].clone();
                    // Taking the last slicer of a field away also takes its filter away.
                    let shared = wb.doc.sheets.iter().flat_map(|sh| sh.slicers.iter()).filter(|o| o.field == s.field && o.table == s.table && o.pivot == s.pivot && o.timeline.is_none()).count() > 1;
                    if s.timeline.is_some() {
                        let _ = pivot_select(wb, si, &s, None, Some(None));
                    } else if !shared {
                        let _ = slicer_select(wb, si, &s.id, None);
                    }
                    wb.doc.sheet_mut(si).slicers.remove(i);
                }
                Some(v) => {
                    let mut s: Slicer = serde_json::from_value(v.clone()).map_err(|e| format!("bad slicer: {e}"))?;
                    for k in ["items", "span", "by"] {
                        s.extra.remove(k);
                    }
                    if s.table.is_none() && s.pivot.is_none() {
                        return Err("invalid: a slicer needs a table or a pivot table".into());
                    }
                    if let Some(tn) = &s.table {
                        let (tsi, ti) = find(&wb.doc, tn).ok_or("invalid: no such table")?;
                        if wb.doc.sheets[tsi].tables[ti].col_of(&s.field).is_none() {
                            return Err("invalid: no such column".into());
                        }
                    }
                    if s.timeline.is_some() {
                        let (psi, pi) = slicer_pivots(&wb.doc, si, &s).first().copied().ok_or("invalid: a timeline needs a pivot table")?;
                        days_of(&wb.doc, psi, &wb.doc.sheets[psi].pivots[pi], &s.field).ok_or("invalid: a timeline needs a field with dates")?;
                    }
                    // Tables that are connected or let go follow the slicer's filter.
                    let old = idx.map(|i| wb.doc.sheets[si].slicers[i].clone()).filter(|o| s.pivot.is_some() && (o.more != s.more || o.pivot != s.pivot));
                    if let Some(o) = old {
                        let (was, now) = (slicer_pivots(&wb.doc, si, &o), slicer_pivots(&wb.doc, si, &s));
                        let chosen = was.first().and_then(|(a, b)| wb.doc.sheets[*a].pivots[*b].filters.iter().find(|f| f.field.eq_ignore_ascii_case(&s.field)).cloned()).unwrap_or_default();
                        let changed: Vec<(usize, usize, bool)> = was.iter().filter(|x| !now.contains(x)).map(|x| (x.0, x.1, false)).chain(now.iter().filter(|x| !was.contains(x)).map(|x| (x.0, x.1, true))).collect();
                        for (psi, pi, on) in changed {
                            let one = Slicer { pivot: Some(wb.doc.sheets[psi].pivots[pi].id.clone()), more: Vec::new(), ..s.clone() };
                            let (items, days) = if on { (chosen.items.clone(), chosen.days) } else { (None, None) };
                            if s.timeline.is_some() {
                                pivot_select(wb, psi, &one, None, Some(days))?;
                            } else {
                                pivot_select(wb, psi, &one, Some(items), None)?;
                            }
                        }
                    }
                    let sheet = wb.doc.sheet_mut(si);
                    if s.id.is_empty() {
                        s.id = if id.is_empty() { (1..).map(|n| format!("slicer{n}")).find(|x| !sheet.slicers.iter().any(|q| &q.id == x)).unwrap_or_default() } else { id.clone() };
                    }
                    if s.name.is_empty() {
                        s.name = s.field.clone();
                    }
                    if s.caption.is_empty() {
                        s.caption = s.field.clone();
                    }
                    match idx {
                        Some(i) => sheet.slicers[i] = s,
                        None => sheet.slicers.push(s),
                    }
                }
            }
        }
        "slicerSelect" => {
            let id = op.get("id").and_then(Json::as_str).unwrap_or("");
            if let Some(s) = wb.doc.sheets[si].slicers.iter().find(|x| x.id == id && x.timeline.is_some()).cloned() {
                let days = match op.get("days") {
                    Some(Json::Array(a)) if a.len() == 2 => {
                        let (a, b) = (day(&a[0]).ok_or("bad days")?, day(&a[1]).ok_or("bad days")?);
                        Some([a.min(b), a.max(b)])
                    }
                    _ => None,
                };
                return pivot_select(wb, si, &s, None, Some(days));
            }
            let items = match op.get("items") {
                None | Some(Json::Null) => None,
                Some(Json::Array(a)) => Some(a.iter().map(|x| x.as_str().map(str::to_string).unwrap_or_else(|| x.to_string())).collect()),
                Some(_) => return Err("bad items".into()),
            };
            slicer_select(wb, si, id, items)?;
        }
        _ => return Err(format!("unknown op {kind}")),
    }
    Ok(())
}

/// Typed input next to or inside a table: the table grows and calculated columns fill. Called by `set`
/// after the cell is written; `grew` comes from [`auto_expand`] called before.
pub fn after_set(wb: &mut Workbook, si: usize, r: u32, c: u32, input: &str, grew: Option<(usize, Vec<u32>)>, fx: &mut crate::ops::Effects) -> Res<()> {
    if let Some((ti, rows)) = grew {
        fill_calculated(wb, si, ti, &rows)?;
        fx.full = true;
    }
    if !calculated_column(wb, si, r, c, input)?.is_empty() {
        fx.full = true;
    }
    if at(&wb.doc.sheets[si], r, c).is_some_and(|ti| wb.doc.sheets[si].tables[ti].header_row() == Some(r)) {
        fx.full = true;
    }
    Ok(())
}

/// After every batch: tables follow their header cells and grown rows get their calculated columns, then
/// structured references are bound again.
pub fn after_batch(wb: &mut Workbook, before: &Doc, fx: &mut crate::ops::Effects) -> Res<()> {
    for si in 0..wb.doc.sheets.len() {
        if wb.doc.sheets[si].tables.is_empty() {
            continue;
        }
        let snapshot = wb.doc.sheets[si].tables.clone();
        normalize(wb, si)?;
        // Rows that are new to a table and blank there get the calculated columns.
        for ti in 0..wb.doc.sheets[si].tables.len() {
            let t = wb.doc.sheets[si].tables[ti].clone();
            let old = before.sheets.get(si).and_then(|s| s.tables.iter().find(|x| x.name == t.name));
            let (Some(old), Some(d)) = (old, t.data()) else { continue };
            let old_rows = old.data().map(|x| x.rows()).unwrap_or(0);
            if d.rows() > old_rows && t.columns.iter().any(|c| c.formula.is_some()) {
                let rows: Vec<u32> = (d.r1..=d.r2).filter(|&r| (t.range.c1..=t.range.c2).all(|c| !wb.doc.sheets[si].get(r, c).is_some_and(|x| x.has_content()))).collect();
                fill_calculated(wb, si, ti, &rows)?;
            }
        }
        if wb.doc.sheets[si].tables != snapshot {
            fx.full = true;
        }
    }
    let any = |d: &Doc| d.sheets.iter().any(|s| !s.tables.is_empty());
    if (any(&wb.doc) || any(before)) && rebind(wb) {
        fx.full = true;
    }
    Ok(())
}

/// For formats without tables (.xls): the tables' looks go into the cells and the first table of a sheet
/// without a filter gets an auto-filter; formulas keep their bound plain references.
pub fn flatten_for_export(wb: &mut Workbook) {
    for si in 0..wb.doc.sheets.len() {
        let tables = std::mem::take(&mut wb.doc.sheet_mut(si).tables);
        for t in &tables {
            bake(wb, si, t);
            if wb.doc.sheets[si].filter.is_none() && t.header && t.filter_button {
                let range = Rect::new(t.range.r1, t.range.c1, t.range.r2 - t.totals as u32, t.range.c2);
                wb.doc.sheet_mut(si).filter = Some(crate::model::Filter { range, columns: t.filter.clone() });
            }
        }
    }
}

/// Every built-in table style with its look (the gallery).
pub fn styles_json() -> Json {
    Json::Array(style_names().into_iter().map(|n| json!({ "name": n, "look": look_json(&look(&n)) })).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::addr::parse_cell;
    use crate::value::Value;

    fn book() -> Workbook {
        let mut wb = Workbook::new("en");
        let cells = [("A1", "Name"), ("B1", "Qty"), ("C1", "Price"), ("A2", "Apple"), ("B2", "3"), ("C2", "1.5"), ("A3", "Banana"), ("B3", "5"), ("C3", "0.5"), ("A4", "Cherry"), ("B4", "2"), ("C4", "4")];
        for (a, v) in cells {
            let (r, c) = parse_cell(a).unwrap();
            wb.set_input(0, r, c, v).unwrap();
        }
        wb.recalc_all();
        wb
    }

    fn run(wb: &mut Workbook, ops: Json) -> Res<crate::ops::Effects> {
        let list = ops.as_array().cloned().unwrap_or_else(|| vec![ops.clone()]);
        crate::ops::apply(wb, &list)
    }

    fn set(wb: &mut Workbook, a: &str, input: &str) {
        let (r, c) = parse_cell(a).unwrap();
        run(wb, json!({ "op": "set", "sheet": 0, "r": r, "c": c, "input": input })).unwrap();
    }

    fn val(wb: &Workbook, a: &str) -> Value {
        let (r, c) = parse_cell(a).unwrap();
        wb.doc.sheets[0].value(r, c).clone()
    }

    fn input(wb: &Workbook, a: &str) -> String {
        let (r, c) = parse_cell(a).unwrap();
        wb.doc.sheets[0].get(r, c).map(|x| x.input.clone()).unwrap_or_default()
    }

    fn table(wb: &mut Workbook) {
        run(wb, json!({ "op": "tableCreate", "sheet": 0, "range": { "r1": 0, "c1": 0, "r2": 3, "c2": 2 }, "headers": true })).unwrap();
    }

    #[test]
    fn structured_refs_parse_and_print() {
        for src in ["SUM(Table1[Qty])", "Table1[[#Headers],[Qty]]", "Table1[#All]", "Table1[[#Totals],[Price]]", "[@Qty]*[@Price]", "Table1[@Qty]", "SUM(Table1[[Qty]:[Price]])", "ROWS(Table1[])", "Table1[[#Data],[#Totals],[Qty]]"] {
            let e = formula::parse(src).unwrap_or_else(|err| panic!("{src}: {err}"));
            assert_eq!(formula::print(&e), src, "print of {src}");
        }
        let e = formula::parse("Table1[[#This Row],[Qty]]").unwrap();
        assert_eq!(formula::print(&e), "Table1[@Qty]");
        let e = formula::parse("[@[Unit Price]]").unwrap();
        assert_eq!(formula::print(&e), "[@[Unit Price]]");
    }

    #[test]
    fn create_names_columns_and_evaluates() {
        let mut wb = book();
        table(&mut wb);
        let t = &wb.doc.sheets[0].tables[0];
        assert_eq!(t.name, "Table1");
        assert_eq!(t.columns.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["Name", "Qty", "Price"]);
        set(&mut wb, "E1", "=SUM(Table1[Qty])");
        assert_eq!(val(&wb, "E1"), Value::Num(10.0));
        set(&mut wb, "E2", "=ROWS(Table1)");
        assert_eq!(val(&wb, "E2"), Value::Num(3.0));
        assert_eq!(input(&wb, "E2"), "=ROWS(Table1[])");
        set(&mut wb, "E3", "=Table1[[#Headers],[Price]]");
        assert_eq!(val(&wb, "E3"), Value::Str("Price".into()));
        set(&mut wb, "E4", "=COUNTA(Table1[#All])");
        assert_eq!(val(&wb, "E4"), Value::Num(12.0));
        set(&mut wb, "E5", "=SUM(Table1[[Qty]:[Price]])");
        assert_eq!(val(&wb, "E5"), Value::Num(16.0));
        // A second table gets the next name; overlapping is refused.
        assert!(run(&mut wb, json!({ "op": "tableCreate", "sheet": 0, "range": { "r1": 1, "c1": 1, "r2": 2, "c2": 2 } })).is_err());
    }

    #[test]
    fn no_headers_inserts_a_header_row() {
        let mut wb = book();
        run(&mut wb, json!({ "op": "tableCreate", "sheet": 0, "range": { "r1": 1, "c1": 0, "r2": 3, "c2": 2 }, "headers": false })).unwrap();
        let t = &wb.doc.sheets[0].tables[0];
        assert_eq!(t.range, Rect::new(1, 0, 4, 2));
        assert_eq!(input(&wb, "A2"), "Column1");
        assert_eq!(input(&wb, "A3"), "Apple");
    }

    #[test]
    fn calculated_column_fills_and_grows() {
        let mut wb = book();
        table(&mut wb);
        set(&mut wb, "D1", "Total");
        assert_eq!(wb.doc.sheets[0].tables[0].range, Rect::new(0, 0, 3, 3), "typing right of the header grows the table");
        set(&mut wb, "D2", "=[@Qty]*[@Price]");
        assert_eq!(val(&wb, "D3"), Value::Num(2.5));
        assert_eq!(val(&wb, "D4"), Value::Num(8.0));
        assert_eq!(input(&wb, "D4"), "=[@Qty]*[@Price]");
        assert_eq!(wb.doc.sheets[0].tables[0].columns[3].formula.as_deref(), Some("=[@Qty]*[@Price]"));
        // Typing under the table adds a row; the calculated column fills it.
        set(&mut wb, "A5", "Date");
        assert_eq!(wb.doc.sheets[0].tables[0].range.r2, 4);
        set(&mut wb, "B5", "10");
        set(&mut wb, "C5", "2");
        assert_eq!(val(&wb, "D5"), Value::Num(20.0));
        // Undo of the typing that grew the table takes the row back out.
        let before = wb.doc.clone();
        set(&mut wb, "A6", "Fig");
        assert_eq!(wb.doc.sheets[0].tables[0].range.r2, 5);
        wb.doc = before;
        assert_eq!(wb.doc.sheets[0].tables[0].range.r2, 4);
    }

    #[test]
    fn totals_row_and_rename() {
        let mut wb = book();
        table(&mut wb);
        run(&mut wb, json!({ "op": "tableUpdate", "sheet": 0, "table": "Table1", "patch": { "totals": true } })).unwrap();
        assert_eq!(input(&wb, "A5"), "Total");
        assert_eq!(input(&wb, "C5"), "=SUBTOTAL(109,[Price])");
        assert_eq!(val(&wb, "C5"), Value::Num(6.0));
        run(&mut wb, json!({ "op": "tableTotal", "sheet": 0, "table": "Table1", "col": "Qty", "total": "average" })).unwrap();
        assert_eq!(input(&wb, "B5"), "=SUBTOTAL(101,[Qty])");
        set(&mut wb, "F1", "=SUM(Table1[Qty])+Table1[[#Totals],[Price]]");
        assert_eq!(val(&wb, "F1"), Value::Num(16.0));
        // Typing under a table with a total row does not grow it.
        set(&mut wb, "A6", "x");
        assert_eq!(wb.doc.sheets[0].tables[0].range.r2, 4);
        // Renaming the table and a column follows into the formulas.
        run(&mut wb, json!({ "op": "tableUpdate", "sheet": 0, "table": "Table1", "patch": { "name": "Fruit" } })).unwrap();
        assert_eq!(input(&wb, "F1"), "=SUM(Fruit[Qty])+Fruit[[#Totals],[Price]]");
        set(&mut wb, "B1", "Count");
        assert_eq!(input(&wb, "F1"), "=SUM(Fruit[Count])+Fruit[[#Totals],[Price]]");
        assert_eq!(input(&wb, "B5"), "=SUBTOTAL(101,[Count])");
        assert_eq!(val(&wb, "F1"), Value::Num(16.0));
        assert!(run(&mut wb, json!({ "op": "tableUpdate", "sheet": 0, "table": "Fruit", "patch": { "name": "A1" } })).is_err());
        // Off again: the total row's cells go.
        run(&mut wb, json!({ "op": "tableUpdate", "sheet": 0, "table": "Fruit", "patch": { "totals": false } })).unwrap();
        assert_eq!(input(&wb, "C5"), "");
        assert_eq!(wb.doc.sheets[0].tables[0].range.r2, 3);
    }

    #[test]
    fn rows_inside_and_resize() {
        let mut wb = book();
        table(&mut wb);
        set(&mut wb, "E1", "=SUM(Table1[Qty])");
        run(&mut wb, json!({ "op": "tableRow", "sheet": 0, "table": "Table1", "at": 2, "n": 1 })).unwrap();
        assert_eq!(wb.doc.sheets[0].tables[0].range.r2, 4);
        assert_eq!(input(&wb, "A4"), "Banana");
        set(&mut wb, "B3", "100");
        assert_eq!(val(&wb, "E1"), Value::Num(110.0));
        run(&mut wb, json!({ "op": "tableRow", "sheet": 0, "table": "Table1", "at": 2, "n": -1 })).unwrap();
        assert_eq!(val(&wb, "E1"), Value::Num(10.0));
        // Whole-row inserts move and grow the table too.
        run(&mut wb, json!({ "op": "insertRows", "sheet": 0, "at": 0, "count": 1 })).unwrap();
        assert_eq!(wb.doc.sheets[0].tables[0].range, Rect::new(1, 0, 4, 2));
        assert_eq!(val(&wb, "E2"), Value::Num(10.0));
        run(&mut wb, json!({ "op": "tableResize", "sheet": 0, "table": "Table1", "range": { "r1": 1, "c1": 0, "r2": 3, "c2": 1 } })).unwrap();
        let t = &wb.doc.sheets[0].tables[0];
        assert_eq!(t.columns.len(), 2);
        assert_eq!(val(&wb, "E2"), Value::Num(8.0));
    }

    #[test]
    fn convert_and_delete() {
        let mut wb = book();
        table(&mut wb);
        set(&mut wb, "E1", "=SUM(Table1[Qty])");
        run(&mut wb, json!({ "op": "tableConvert", "sheet": 0, "table": "Table1" })).unwrap();
        assert!(wb.doc.sheets[0].tables.is_empty());
        assert_eq!(input(&wb, "E1"), "=SUM($B$2:$B$4)");
        assert_eq!(val(&wb, "E1"), Value::Num(10.0));
        let st = wb.styles.get(wb.doc.sheets[0].get(0, 0).unwrap().style);
        assert_eq!(st.fill.as_deref(), Some("#4472c4"), "the header's look is kept");
        table(&mut wb);
        run(&mut wb, json!({ "op": "tableDelete", "sheet": 0, "table": "Table1" })).unwrap();
        assert!(wb.doc.sheets[0].tables.is_empty());
        assert_eq!(input(&wb, "A2"), "");
    }

    #[test]
    fn table_filter_and_slicer() {
        let mut wb = book();
        table(&mut wb);
        run(&mut wb, json!({ "op": "tableFilter", "sheet": 0, "table": "Table1", "col": 1, "criteria": { "op": ">", "value": 2 } })).unwrap();
        assert_eq!(wb.doc.sheets[0].filtered_rows.iter().copied().collect::<Vec<_>>(), [3]);
        run(&mut wb, json!({ "op": "tableFilter", "sheet": 0, "table": "Table1", "col": 1, "criteria": null })).unwrap();
        assert!(wb.doc.sheets[0].filtered_rows.is_empty());
        run(&mut wb, json!({ "op": "slicer", "sheet": 0, "id": "", "slicer": { "id": "", "name": "", "field": "Name", "table": "Table1", "x": 300, "y": 10, "w": 160, "h": 200 } })).unwrap();
        let s = wb.doc.sheets[0].slicers[0].clone();
        assert_eq!(s.id, "slicer1");
        let items = slicer_items(&wb.doc, &wb.styles, 0, &s);
        assert_eq!(items.iter().map(|x| x.0.as_str()).collect::<Vec<_>>(), ["Apple", "Banana", "Cherry"]);
        run(&mut wb, json!({ "op": "slicerSelect", "sheet": 0, "id": "slicer1", "items": ["Banana"] })).unwrap();
        assert_eq!(wb.doc.sheets[0].filtered_rows.iter().copied().collect::<Vec<_>>(), [1, 3]);
        let items = slicer_items(&wb.doc, &wb.styles, 0, &s);
        assert_eq!(items.iter().filter(|x| x.1).count(), 1);
        set(&mut wb, "E1", "=SUBTOTAL(109,Table1[Qty])");
        assert_eq!(val(&wb, "E1"), Value::Num(5.0));
        // Deleting the slicer takes its filter away.
        run(&mut wb, json!({ "op": "slicer", "sheet": 0, "id": "slicer1", "slicer": null })).unwrap();
        assert!(wb.doc.sheets[0].filtered_rows.is_empty());
    }

    #[test]
    fn pivot_slicer_filters_the_pivot() {
        let mut wb = book();
        run(&mut wb, json!({ "op": "pivot", "sheet": 0, "id": "", "pivot": { "source": "A1:C4", "r": 0, "c": 6, "rows": ["Name"], "values": [{ "field": "Qty", "func": "sum" }] } })).unwrap();
        run(&mut wb, json!({ "op": "slicer", "sheet": 0, "id": "", "slicer": { "id": "", "name": "", "field": "Name", "pivot": "pivot1", "x": 0, "y": 0, "w": 100, "h": 100 } })).unwrap();
        run(&mut wb, json!({ "op": "slicerSelect", "sheet": 0, "id": "slicer1", "items": ["Apple", "Cherry"] })).unwrap();
        let p = &wb.doc.sheets[0].pivots[0];
        assert_eq!(p.filters[0].items.as_deref(), Some(&["Apple".to_string(), "Cherry".to_string()][..]));
        let total: Vec<String> = (0..8).map(|r| wb.display(0, r, 7)).collect();
        assert!(total.contains(&"5".to_string()), "{total:?}");
        assert!(!total.contains(&"10".to_string()), "{total:?}");
    }

    #[test]
    fn looks_cover_every_style() {
        let names = style_names();
        assert_eq!(names.len(), 60);
        for n in &names {
            let l = look(n);
            assert!(l.band.is_some() || l.header_fill.is_some() || l.border.is_some(), "{n}");
        }
        assert_eq!(look("None"), Look::default());
    }

    #[test]
    fn xlsx_round_trip() {
        let mut wb = book();
        table(&mut wb);
        set(&mut wb, "D1", "Total");
        set(&mut wb, "D2", "=[@Qty]*[@Price]");
        run(&mut wb, json!({ "op": "tableUpdate", "sheet": 0, "table": "Table1", "patch": { "totals": true, "style": "TableStyleLight9", "bandedCols": true } })).unwrap();
        run(&mut wb, json!({ "op": "tableFilter", "sheet": 0, "table": "Table1", "col": 0, "criteria": { "values": ["Apple", "Cherry"] } })).unwrap();
        set(&mut wb, "F1", "=SUM(Table1[Total])");
        let bytes = crate::io::xlsx::write(&wb).unwrap();
        let mut zip = crate::util::ZipIn::open(&bytes).unwrap();
        let part = zip.text("xl/tables/table1.xml").expect("table part");
        assert!(part.contains("calculatedColumnFormula>Table1[[#This Row],[Qty]]*Table1[[#This Row],[Price]]<"), "{part}");
        assert!(part.contains("totalsRowFunction=\"sum\""), "{part}");
        assert!(part.contains("tableStyleInfo name=\"TableStyleLight9\""), "{part}");
        assert!(part.contains("<filter val=\"Cherry\"/>"), "{part}");
        let sheet = zip.text("xl/worksheets/sheet1.xml").unwrap();
        assert!(sheet.contains("<f>Table1[[#This Row],[Qty]]*Table1[[#This Row],[Price]]</f>"), "cells store the file form");
        assert!(sheet.contains("<tableParts count=\"1\">"));
        let loaded = crate::io::xlsx::read(&bytes).unwrap();
        let mut back = Workbook::from_doc(loaded.doc, loaded.styles, "en");
        back.recalc_all();
        let t = &back.doc.sheets[0].tables[0];
        assert_eq!(t.name, "Table1");
        assert_eq!(t.range, Rect::new(0, 0, 4, 3));
        assert!(t.totals && t.banded_cols && t.style == "TableStyleLight9");
        assert_eq!(t.columns[3].formula.as_deref(), Some("=Table1[[#This Row],[Qty]]*Table1[[#This Row],[Price]]"));
        assert_eq!(t.columns[3].total.as_deref(), Some("sum"));
        assert_eq!(t.filter.get("0"), Some(&json!({ "values": ["Apple", "Cherry"] })));
        assert_eq!(input(&back, "D3"), "=[@Qty]*[@Price]");
        assert_eq!(val(&back, "F1"), Value::Num(15.0));
        assert_eq!(back.doc.sheets[0].filtered_rows.iter().copied().collect::<Vec<_>>(), [2]);
    }

    #[test]
    fn json_ods_and_xls() {
        let mut wb = book();
        table(&mut wb);
        set(&mut wb, "E1", "=SUM(Table1[Qty])");
        run(&mut wb, json!({ "op": "slicer", "sheet": 0, "id": "", "slicer": { "id": "", "name": "", "field": "Name", "table": "Table1", "x": 300, "y": 10, "w": 160, "h": 200 } })).unwrap();
        // json keeps everything.
        let back = crate::json::load(&crate::json::save(&wb), "en").unwrap();
        assert_eq!(back.doc.sheets[0].tables, wb.doc.sheets[0].tables);
        assert_eq!(back.doc.sheets[0].slicers, wb.doc.sheets[0].slicers);
        assert_eq!(back.doc.sheets[0].get(0, 4).unwrap().input, "=SUM(Table1[Qty])");
        // ods: a database range (with our settings alongside).
        let bytes = crate::io::ods::write(&wb).unwrap();
        let mut zip = crate::util::ZipIn::open(&bytes).unwrap();
        let content = zip.text("content.xml").unwrap();
        assert!(content.contains("<table:database-range table:name=\"Table1\""), "{content}");
        let loaded = crate::io::ods::read(&bytes).unwrap();
        let mut ob = Workbook::from_doc(loaded.doc, loaded.styles, "en");
        ob.recalc_all();
        assert_eq!(ob.doc.sheets[0].tables[0].name, "Table1");
        assert_eq!(ob.doc.sheets[0].tables[0].range, Rect::new(0, 0, 3, 2));
        assert_eq!(val(&ob, "E1"), Value::Num(10.0));
        // xls: a plain range with an auto-filter for other programs; our own part of the file has the table.
        let bytes = crate::io::xls_write::write(&wb).unwrap();
        let loaded = crate::io::xls_read::read_plain(&bytes).unwrap();
        let s = &loaded.doc.sheets[0];
        assert!(s.tables.is_empty());
        assert_eq!(s.filter.as_ref().map(|f| f.range), Some(Rect::new(0, 0, 3, 2)));
        let s = crate::io::xls_read::read(&bytes).unwrap().doc.sheets[0].clone();
        assert_eq!((&s.tables, &s.filter), (&wb.doc.sheets[0].tables, &None));
    }
}
