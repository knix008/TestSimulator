//! Copying and pasting cells, with every way of "paste special", and text justified over the cells below.
//!
//! `{ op: "copy", sheet, from: range | [ranges], toSheet, to: { r, c, r2?, c2? }, what, transpose, cut, skipBlanks,
//!    visible, math: "add"|"subtract"|"multiply"|"divide", link }`
//!
//! `what`: all, formulas, values, formats, noBorders, widths, formulasFormats, valuesFormats (with number formats),
//! valuesStyles (with every format), comments, validation, allWidths.

use crate::addr::{rect_from_json, Rect, MAX_COLS, MAX_ROWS};
use crate::formula::adjust::{offset_relative, Shift};
use crate::formula::{self, Expr};
use crate::model::{Cell, Sheet};
use crate::numfmt;
use crate::ops::{clip_to_used, shift_all};
use crate::value::Value;
use crate::workbook::Workbook;
use serde_json::Value as Json;
use std::collections::HashMap;

type Res<T> = Result<T, String>;
type Key = (usize, u32, u32);

/// Puts input without implied formats taking over an explicit style (used by fill / copy).
pub(crate) fn write_input(wb: &mut Workbook, si: usize, r: u32, c: u32, input: &str) -> Res<()> {
    let keep = wb.doc.sheets[si].get(r, c).map(|x| x.style);
    wb.set_input(si, r, c, input)?;
    if let Some(s) = keep {
        if let Some(cell) = wb.doc.sheet_mut(si).cells.get_mut(&(r, c)) {
            if cell.style != s && wb.styles.num_fmt(s) != "General" {
                cell.style = s;
            }
        }
    }
    Ok(())
}

/// The formula as it reads when rows become columns: what is relative turns around the cell.
fn turned(e: &mut Expr, from: (u32, u32), to: (u32, u32)) {
    e.refs_mut(&mut |x| {
        if x.invalid {
            return;
        }
        let mut ok = true;
        let mut turn = |c: &mut crate::formula::CRef| {
            if c.row_abs && c.col_abs {
                return;
            }
            let row = c.col.map(|v| if c.col_abs { v as i64 } else { v as i64 - from.1 as i64 + to.0 as i64 });
            let col = c.row.map(|v| if c.row_abs { v as i64 } else { v as i64 - from.0 as i64 + to.1 as i64 });
            if row.is_some_and(|v| !(0..MAX_ROWS as i64).contains(&v)) || col.is_some_and(|v| !(0..MAX_COLS as i64).contains(&v)) {
                ok = false;
                return;
            }
            (c.row, c.col) = (row.map(|v| v as u32), col.map(|v| v as u32));
            std::mem::swap(&mut c.row_abs, &mut c.col_abs);
        };
        turn(&mut x.a);
        if let Some(b) = &mut x.b {
            turn(b);
        }
        x.invalid |= !ok;
    });
}

/// The source as rows and columns, which need not lie side by side.
struct Source {
    rows: Vec<u32>,
    cols: Vec<u32>,
    rect: Rect,
}

fn source(sheet: &Sheet, op: &Json) -> Res<Source> {
    let from = op.get("from").ok_or("missing from")?;
    let list: Vec<Rect> = match from {
        Json::Array(a) => a.iter().map(|v| rect_from_json(v).ok_or("bad range")).collect::<Result<_, _>>()?,
        one => vec![rect_from_json(one).ok_or("bad range")?],
    };
    let first = *list.first().ok_or("missing from")?;
    let (mut rows, mut cols): (Vec<u32>, Vec<u32>);
    let rect;
    if list.len() == 1 {
        rect = clip_to_used(sheet, first);
        rows = (rect.r1..=rect.r2).collect();
        cols = (rect.c1..=rect.c2).collect();
    } else {
        let all = list.iter().fold(first, |a, b| Rect::new(a.r1.min(b.r1), a.c1.min(b.c1), a.r2.max(b.r2), a.c2.max(b.c2)));
        rect = clip_to_used(sheet, all);
        let has = |inside: &dyn Fn(&Rect) -> bool| list.iter().any(inside);
        if list.iter().all(|r| (r.c1, r.c2) == (first.c1, first.c2)) {
            cols = (rect.c1..=rect.c2).collect();
            rows = (rect.r1..=rect.r2).filter(|v| has(&|r| (r.r1..=r.r2).contains(v))).collect();
        } else if list.iter().all(|r| (r.r1, r.r2) == (first.r1, first.r2)) {
            rows = (rect.r1..=rect.r2).collect();
            cols = (rect.c1..=rect.c2).filter(|v| has(&|r| (r.c1..=r.c2).contains(v))).collect();
        } else {
            return Err("invalid: areas can be copied together when they have the same rows or the same columns".into());
        }
    }
    if op.get("visible").and_then(Json::as_bool) == Some(true) {
        rows.retain(|r| !sheet.hidden_rows.contains(r) && !sheet.filtered_rows.contains(r));
        cols.retain(|c| !sheet.hidden_cols.contains(c));
    }
    if rows.is_empty() || cols.is_empty() {
        return Err("invalid: there is nothing visible to copy".into());
    }
    Ok(Source { rows, cols, rect })
}

/// Runs of neighbouring numbers as (first, last, place in the list).
fn runs(list: &[u32]) -> Vec<(u32, u32, u32)> {
    let mut out: Vec<(u32, u32, u32)> = Vec::new();
    for (i, &v) in list.iter().enumerate() {
        match out.last_mut() {
            Some(l) if l.1 + 1 == v => l.1 = v,
            _ => out.push((v, v, i as u32)),
        }
    }
    out
}

/// Conditional formats, validation and merged cells of the source, for the target.
#[allow(clippy::too_many_arguments)]
fn carry(wb: &mut Workbook, si: usize, to: usize, src: &Source, transpose: bool, at: (u32, u32), looks: bool, rules: bool, merges: bool) {
    let (rows, cols) = (runs(&src.rows), runs(&src.cols));
    // Where a part of the source lands.
    let lands = |r: Rect| -> Vec<(Rect, Rect)> {
        let mut out = Vec::new();
        for &(r1, r2, ri) in &rows {
            for &(c1, c2, ci) in &cols {
                let part = Rect { r1: r.r1.max(r1), r2: r.r2.min(r2), c1: r.c1.max(c1), c2: r.c2.min(c2) };
                if part.r1 > part.r2 || part.c1 > part.c2 {
                    continue;
                }
                let (dr, dc) = (ri + part.r1 - r1, ci + part.c1 - c1);
                let (h, w) = (part.r2 - part.r1, part.c2 - part.c1);
                let t = if transpose { Rect::new(at.0 + dc, at.1 + dr, at.0 + dc + w, at.1 + dr + h) } else { Rect::new(at.0 + dr, at.1 + dc, at.0 + dr + h, at.1 + dc + w) };
                out.push((part, t));
            }
        }
        out
    };
    let moved = |text: &str, home: (u32, u32), to: (u32, u32)| -> String {
        match text.strip_prefix('=').map(formula::parse) {
            Some(Ok(mut e)) => {
                offset_relative(&mut e, to.0 as i64 - home.0 as i64, to.1 as i64 - home.1 as i64);
                format!("={}", formula::print(&e))
            }
            _ => text.to_string(),
        }
    };
    let source = wb.doc.sheets[si].clone();
    let (h, w) = (src.rows.len() as u32, src.cols.len() as u32);
    let area = if transpose { Rect::new(at.0, at.1, at.0 + w - 1, at.1 + h - 1) } else { Rect::new(at.0, at.1, at.0 + h - 1, at.1 + w - 1) };
    let sheet = wb.doc.sheet_mut(to);
    if looks {
        sheet.conditional = std::mem::take(&mut sheet.conditional).into_iter().filter_map(|r| cut_out(r, area)).collect();
        for rule in &source.conditional {
            let mut parts: Vec<(Rect, Rect)> = rule.areas().flat_map(&lands).collect();
            if parts.is_empty() {
                continue;
            }
            let (part, first) = parts.remove(0);
            let mut new = rule.clone();
            let home = (rule.range.r1, rule.range.c1);
            // The formulas are written for the first cell: as seen from where it comes from, then moved.
            for t in new.texts_mut() {
                let seen = moved(t, home, (part.r1, part.c1));
                *t = moved(&seen, (part.r1, part.c1), (first.r1, first.c1));
            }
            new.range = first;
            new.also = parts.into_iter().map(|p| p.1).collect();
            // The same rule beside it only grows.
            let same = sheet.conditional.iter_mut().find(|x| {
                let mut y = (*x).clone();
                y.range = new.range;
                y.also = new.also.clone();
                let shift = ((new.range.r1 as i64 - x.range.r1 as i64), (new.range.c1 as i64 - x.range.c1 as i64));
                for t in y.texts_mut() {
                    *t = moved(t, (0, 0), (shift.0.max(0) as u32, shift.1.max(0) as u32));
                }
                y == new && shift.0 >= 0 && shift.1 >= 0
            });
            match same {
                Some(x) => {
                    for r in std::iter::once(new.range).chain(new.also) {
                        grow(&mut x.range, &mut x.also, r);
                    }
                }
                None => sheet.conditional.push(new),
            }
        }
    }
    if rules {
        let mut left = Vec::new();
        for v in std::mem::take(&mut sheet.validation) {
            for p in minus(v.range, area) {
                let mut x = v.clone();
                for t in &mut x.values {
                    *t = moved(t, (v.range.r1, v.range.c1), (p.r1, p.c1));
                }
                x.range = p;
                left.push(x);
            }
        }
        for v in &source.validation {
            for (part, t) in lands(v.range) {
                let mut x = v.clone();
                for s in &mut x.values {
                    *s = moved(&moved(s, (v.range.r1, v.range.c1), (part.r1, part.c1)), (part.r1, part.c1), (t.r1, t.c1));
                }
                x.range = t;
                left.push(x);
            }
        }
        sheet.validation = left;
    }
    if merges {
        sheet.merges.retain(|m| !m.intersects(&area));
        for m in &source.merges {
            for (part, t) in lands(*m) {
                if part == *m && t.area() > 1 {
                    sheet.merges.push(t);
                }
            }
        }
    }
}

/// What is left of `a` without `b`.
fn minus(a: Rect, b: Rect) -> Vec<Rect> {
    if !a.intersects(&b) {
        return vec![a];
    }
    let mut out = Vec::new();
    if a.r1 < b.r1 {
        out.push(Rect { r2: b.r1 - 1, ..a });
    }
    if a.r2 > b.r2 {
        out.push(Rect { r1: b.r2 + 1, ..a });
    }
    let (r1, r2) = (a.r1.max(b.r1), a.r2.min(b.r2));
    if a.c1 < b.c1 {
        out.push(Rect { r1, r2, c1: a.c1, c2: b.c1 - 1 });
    }
    if a.c2 > b.c2 {
        out.push(Rect { r1, r2, c1: b.c2 + 1, c2: a.c2 });
    }
    out
}

fn cut_out(mut rule: crate::model::Rule, area: Rect) -> Option<crate::model::Rule> {
    if !rule.areas().any(|a| a.intersects(&area)) {
        return Some(rule);
    }
    let home = (rule.range.r1, rule.range.c1);
    let mut parts: Vec<Rect> = rule.areas().flat_map(|a| minus(a, area)).collect();
    if parts.is_empty() {
        return None;
    }
    let first = parts.remove(0);
    for t in rule.texts_mut() {
        if let Some(Ok(mut e)) = t.strip_prefix('=').map(formula::parse) {
            offset_relative(&mut e, first.r1 as i64 - home.0 as i64, first.c1 as i64 - home.1 as i64);
            *t = format!("={}", formula::print(&e));
        }
    }
    rule.range = first;
    rule.also = parts;
    Some(rule)
}

/// Adds an area to a rule, as one area with a neighbour when they make a rectangle.
fn grow(range: &mut Rect, also: &mut Vec<Rect>, r: Rect) {
    for x in std::iter::once(range).chain(also.iter_mut()) {
        if (x.c1, x.c2) == (r.c1, r.c2) && r.r1 == x.r2 + 1 {
            x.r2 = r.r2;
            return;
        }
        if (x.r1, x.r2) == (r.r1, r.r2) && r.c1 == x.c2 + 1 {
            x.c2 = r.c2;
            return;
        }
    }
    also.push(r);
}

pub(crate) fn copy(wb: &mut Workbook, si: usize, op: &Json) -> Res<(Vec<Key>, bool)> {
    let on = |k: &str| op.get(k).and_then(Json::as_bool) == Some(true);
    let to_sheet = op.get("toSheet").and_then(Json::as_u64).map_or(si, |v| v as usize);
    if to_sheet >= wb.doc.sheets.len() {
        return Err("no target sheet".into());
    }
    let to = op.get("to").ok_or("missing to")?;
    let at = |k: &str| to.get(k).and_then(Json::as_f64).map(|v| v as u32);
    let (tr, tc) = (at("r").ok_or("missing r")?, at("c").ok_or("missing c")?);
    let src = source(&wb.doc.sheets[si], op)?;
    let transpose = on("transpose");
    // A larger target that the source fits into several times is filled with it.
    let (h, w) = if transpose { (src.cols.len() as u32, src.rows.len() as u32) } else { (src.rows.len() as u32, src.cols.len() as u32) };
    let times = |size: Option<u32>, start: u32, step: u32, max: u32| match size {
        Some(end) if end >= start && (end + 1 - start) % step == 0 && end < max => (end + 1 - start) / step,
        _ => 1,
    };
    let (down, across) = if on("cut") { (1, 1) } else { (times(at("r2"), tr, h, MAX_ROWS), times(at("c2"), tc, w, MAX_COLS)) };
    if down as u64 * across as u64 * h as u64 * w as u64 > 5_000_000 {
        return Err("invalid: the area to paste into is too large".into());
    }
    let mut changed = Vec::new();
    let mut structural = false;
    // The source as it is now, before a copy lands on it.
    let cells = snapshot(wb, si, &src);
    for i in 0..down {
        for j in 0..across {
            let (more, s) = copy_one(wb, si, to_sheet, &src, &cells, (tr + i * h, tc + j * w), op)?;
            changed.extend(more);
            structural |= s;
        }
    }
    Ok((changed, structural))
}

type Cells = Vec<(u32, u32, Option<Cell>)>;

fn snapshot(wb: &Workbook, si: usize, src: &Source) -> Cells {
    let sheet = &wb.doc.sheets[si];
    src.rows.iter().flat_map(|&r| src.cols.iter().map(move |&c| (r, c))).map(|(r, c)| (r, c, sheet.get(r, c).cloned())).collect()
}

fn copy_one(wb: &mut Workbook, si: usize, to_sheet: usize, src: &Source, cells: &Cells, (tr, tc): (u32, u32), op: &Json) -> Res<(Vec<Key>, bool)> {
    let on = |k: &str| op.get(k).and_then(Json::as_bool) == Some(true);
    let (transpose, cut, skip_blanks, link) = (on("transpose"), on("cut"), on("skipBlanks"), on("link"));
    let math = op.get("math").and_then(Json::as_str).filter(|m| *m != "none");
    let asked = op.get("what").and_then(Json::as_str).unwrap_or("all");
    if cut && (src.rows.len() as u32 != src.rect.rows() || src.cols.len() as u32 != src.rect.cols()) {
        return Err("invalid: only one area can be cut".into());
    }
    if matches!(asked, "widths" | "allWidths") {
        let widths: Vec<Option<f64>> = src.cols.iter().map(|c| wb.doc.sheets[si].col_widths.get(c).copied()).collect();
        let sheet = wb.doc.sheet_mut(to_sheet);
        for (i, w) in widths.into_iter().enumerate().filter(|(i, _)| tc + (*i as u32) < MAX_COLS) {
            match w {
                Some(w) => sheet.col_widths.insert(tc + i as u32, w),
                None => sheet.col_widths.remove(&(tc + i as u32)),
            };
        }
        if asked == "widths" {
            return Ok((Vec::new(), true));
        }
    }
    let what = if asked == "allWidths" { "all" } else { asked };
    let row_at: HashMap<u32, u32> = src.rows.iter().enumerate().map(|(i, r)| (*r, i as u32)).collect();
    let col_at: HashMap<u32, u32> = src.cols.iter().enumerate().map(|(i, c)| (*c, i as u32)).collect();
    let dest = |r: u32, c: u32| if transpose { (tr + col_at[&c], tc + row_at[&r]) } else { (tr + row_at[&r], tc + col_at[&c]) };
    let (lr, lc) = dest(*src.rows.last().unwrap_or(&0), *src.cols.last().unwrap_or(&0));
    if lr >= MAX_ROWS || lc >= MAX_COLS {
        return Err("the paste area runs off the sheet".into());
    }
    // A cut moves cells: clear the source first, then adjust references into it.
    if cut {
        let sheet = wb.doc.sheet_mut(si);
        for (r, c, cell) in cells {
            if cell.is_some() {
                sheet.cells.remove(&(*r, *c));
            }
        }
    }
    let contents = matches!(what, "all" | "noBorders" | "formulas" | "values" | "formulasFormats" | "valuesFormats" | "valuesStyles");
    let mut changed = Vec::new();
    for (r, c, cell) in cells {
        let (dr, dc) = dest(*r, *c);
        let Some(cell) = cell else {
            if !skip_blanks && contents && math.is_none() && wb.doc.sheets[to_sheet].get(dr, dc).is_some() {
                if matches!(what, "all" | "noBorders") {
                    wb.doc.sheet_mut(to_sheet).cells.remove(&(dr, dc));
                } else {
                    wb.set_input(to_sheet, dr, dc, "")?;
                }
                changed.push((to_sheet, dr, dc));
            }
            continue;
        };
        if skip_blanks && !cell.has_content() {
            continue;
        }
        if link {
            let one = cells.len() == 1;
            let name = if one { format!("${}${}", crate::addr::col_name(*c), r + 1) } else { crate::addr::cell_name(*r, *c) };
            let sheet = if si == to_sheet { String::new() } else { formula::print_sheet_prefix(&wb.doc.sheets[si].name) };
            write_input(wb, to_sheet, dr, dc, &format!("={sheet}{name}"))?;
            changed.push((to_sheet, dr, dc));
            continue;
        }
        let values = matches!(what, "values" | "valuesFormats" | "valuesStyles");
        let input = if cell.spill_from.is_some() || values {
            crate::io::input_for_value(&cell.value, wb.styles.num_fmt(cell.style))
        } else if let Some(f) = &cell.formula {
            let mut e = (**f).clone();
            if transpose && !cut {
                turned(&mut e, (*r, *c), (dr, dc));
            } else if !cut {
                offset_relative(&mut e, dr as i64 - *r as i64, dc as i64 - *c as i64);
            }
            format!("={}", formula::print(&e))
        } else {
            cell.input.clone()
        };
        let input = match math.filter(|_| contents) {
            Some(m) => match calculated(&wb.doc.sheets[to_sheet], dr, dc, m, cell, &input) {
                Some(t) => t,
                None => continue,
            },
            None => input,
        };
        if contents {
            write_input(wb, to_sheet, dr, dc, &input)?;
        }
        let now = wb.doc.sheets[to_sheet].get(dr, dc).map_or(0, |x| x.style);
        let style = match what {
            "all" | "formats" | "valuesStyles" if math.is_none() || what != "all" => cell.style,
            "noBorders" => {
                let mut st = wb.styles.get(cell.style).clone();
                st.border = None;
                wb.styles.add(st)
            }
            "formulasFormats" | "valuesFormats" => with_format(wb, now, cell.style),
            // Values keep their number format so dates stay dates.
            "values" if numfmt::is_date_format(wb.styles.num_fmt(cell.style)) => with_format(wb, now, cell.style),
            _ => now,
        };
        let sheet = wb.doc.sheet_mut(to_sheet);
        let d = sheet.cell_mut(dr, dc);
        d.style = style;
        if matches!(what, "all" | "noBorders" | "valuesStyles") && cell.formula.is_none() && math.is_none() {
            d.rich = cell.rich.clone();
        }
        if matches!(what, "all" | "noBorders") && math.is_none() {
            d.note = cell.note.clone();
            d.link = cell.link.clone();
        } else if what == "comments" {
            d.note = cell.note.clone();
        }
        sheet.tidy(dr, dc);
        changed.push((to_sheet, dr, dc));
    }
    let whole = matches!(what, "all" | "noBorders");
    if !link && math.is_none() {
        carry(wb, si, to_sheet, src, transpose, (tr, tc), whole || what == "formats" || what == "valuesStyles", whole || what == "validation", whole || what == "formats");
    }
    let mut structural = !link;
    if cut {
        let from = src.rect;
        // What was carried along leaves its old place.
        if si != to_sheet || (tr, tc) != (from.r1, from.c1) {
            let landed = Rect::new(tr, tc, lr, lc);
            let s = wb.doc.sheet_mut(si);
            let stays = |r: &Rect| si == to_sheet && landed.r1 <= r.r1 && landed.r2 >= r.r2 && landed.c1 <= r.c1 && landed.c2 >= r.c2;
            s.merges.retain(|m| stays(m) || !m.intersects(&from));
            let (keep, rest): (Vec<_>, Vec<_>) = std::mem::take(&mut s.conditional).into_iter().partition(|r| r.areas().all(|a| stays(&a)));
            s.conditional = rest.into_iter().filter_map(|r| cut_out(r, from)).chain(keep).collect();
            s.validation.retain(|v| stays(&v.range) || !(from.r1 <= v.range.r1 && from.r2 >= v.range.r2 && from.c1 <= v.range.c1 && from.c2 >= v.range.c2));
        }
        let shift = Shift::Move {
            sheet: wb.doc.sheets[si].name.clone(),
            rect: from,
            to_sheet: wb.doc.sheets[to_sheet].name.clone(),
            dr: tr as i64 - from.r1 as i64,
            dc: tc as i64 - from.c1 as i64,
        };
        shift_all(wb, &shift);
        changed.extend(cells.iter().map(|(r, c, _)| (si, *r, *c)));
        structural = true;
    }
    Ok((changed, structural))
}

/// The style of a target cell with the number format of the source's.
fn with_format(wb: &mut Workbook, now: u32, from: u32) -> u32 {
    let mut st = wb.styles.get(now).clone();
    st.num_fmt = wb.styles.get(from).num_fmt.clone();
    wb.styles.add(st)
}

/// The target calculated with the source: what to type, or None when nothing changes.
fn calculated(sheet: &Sheet, r: u32, c: u32, math: &str, src: &Cell, input: &str) -> Option<String> {
    let sign = match math {
        "add" => '+',
        "subtract" => '-',
        "multiply" => '*',
        _ => '/',
    };
    let old = sheet.get(r, c);
    if matches!(src.value, Value::Str(_)) || old.is_some_and(|o| matches!(o.value, Value::Str(_))) {
        return None;
    }
    let part = |i: &str, v: &Value| match i.strip_prefix('=') {
        Some(f) => format!("({f})"),
        None => format!("{}", v.as_num().unwrap_or(0.0)),
    };
    let had = old.map_or(Value::Empty, |o| o.value.clone());
    let left = part(old.map_or("", |o| &o.input), &had);
    let right = part(input, &src.value);
    if left.starts_with('(') || right.starts_with('(') {
        return Some(format!("={left}{sign}{right}"));
    }
    let (a, b) = (had.as_num().unwrap_or(0.0), src.value.as_num().unwrap_or(0.0));
    Some(match sign {
        '+' => crate::value::num_text(crate::value::round15(a + b)),
        '-' => crate::value::num_text(crate::value::round15(a - b)),
        '*' => crate::value::num_text(crate::value::round15(a * b)),
        _ if b == 0.0 => "#DIV/0!".into(),
        _ => crate::value::num_text(crate::value::round15(a / b)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn book(rows: &[&[&str]]) -> Workbook {
        let mut wb = Workbook::new("en");
        run(&mut wb, json!({"op":"setMany","sheet":0,"r":0,"c":0,"rows":rows}));
        wb
    }

    fn run(wb: &mut Workbook, op: Json) {
        crate::ops::apply(wb, &[op]).unwrap();
    }

    fn at<'a>(wb: &'a Workbook, a: &str) -> &'a str {
        let r = Rect::parse(a).unwrap();
        wb.doc.sheets[0].get(r.r1, r.c1).map_or("", |c| &c.input)
    }

    fn paste(wb: &mut Workbook, from: Json, to: Json, more: Json) {
        let mut op = json!({"op":"copy","sheet":0,"from":from,"toSheet":0,"to":to});
        for (k, v) in more.as_object().unwrap() {
            op[k] = v.clone();
        }
        run(wb, op);
    }

    #[test]
    fn calculates_with_what_is_there() {
        let mut wb = book(&[&["2", "10", "=B1*2", "text"]]);
        paste(&mut wb, json!("A1"), json!({"r":0,"c":1,"r2":0,"c2":3}), json!({"math":"multiply"}));
        assert_eq!((at(&wb, "B1"), at(&wb, "C1"), at(&wb, "D1")), ("20", "=(B1*2)*2", "text"));
        paste(&mut wb, json!("C1"), json!({"r":0,"c":1}), json!({"math":"add","what":"formulas"}));
        assert_eq!(at(&wb, "B1"), "=20+((A1*2)*2)");
    }

    #[test]
    fn links_values_and_comments() {
        let mut wb = book(&[&["1", "=A1+1"], &["2024-03-01", "x"]]);
        paste(&mut wb, json!("A1:B2"), json!({"r":4,"c":0}), json!({"link":true}));
        assert_eq!((at(&wb, "A5"), at(&wb, "B6")), ("=A1", "=B2"));
        paste(&mut wb, json!("A1"), json!({"r":9,"c":0}), json!({"link":true}));
        assert_eq!(at(&wb, "A10"), "=$A$1");
        run(&mut wb, json!({"op":"comment","sheet":0,"r":0,"c":0,"note":{"author":"a","text":"n"}}));
        paste(&mut wb, json!("A1:B2"), json!({"r":0,"c":4}), json!({"what":"comments"}));
        assert_eq!((at(&wb, "E1"), wb.doc.sheets[0].get(0, 4).unwrap().note.is_some()), ("", true));
        paste(&mut wb, json!("A1:B2"), json!({"r":0,"c":7}), json!({"what":"valuesFormats"}));
        assert_eq!((at(&wb, "I1"), wb.styles.num_fmt(wb.doc.sheets[0].get(1, 7).unwrap().style)), ("2", "yyyy-mm-dd"));
    }

    #[test]
    fn turns_rows_into_columns_with_their_references() {
        let mut wb = book(&[&["1", "2", "=SUM(A1:B1)"], &["3", "4", "=A2*$B$1+A$1+$A2"]]);
        paste(&mut wb, json!("A1:C2"), json!({"r":4,"c":0}), json!({"transpose":true}));
        assert_eq!((at(&wb, "A7"), at(&wb, "B7")), ("=SUM(A5:A6)", "=B5*$B$1+$A5+B$1"));
        assert_eq!(wb.doc.sheets[0].value(6, 0).as_num(), Some(3.0));
    }

    #[test]
    fn fills_a_larger_target_and_joins_areas() {
        let mut wb = book(&[&["1", "2", "3"], &["4", "5", "6"], &["7", "8", "9"]]);
        paste(&mut wb, json!("A1:B1"), json!({"r":4,"c":0,"r2":6,"c2":3}), json!({}));
        assert_eq!((at(&wb, "A5"), at(&wb, "D7"), at(&wb, "C6")), ("1", "2", "1"));
        paste(&mut wb, json!(["A1:C1", "A3:C3"]), json!({"r":9,"c":0}), json!({}));
        assert_eq!((at(&wb, "A10"), at(&wb, "A11"), at(&wb, "C11")), ("1", "7", "9"));
        run(&mut wb, json!({"op":"hide","sheet":0,"rows":[1],"hidden":true}));
        paste(&mut wb, json!("A1:A3"), json!({"r":9,"c":5}), json!({"visible":true}));
        assert_eq!((at(&wb, "F10"), at(&wb, "F11"), at(&wb, "F12")), ("1", "7", ""));
    }

    #[test]
    fn rules_and_merges_come_along() {
        let mut wb = book(&[&["1", "2"], &["3", "4"]]);
        let rect = |r1: u32, c1: u32, r2: u32, c2: u32| json!({"r1":r1,"c1":c1,"r2":r2,"c2":c2});
        run(&mut wb, json!({"op":"conditional","sheet":0,"index":null,"rule":{"range":rect(0,0,9,0),"type":"expression","values":["=A1>$B1"],"style":{"bold":true}}}));
        run(&mut wb, json!({"op":"validation","sheet":0,"index":null,"rule":{"range":rect(0,1,9,1),"type":"custom","values":["=A1>0"]}}));
        run(&mut wb, json!({"op":"merge","sheet":0,"range":rect(0,0,1,0),"mode":"merge"}));
        paste(&mut wb, json!("A1:B2"), json!({"r":4,"c":3}), json!({}));
        let s = &wb.doc.sheets[0];
        // The same rule holds in both places.
        let places = |s: &crate::model::Sheet| s.conditional.iter().flat_map(|r| r.areas().map(|a| a.a1()).collect::<Vec<_>>()).collect::<Vec<_>>();
        assert_eq!((s.conditional.len(), places(s)), (1, vec!["A1:A10".to_string(), "D5:D6".into()]));
        assert_eq!(s.validation.iter().find(|v| v.range.c1 == 4).map(|v| (v.range.a1(), v.values[0].clone())), Some(("E5:E6".into(), "=D5>0".into())));
        assert!(s.merges.contains(&Rect::parse("D5:D6").unwrap()));
        // A cut takes them away.
        run(&mut wb, json!({"op":"copy","sheet":0,"from":"D5:E6","toSheet":0,"to":{"r":19,"c":3},"cut":true}));
        let s = &wb.doc.sheets[0];
        assert!(s.merges.contains(&Rect::parse("D20:D21").unwrap()) && !s.merges.contains(&Rect::parse("D5:D6").unwrap()));
        assert_eq!(places(s), ["A1:A10", "D20:D21"]);
    }
}
