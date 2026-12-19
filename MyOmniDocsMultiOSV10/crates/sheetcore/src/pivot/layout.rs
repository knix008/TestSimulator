//! Where everything of a pivot table stands: the lines of the row and column axes, and the cells.
//!
//! From the top-left cell: one row per report filter and a blank row, the header rows, the row lines. Tabular and
//! outline tables have a label column per row field; compact ones put all labels into one column, indented.

use super::data::shown;
use super::engine::{with, Engine, ANY};
use super::{item_text, page_filters};
use crate::model::{Doc, Pivot, Styles};
use crate::numfmt;
use crate::value::Value;

/// How a laid-out cell is styled.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Header,
    Label,
    Data,
    Total,
    TotalLabel,
}

#[derive(Clone, Debug)]
pub struct LCell {
    pub r: u32,
    pub c: u32,
    pub v: Value,
    pub kind: Kind,
    /// The value field of a data cell, or the column (see data.rs) whose number format a label has.
    pub value: Option<usize>,
    pub col: Option<usize>,
    /// The label's depth on its axis, and how far it is indented.
    pub level: usize,
    pub indent: u32,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum LineKind {
    /// One innermost item (or a folded outer one).
    Item,
    /// The row an outer item has of its own in compact and outline tables.
    Header,
    Sub,
    Grand,
    Blank,
}

/// A line of an axis: a row or a column of the table's body.
#[derive(Clone, Debug)]
pub struct Line {
    /// The chosen item of every axis field (`ANY` for the others).
    pub a: Vec<u32>,
    /// The value field, when the line has one of its own.
    pub value: Option<usize>,
    pub kind: LineKind,
    /// The depth of the innermost label.
    pub level: usize,
    pub func: Option<String>,
    /// The line has numbers (outline rows do when the totals stand on them).
    pub data: bool,
}

/// What stands at one depth of an axis: a field (its place in `Engine::axis`) or the values.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Level {
    Field(usize),
    Values,
}

pub struct Layout {
    pub cells: Vec<LCell>,
    pub rows: u32,
    pub cols: u32,
    /// The first row and column of the body, from the table's corner.
    pub first_row: u32,
    pub first_col: u32,
    /// The first row of the headers (below the report filters).
    pub head: u32,
    pub row_levels: Vec<Level>,
    pub col_levels: Vec<Level>,
    pub row_lines: Vec<Line>,
    pub col_lines: Vec<Line>,
    /// Items that can be folded: (row, column, axis field, item, folded now).
    pub folds: Vec<(u32, u32, usize, u32, bool)>,
}

pub struct Words {
    pub grand: &'static str,
    pub total: &'static str,
    pub blank: &'static str,
    pub all: &'static str,
    pub many: &'static str,
    pub rows: &'static str,
    pub cols: &'static str,
    pub values: &'static str,
}

pub fn words(ko: bool) -> Words {
    if ko {
        Words { grand: "총합계", total: "요약", blank: "(비어 있음)", all: "(모두)", many: "(다중 항목)", rows: "행 레이블", cols: "열 레이블", values: "값" }
    } else {
        Words { grand: "Grand Total", total: "Total", blank: "(blank)", all: "(All)", many: "(Multiple Items)", rows: "Row Labels", cols: "Column Labels", values: "Values" }
    }
}

fn func_word(func: &str, ko: bool) -> String {
    let t = super::func_caption(func, "", ko);
    if ko {
        t.trim_end_matches(" : ").into()
    } else {
        t.trim_end_matches(" of ").into()
    }
}

/// The fields of an axis with the values among them.
pub fn levels(p: &Pivot, rows: bool) -> Vec<Level> {
    let mut v: Vec<Level> = if rows { (0..p.rows.len()).map(Level::Field).collect() } else { (p.rows.len()..p.rows.len() + p.cols.len()).map(Level::Field).collect() };
    if p.values.len() > 1 && p.values_on_rows == rows {
        v.insert(p.values_at.unwrap_or(v.len()).min(v.len()), Level::Values);
    }
    v
}

struct Lines<'a, 'b> {
    e: &'a Engine<'b>,
    levels: Vec<Level>,
    rows: bool,
    out: Vec<Line>,
}

impl Lines<'_, '_> {
    /// The values still to come below depth `d`.
    fn pending(&self, d: usize) -> Vec<Option<usize>> {
        if self.levels[d.min(self.levels.len())..].contains(&Level::Values) {
            (0..self.e.vals.len()).map(Some).collect()
        } else {
            Vec::new()
        }
    }

    fn visit(&mut self, a: &[u32], value: Option<usize>, d: usize) {
        if d == self.levels.len() {
            self.out.push(Line { a: a.to_vec(), value, kind: LineKind::Item, level: d.saturating_sub(1), func: None, data: true });
            return;
        }
        let e = self.e;
        let p = e.p;
        let Level::Field(f) = self.levels[d] else {
            for j in 0..e.vals.len() {
                if self.rows && !p.form.is_empty() && d + 1 < self.levels.len() {
                    self.out.push(Line { a: a.to_vec(), value: Some(j), kind: LineKind::Header, level: d, func: None, data: false });
                }
                self.visit(a, Some(j), d + 1);
            }
            return;
        };
        let deeper = self.levels[d + 1..].iter().any(|l| matches!(l, Level::Field(_)));
        let set = &e.axis[f].set;
        let funcs: Vec<Option<String>> = match (&set.subtotals, deeper) {
            (_, false) => Vec::new(),
            (Some(l), _) => l.iter().map(|x| Some(x.clone()).filter(|x| x != "auto")).collect(),
            (None, _) if p.subtotals => vec![None],
            _ => Vec::new(),
        };
        for &i in e.ordered(a, f).iter() {
            let b = with(a, f, i);
            let pending = self.pending(d + 1);
            if deeper && set.collapsed.contains(&e.axis[f].items[i as usize].text) {
                if pending.is_empty() {
                    self.out.push(Line { a: b, value, kind: LineKind::Item, level: d, func: None, data: true });
                } else {
                    if self.rows && !p.form.is_empty() {
                        self.out.push(Line { a: b.clone(), value, kind: LineKind::Header, level: d, func: None, data: false });
                    }
                    let at = self.levels.iter().position(|l| *l == Level::Values).unwrap_or(d);
                    for v in pending {
                        self.out.push(Line { a: b.clone(), value: v, kind: LineKind::Item, level: at, func: None, data: true });
                    }
                }
                continue;
            }
            let own_row = self.rows && !p.form.is_empty() && d + 1 < self.levels.len();
            let on_top = own_row && p.subtotals_top && funcs.len() == 1 && funcs[0].is_none() && pending.is_empty();
            if own_row {
                self.out.push(Line { a: b.clone(), value, kind: LineKind::Header, level: d, func: None, data: on_top });
            }
            self.visit(&b, value, d + 1);
            if !on_top {
                for func in &funcs {
                    for v in if pending.is_empty() { vec![value] } else { pending.clone() } {
                        self.out.push(Line { a: b.clone(), value: v, kind: LineKind::Sub, level: d, func: func.clone(), data: true });
                    }
                }
            }
            if self.rows && deeper && p.blank_rows {
                self.out.push(Line { a: vec![ANY; a.len()], value: None, kind: LineKind::Blank, level: d, func: None, data: false });
            }
        }
    }

    fn run(mut self) -> Vec<Line> {
        let none = vec![ANY; self.e.axis.len()];
        let fields = self.levels.iter().any(|l| matches!(l, Level::Field(_)));
        if !self.levels.is_empty() {
            self.visit(&none, None, 0);
        }
        let grand = if self.rows { self.e.p.col_totals } else { self.e.p.row_totals };
        if self.levels.is_empty() || (fields && grand) {
            let pending = self.pending(0);
            for v in if pending.is_empty() { vec![None] } else { pending } {
                self.out.push(Line { a: none.clone(), value: v, kind: LineKind::Grand, level: 0, func: None, data: true });
            }
        }
        self.out
    }
}

/// Lays the pivot table out (positions relative to its top-left cell). With `styles`, dates and other
/// numbers in total labels read as they do in the source.
pub fn layout(doc: &Doc, styles: Option<&Styles>, home: usize, p: &Pivot, ko: bool) -> Result<Layout, String> {
    let e = Engine::new(doc, home, p, ko)?;
    Ok(place(&e, styles, ko))
}

/// The number format of a source column: that of its first number.
pub fn source_format(doc: &Doc, styles: &Styles, e: &Engine, col: usize) -> Option<String> {
    let s = &e.data.src;
    if let Some(g) = e.data.group(col) {
        // Items that are in no chosen group look as they do in the source.
        return if g.by == "items" { source_format(doc, styles, e, g.base) } else { None };
    }
    let sheet = &doc.sheets[s.sheet];
    (s.rect.r1 + 1..=s.rect.r2).find_map(|r| sheet.get(r, s.rect.c1 + col as u32).filter(|x| matches!(x.value, Value::Num(_))).map(|x| styles.num_fmt(x.style).to_string())).filter(|f| f != "General")
}

pub fn place(e: &Engine, styles: Option<&Styles>, ko: bool) -> Layout {
    let p = e.p;
    let w = words(ko);
    let row_levels = levels(p, true);
    let col_levels = levels(p, false);
    let row_lines = Lines { e, levels: row_levels.clone(), rows: true, out: Vec::new() }.run();
    let col_lines = Lines { e, levels: col_levels.clone(), rows: false, out: Vec::new() }.run();
    let compact = p.form == "compact";
    let str_of = |t: &str| Value::Str(t.to_string());
    let caption = |f: usize| -> Value {
        let c = &e.axis[f].set.caption;
        Value::Str(if c.is_empty() { e.axis[f].name.clone() } else { c.clone() })
    };
    let label = |f: usize, i: u32| -> Value {
        let it = &e.axis[f].items[i as usize];
        match e.data.group(e.axis[f].col) {
            _ if it.value.is_empty() => str_of(w.blank),
            Some(g) if it.calc.is_none() && matches!(it.value, Value::Str(_)) => Value::Str(shown(&g.by, &it.text, ko)),
            _ => it.value.clone(),
        }
    };
    let label_text = |f: usize, i: u32| -> String {
        let v = label(f, i);
        if let (Value::Num(_), Some(s)) = (&v, styles) {
            if let Some(fmt) = source_format(e.doc(), s, e, e.axis[f].col) {
                return numfmt::format(&v, &fmt).text;
            }
        }
        item_text(&v)
    };
    let text_at = |levels: &[Level], line: &Line, d: usize| -> Option<(Value, Option<usize>)> {
        match levels.get(d)? {
            Level::Field(f) if line.a[*f] != ANY => Some((label(*f, line.a[*f]), Some(e.axis[*f].col))),
            Level::Values => line.value.map(|j| (Value::Str(e.vals[j].caption.clone()), None)),
            _ => None,
        }
    };
    // The label of a total line: "East Total", "East Max", "East Sum of Sales", "Grand Total", "Total Sum of Sales".
    let total_text = |levels: &[Level], line: &Line, with_value: bool| -> String {
        let value = line.value.filter(|_| with_value).map(|j| e.vals[j].caption.clone());
        match (line.kind, &levels.get(line.level)) {
            (LineKind::Sub, Some(Level::Field(f))) => {
                let what = match (&line.func, value) {
                    (Some(fun), Some(v)) => format!("{} {v}", func_word(fun, ko)),
                    (Some(fun), None) => func_word(fun, ko),
                    (None, Some(v)) => v,
                    (None, None) => w.total.to_string(),
                };
                format!("{} {what}", label_text(*f, line.a[*f]))
            }
            _ => value.map_or_else(|| w.grand.to_string(), |v| format!("{} {v}", w.total)),
        }
    };

    let mut out: Vec<LCell> = Vec::new();
    let cell = |r: u32, c: u32, v: Value, kind: Kind| LCell { r, c, v, kind, value: None, col: None, level: 0, indent: 0 };
    let mut r = 0u32;
    let pages = page_filters(p);
    for &fi in &pages {
        let Ok(i) = e.data.find(&p.filters[fi].field) else { continue };
        let by = e.data.group(i).map_or("", |g| g.by.as_str());
        let shown_items = match &p.filters[fi].items {
            _ if p.filters[fi].days.is_some() || p.filters[fi].period.is_some() => str_of(w.many),
            None => str_of(w.all),
            Some(l) if l.len() == 1 => {
                let v = e.data.items(i).into_iter().find(|v| item_text(v) == l[0]).filter(|v| matches!(v, Value::Num(_)));
                v.unwrap_or_else(|| Value::Str(if l[0].is_empty() { w.blank.into() } else { shown(by, &l[0], ko) }))
            }
            Some(_) => str_of(w.many),
        };
        let own = p.fields.iter().find(|x| x.field.eq_ignore_ascii_case(&p.filters[fi].field)).map(|x| x.caption.clone()).filter(|c| !c.is_empty());
        out.push(cell(r, 0, Value::Str(own.unwrap_or_else(|| e.data.name(i).to_string())), Kind::Header));
        out.push(LCell { col: Some(i), ..cell(r, 1, shown_items, Kind::Label) });
        r += 1;
    }
    if !pages.is_empty() {
        r += 1;
    }
    let head = r;
    let first_col = if compact { 1 } else { row_levels.len().max(1) as u32 };
    let has_cols = !p.cols.is_empty();
    let multi = p.values.len() > 1;
    // Header rows of the column axis.
    let depth = if has_cols { col_levels.len() as u32 } else { 0 };
    let mut folds = Vec::new();
    if has_cols {
        for (d, level) in col_levels.iter().enumerate() {
            let hr = r + d as u32;
            match level {
                Level::Field(_) if compact => {
                    if d == 0 {
                        out.push(cell(hr, 0, str_of(w.cols), Kind::Header));
                    }
                }
                Level::Field(f) => {
                    out.push(cell(hr, first_col - 1, caption(*f), Kind::Header));
                    if d == 0 && first_col > 1 && !multi && !e.vals.is_empty() {
                        out.push(cell(hr, 0, Value::Str(e.vals[0].caption.clone()), Kind::Header));
                    }
                }
                Level::Values => {}
            }
            let deeper = col_levels[d + 1..].iter().any(|l| matches!(l, Level::Field(_)));
            let mut prev: Option<(Vec<u32>, Option<usize>, LineKind, Option<String>)> = None;
            for (k, line) in col_lines.iter().enumerate() {
                let c = first_col + k as u32;
                // What the line has down to this depth; a label stands where that changes.
                let mut key = line.a.clone();
                let mut value = line.value;
                for l in &col_levels[d + 1..] {
                    match l {
                        Level::Field(f) => key[*f] = ANY,
                        Level::Values => value = None,
                    }
                }
                let total = matches!(line.kind, LineKind::Sub | LineKind::Grand);
                let own = (key, value, if total && line.level <= d { line.kind } else { LineKind::Item }, line.func.clone().filter(|_| total && line.level <= d));
                let new = prev.as_ref() != Some(&own);
                prev = Some(own);
                if !new {
                    continue;
                }
                if total && d == line.level {
                    out.push(LCell { level: d, ..cell(hr, c, Value::Str(total_text(&col_levels, line, line.kind == LineKind::Grand && col_levels.first() == Some(&Level::Values))), Kind::Header) });
                    continue;
                }
                let Some((v, col)) = text_at(&col_levels, line, d) else { continue };
                if let (Level::Field(f), true, false) = (level, deeper, total && d > line.level) {
                    let i = line.a[*f];
                    folds.push((hr, c, *f, i, e.axis[*f].set.collapsed.contains(&e.axis[*f].items[i as usize].text)));
                }
                out.push(LCell { col, level: d, ..cell(hr, c, v, Kind::Header) });
            }
        }
        r += depth;
    }
    // The row of row-field names (with the value captions when there are no column fields).
    if row_levels.is_empty() {
        out.push(cell(r, 0, str_of(""), Kind::Header));
    } else if compact {
        out.push(cell(r, 0, str_of(w.rows), Kind::Header));
    } else {
        for (d, l) in row_levels.iter().enumerate() {
            let v = match l {
                Level::Field(f) => caption(*f),
                Level::Values => str_of(w.values),
            };
            out.push(cell(r, d as u32, v, Kind::Header));
        }
    }
    for (k, line) in col_lines.iter().enumerate() {
        let v = match line.value.or((p.values.len() == 1).then_some(0)) {
            Some(j) if !has_cols => Value::Str(e.vals[j].caption.clone()),
            None if !has_cols && multi => str_of(w.total),
            None if !has_cols => continue,
            _ => str_of(""),
        };
        out.push(cell(r, first_col + k as u32, v, Kind::Header));
    }
    r += 1;
    let first_row = r;
    // Body.
    let mut prev: Option<(Vec<u32>, Option<usize>)> = None;
    for (n, line) in row_lines.iter().enumerate() {
        let rr = first_row + n as u32;
        if line.kind == LineKind::Blank {
            continue;
        }
        let total = matches!(line.kind, LineKind::Sub | LineKind::Grand);
        if total {
            let d = if compact { 0 } else { line.level as u32 };
            let text = total_text(&row_levels, line, line.kind == LineKind::Grand || row_levels.iter().position(|l| *l == Level::Values).is_some_and(|i| i > line.level));
            out.push(LCell { level: line.level, indent: if compact { line.level as u32 } else { 0 }, ..cell(rr, d, Value::Str(text), Kind::TotalLabel) });
            if p.repeat_labels && !compact {
                for d in 0..line.level {
                    if let Some((v, col)) = text_at(&row_levels, line, d) {
                        out.push(LCell { col, level: d, ..cell(rr, d as u32, v, Kind::Label) });
                    }
                }
            }
        } else {
            // The first depth that differs from the line before.
            let depth = row_levels.len();
            let differs = |d: usize| match (&prev, &row_levels[d]) {
                (None, _) => true,
                (Some((a, _)), Level::Field(f)) => a[*f] != line.a[*f],
                (Some((_, v)), Level::Values) => *v != line.value,
            };
            let from = (0..depth).find(|d| differs(*d)).unwrap_or(line.level);
            for d in 0..=line.level.min(depth.saturating_sub(1)) {
                if compact && d != line.level || (!compact && d < from && !(p.repeat_labels && line.kind == LineKind::Item)) {
                    continue;
                }
                let Some((v, col)) = text_at(&row_levels, line, d) else { continue };
                let c = if compact { 0 } else { d as u32 };
                let deeper = row_levels[d + 1..].iter().any(|l| matches!(l, Level::Field(_)));
                if let (Level::Field(f), true, true) = (&row_levels[d], deeper, d >= from) {
                    let i = line.a[*f];
                    folds.push((rr, c, *f, i, e.axis[*f].set.collapsed.contains(&e.axis[*f].items[i as usize].text)));
                }
                out.push(LCell { col, level: d, indent: if compact { d as u32 } else { 0 }, ..cell(rr, c, v, Kind::Label) });
            }
            prev = Some((line.a.clone(), line.value));
        }
        if !line.data {
            continue;
        }
        for (k, cl) in col_lines.iter().enumerate() {
            let Some(j) = line.value.or(cl.value).or((p.values.len() == 1).then_some(0)) else { continue };
            let a: Vec<u32> = (0..line.a.len()).map(|f| if f < e.nrow { line.a[f] } else { cl.a[f] }).collect();
            let func = line.func.as_deref().or(cl.func.as_deref());
            let mut v = e.shown(&a, j, func);
            if v.is_empty() && !p.empty_text.is_empty() {
                v = str_of(&p.empty_text);
            } else if matches!(v, Value::Err(_)) && !p.error_text.is_empty() {
                v = str_of(&p.error_text);
            }
            let kind = if total { Kind::Total } else { Kind::Data };
            out.push(LCell { value: Some(j), col: e.vals[j].col, level: line.level, ..cell(rr, first_col + k as u32, v, kind) });
        }
    }
    let rows = first_row + row_lines.len() as u32;
    let cols = first_col + col_lines.len().max(1) as u32;
    Layout { cells: out, rows, cols, first_row, first_col, head, row_levels, col_levels, row_lines, col_lines, folds }
}
