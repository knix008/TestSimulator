//! A workbook: the document, its styles, undo history and recalculation.

use crate::calc::{DepIndex, Key, Recalc};
use crate::dates;
use crate::eval::{eval_formula, Ctx};
use crate::formula;
use crate::model::{Doc, Props, Sheet, Styles};
use crate::numfmt::{self, Parsed};
use crate::value::Value;
use std::collections::HashSet;
use std::sync::Arc;

pub const UNDO_LIMIT: usize = 200;

pub struct Workbook {
    pub id: u32,
    pub doc: Doc,
    pub styles: Styles,
    pub lang: String,
    /// Unix ms and local offset (minutes) given by the page.
    pub now_ms: Option<f64>,
    pub tz_minutes: f64,
    pub undo: Vec<(String, Doc)>,
    pub redo: Vec<(String, Doc)>,
    pub seed: u64,
    deps: Option<DepIndex>,
    /// Cells changed as a side effect (freed spill areas), for the next recalculation.
    pub pending: Vec<Key>,
    /// A scratch copy for what-if analysis: data tables are not recomputed in it.
    pub tables_off: bool,
    /// Calculation is manual and something changed since the last one.
    pub stale: bool,
    /// The file it came from or was saved to last: folder (with its separator) and name.
    pub file: Option<(String, String)>,
}

/// Fixed "now" where no clock is available (2026-01-01 00:00).
const FALLBACK_NOW: f64 = 46023.0;

fn native_now_ms() -> Option<f64> {
    #[cfg(not(target_arch = "wasm32"))]
    {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_millis() as f64)
    }
    #[cfg(target_arch = "wasm32")]
    {
        None
    }
}

pub fn default_sheet_name(lang: &str, n: usize) -> String {
    if lang.starts_with("ko") {
        format!("시트{n}")
    } else {
        format!("Sheet{n}")
    }
}

impl Workbook {
    pub fn new(lang: &str) -> Workbook {
        let doc = Doc { sheets: vec![Arc::new(Sheet::new(&default_sheet_name(lang, 1)))], names: vec![], props: Props::default(), active: 0, protection: None };
        Workbook::from_doc(doc, Styles::default(), lang)
    }

    pub fn from_doc(doc: Doc, styles: Styles, lang: &str) -> Workbook {
        Workbook {
            id: 0,
            doc,
            styles,
            lang: lang.to_string(),
            now_ms: None,
            tz_minutes: 0.0,
            undo: Vec::new(),
            redo: Vec::new(),
            seed: 0x5DEECE66D,
            deps: None,
            pending: Vec::new(),
            tables_off: false,
            stale: false,
            file: None,
        }
    }

    /// "Now" as a serial number.
    pub fn now(&self) -> f64 {
        match self.now_ms.or_else(native_now_ms) {
            Some(ms) => dates::from_unix_ms(ms, self.tz_minutes),
            None => FALLBACK_NOW,
        }
    }

    pub fn this_year(&self) -> i64 {
        dates::ymd(self.now()).0
    }

    pub fn invalidate(&mut self) {
        self.deps = None;
    }

    /// Puts typed input in a cell (no recalculation). Err for a formula that does not parse.
    pub fn set_input(&mut self, sheet: usize, r: u32, c: u32, input: &str) -> Result<(), String> {
        let year = self.this_year();
        let mut implied_fmt: Option<String> = None;
        let (input_text, formula, value) = if input.is_empty() {
            (String::new(), None, Value::Empty)
        } else if let Some(body) = input.strip_prefix('=').filter(|b| !b.trim().is_empty()) {
            let mut e = formula::parse(body).map_err(|e| format!("formula: {e}"))?;
            crate::tables::bind_expr(&self.doc, sheet, r, c, &mut e);
            let text = format!("={}", formula::print(&e));
            (text, Some(Arc::new(e)), Value::Empty)
        } else if let Some(rest) = input.strip_prefix('\'') {
            (input.to_string(), None, Value::Str(rest.to_string()))
        } else {
            let style_fmt = self.doc.sheets[sheet].get(r, c).map(|x| self.styles.num_fmt(x.style).to_string());
            let is_text_fmt = style_fmt.as_deref() == Some("@");
            if is_text_fmt {
                (input.to_string(), None, Value::Str(input.to_string()))
            } else {
                match numfmt::parse_input(input, year) {
                    Parsed::Num(n, fmt) => {
                        let general = style_fmt.as_deref().is_none_or(|f| f == "General");
                        // A typed date keeps a date format already there; plain numbers keep theirs.
                        if general {
                            implied_fmt = fmt;
                        } else if let (Some(f), Some(existing)) = (&fmt, &style_fmt) {
                            if numfmt::is_date_format(f) != numfmt::is_date_format(existing) && numfmt::is_date_format(f) {
                                implied_fmt = Some(f.clone());
                            }
                        }
                        (input.to_string(), None, Value::Num(n))
                    }
                    Parsed::Bool(b) => (input.to_string(), None, Value::Bool(b)),
                    Parsed::Err(e) => (input.to_string(), None, Value::Err(e)),
                    Parsed::Text(t) => (input.to_string(), None, Value::Str(t)),
                }
            }
        };
        // An anchor being replaced lets go of its spilled cells.
        if self.doc.sheets[sheet].get(r, c).is_some_and(|x| x.spill_size.is_some()) {
            let (freed, _) = crate::calc::write_result(&mut self.doc, (sheet, r, c), crate::eval::V::Empty);
            self.pending.extend(freed);
            self.invalidate();
        }
        let had_formula;
        {
            let s = self.doc.sheet_mut(sheet);
            let cell = s.cell_mut(r, c);
            had_formula = cell.formula.is_some();
            cell.input = input_text;
            cell.value = value;
            cell.spill_from = None;
            cell.spill_size = None;
            cell.rich = None;
            cell.formula = formula.clone();
        }
        if let Some(fmt) = implied_fmt {
            let base = self.doc.sheets[sheet].style_of(r, c);
            let mut st = self.styles.get(base).clone();
            st.num_fmt = Some(fmt);
            let i = self.styles.add(st);
            self.doc.sheet_mut(sheet).cell_mut(r, c).style = i;
        }
        if had_formula || formula.is_some() {
            self.invalidate();
        }
        self.doc.sheet_mut(sheet).tidy(r, c);
        Ok(())
    }

    /// Puts a stored input back (files, json): no implied formats, bad formulas stay text.
    pub fn load_input(&mut self, sheet: usize, r: u32, c: u32, input: &str) {
        let year = self.this_year();
        let (formula, value) = if let Some(body) = input.strip_prefix('=').filter(|b| !b.trim().is_empty()) {
            match formula::parse(body) {
                Ok(e) => (Some(Arc::new(e)), Value::Empty),
                Err(_) => (None, Value::Str(input.to_string())),
            }
        } else if let Some(rest) = input.strip_prefix('\'') {
            (None, Value::Str(rest.to_string()))
        } else {
            let text_fmt = self.doc.sheets[sheet].get(r, c).is_some_and(|x| self.styles.num_fmt(x.style) == "@");
            if text_fmt {
                (None, Value::Str(input.to_string()))
            } else {
                match numfmt::parse_input(input, year) {
                    Parsed::Num(n, _) => (None, Value::Num(n)),
                    Parsed::Bool(b) => (None, Value::Bool(b)),
                    Parsed::Err(e) => (None, Value::Err(e)),
                    Parsed::Text(t) => (None, Value::Str(t)),
                }
            }
        };
        let cell = self.doc.sheet_mut(sheet).cell_mut(r, c);
        cell.input = input.to_string();
        cell.formula = formula;
        cell.value = value;
        self.invalidate();
    }

    /// Recalculates what depends on `changed` cells.
    pub fn recalc(&mut self, changed: &[Key]) {
        let _book = crate::udf::enter(self.id, &self.file);
        let mode = crate::misc::calc(&self.doc).mode;
        if mode == "manual" {
            self.recalc_typed(changed);
            return;
        }
        self.recalc_spills(changed);
        if self.refresh_filters() {
            // Rows hidden by a filter changed: subtotals must see the new set.
            self.recalc_all_inner();
        }
        if mode != "autoNoTable" {
            self.run_tables();
        }
    }

    /// The formulas among these cells get a value, what depends on them waits: macros that turned
    /// automatic calculation off read what they have just written.
    pub fn recalc_new(&mut self, changed: &[Key]) {
        let _book = crate::udf::enter(self.id, &self.file);
        let stale = self.stale;
        self.recalc_typed(changed);
        self.stale = stale;
    }

    /// Manual calculation: only the formulas just typed get a value; the rest waits for `recalc_all`.
    fn recalc_typed(&mut self, changed: &[Key]) {
        let ix = std::mem::take(&mut self.deps).unwrap_or_else(|| DepIndex::build(&self.doc));
        let typed: HashSet<Key> =
            changed.iter().copied().filter(|k| self.doc.sheets.get(k.0).and_then(|s| s.get(k.1, k.2)).is_some_and(|c| c.formula.is_some())).collect();
        self.stale |= ix.dirty(&self.doc, changed).iter().any(|k| !typed.contains(k));
        let (now, seed) = (self.now(), self.next_seed());
        let (_, sized) = Recalc::by_settings(&mut self.doc, &self.styles, now, seed).run(&ix, &typed);
        self.deps = if sized { None } else { Some(ix) };
        self.refresh_filters();
    }

    /// Recomputes data tables and what reads their results.
    fn run_tables(&mut self) {
        if self.tables_off || self.doc.sheets.iter().all(|s| s.data_tables.is_empty()) {
            return;
        }
        let changed = crate::whatif::compute_tables(self);
        if !changed.is_empty() {
            self.recalc_spills(&changed);
        }
    }

    fn recalc_spills(&mut self, changed: &[Key]) {
        let mut changed: Vec<Key> = changed.to_vec();
        changed.append(&mut self.pending);
        for round in 0..16 {
            let ix = std::mem::take(&mut self.deps).unwrap_or_else(|| DepIndex::build(&self.doc));
            let dirty = if round == 0 && changed.is_empty() { HashSet::new() } else { ix.dirty(&self.doc, &changed) };
            let now = self.now();
            let seed = self.next_seed();
            let (spilled, sized) = {
                let mut rc = Recalc::by_settings(&mut self.doc, &self.styles, now, seed);
                rc.run(&ix, &dirty)
            };
            self.deps = if sized { None } else { Some(ix) };
            if spilled.is_empty() && !sized {
                break;
            }
            changed = spilled;
            if changed.is_empty() {
                // Spill sizes changed: neighbours that were blocked may now fit.
                changed = self.anchors();
            }
        }
    }

    fn anchors(&self) -> Vec<Key> {
        let mut out = Vec::new();
        for (si, s) in self.doc.sheets.iter().enumerate() {
            for (&(r, c), cell) in &s.cells {
                if cell.spill_size.is_some() {
                    out.push((si, r, c));
                }
            }
        }
        out
    }

    fn next_seed(&mut self) -> u64 {
        self.seed = self.seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        self.seed
    }

    pub fn recalc_all(&mut self) {
        let _book = crate::udf::enter(self.id, &self.file);
        crate::tables::rebind(self);
        self.stale = false;
        self.refresh_filters();
        self.recalc_all_inner();
        if self.refresh_filters() {
            self.recalc_all_inner();
        }
        self.run_tables();
    }

    fn recalc_all_inner(&mut self) {
        self.invalidate();
        let ix = DepIndex::build(&self.doc);
        let all: HashSet<Key> = ix.formulas.iter().copied().collect();
        let now = self.now();
        let seed = self.next_seed();
        let (spilled, _) = {
            let mut rc = Recalc::by_settings(&mut self.doc, &self.styles, now, seed);
            rc.run(&ix, &all)
        };
        self.deps = None;
        // Second pass for cells reading spilled values.
        let anchors = self.anchors();
        if !spilled.is_empty() || !anchors.is_empty() {
            let mut keys = spilled;
            keys.extend(anchors);
            self.recalc_spills(&keys);
        }
    }

    /// Recomputes rows hidden by filters.
    pub fn refresh_filters(&mut self) -> bool {
        let mut any = false;
        for i in 0..self.doc.sheets.len() {
            if self.doc.sheets[i].filter.is_some() || self.doc.sheets[i].tables.iter().any(|t| !t.filter.is_empty()) {
                let rows = crate::filters::filtered_rows(&self.doc, i, &self.styles, self.now());
                if rows != self.doc.sheets[i].filtered_rows {
                    self.doc.sheet_mut(i).filtered_rows = rows;
                    any = true;
                }
            } else if !self.doc.sheets[i].filtered_rows.is_empty() {
                self.doc.sheet_mut(i).filtered_rows.clear();
                any = true;
            }
        }
        any
    }

    /// Evaluates a formula (with or without "=") on a sheet without storing it: (value, display).
    pub fn evaluate(&self, sheet: usize, text: &str) -> (Value, String) {
        let _book = crate::udf::enter(self.id, &self.file);
        let body = text.trim().strip_prefix('=').unwrap_or(text.trim());
        match formula::parse(body) {
            Ok(e) => {
                let ctx = Ctx::new(&self.doc, &self.styles, sheet.min(self.doc.sheets.len() - 1), 0, 0, self.now(), self.seed);
                let v = eval_formula(&ctx, &e).to_value();
                let d = numfmt::display_general(&v);
                (v, d)
            }
            Err(_) => {
                let v = Value::Err(crate::value::ErrKind::Name);
                let d = numfmt::display_general(&v);
                (v, d)
            }
        }
    }

    /// Display text of a cell (its number format applied).
    pub fn display(&self, sheet: usize, r: u32, c: u32) -> String {
        match self.doc.sheets.get(sheet).and_then(|s| s.get(r, c)) {
            Some(cell) => numfmt::format(&cell.value, self.styles.num_fmt(cell.style)).text,
            None => String::new(),
        }
    }

    pub fn push_undo(&mut self, label: &str, before: Doc) {
        self.undo.push((label.to_string(), before));
        if self.undo.len() > UNDO_LIMIT {
            self.undo.remove(0);
        }
        self.redo.clear();
    }

    pub fn undo(&mut self) -> bool {
        match self.undo.pop() {
            Some((label, doc)) => {
                let now = std::mem::replace(&mut self.doc, doc);
                self.redo.push((label, now));
                self.invalidate();
                true
            }
            None => false,
        }
    }

    pub fn redo(&mut self) -> bool {
        match self.redo.pop() {
            Some((label, doc)) => {
                let now = std::mem::replace(&mut self.doc, doc);
                self.undo.push((label, now));
                self.invalidate();
                true
            }
            None => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    #[test]
    fn basic_recalc() {
        let mut wb = doc(&[("A1", "1"), ("A2", "2"), ("A3", "=A1+A2"), ("A4", "=A3*10")]);
        assert_eq!(wb.doc.sheets[0].value(2, 0), &Value::Num(3.0));
        assert_eq!(wb.doc.sheets[0].value(3, 0), &Value::Num(30.0));
        wb.set_input(0, 0, 0, "5").unwrap();
        wb.recalc(&[(0, 0, 0)]);
        assert_eq!(wb.doc.sheets[0].value(3, 0), &Value::Num(70.0));
        assert_eq!(eval(&wb, "=SUM(A1:A4)"), Value::Num(84.0));
    }

    #[test]
    fn circular() {
        let wb = doc(&[("A1", "=B1"), ("B1", "=A1+1"), ("C1", "=C1"), ("D1", "=A1*2")]);
        assert_eq!(wb.doc.sheets[0].value(0, 0), &Value::Err(ErrKind::Circ));
        assert_eq!(wb.doc.sheets[0].value(0, 1), &Value::Err(ErrKind::Circ));
        assert_eq!(wb.doc.sheets[0].value(0, 2), &Value::Err(ErrKind::Circ));
        assert_eq!(wb.doc.sheets[0].value(0, 3), &Value::Err(ErrKind::Circ));
    }

    #[test]
    fn long_chain() {
        let mut cells = vec![("A1".to_string(), "1".to_string())];
        for i in 2..=5000 {
            cells.push((format!("A{i}"), format!("=A{}+1", i - 1)));
        }
        let refs: Vec<(&str, &str)> = cells.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        let mut wb = doc(&refs);
        assert_eq!(wb.doc.sheets[0].value(4999, 0), &Value::Num(5000.0));
        wb.set_input(0, 0, 0, "10").unwrap();
        wb.recalc(&[(0, 0, 0)]);
        assert_eq!(wb.doc.sheets[0].value(4999, 0), &Value::Num(5009.0));
    }

    #[test]
    fn spill_and_block() {
        let mut wb = doc(&[("A1", "=SEQUENCE(3)"), ("B1", "=SUM(A1#)"), ("C1", "=A3")]);
        assert_eq!(wb.doc.sheets[0].value(2, 0), &Value::Num(3.0));
        assert_eq!(wb.doc.sheets[0].value(0, 1), &Value::Num(6.0));
        assert_eq!(wb.doc.sheets[0].value(0, 2), &Value::Num(3.0));
        wb.set_input(0, 1, 0, "x").unwrap();
        wb.recalc(&[(0, 1, 0)]);
        assert_eq!(wb.doc.sheets[0].value(0, 0), &Value::Err(ErrKind::Spill));
        assert_eq!(wb.doc.sheets[0].value(2, 0), &Value::Empty);
        assert_eq!(wb.doc.sheets[0].value(0, 2), &Value::Num(0.0));
        wb.set_input(0, 1, 0, "").unwrap();
        wb.recalc(&[(0, 1, 0)]);
        assert_eq!(wb.doc.sheets[0].value(0, 0), &Value::Num(1.0));
        assert_eq!(wb.doc.sheets[0].value(2, 0), &Value::Num(3.0));
        assert_eq!(wb.doc.sheets[0].value(0, 2), &Value::Num(3.0));
    }

    #[test]
    fn implied_formats() {
        let wb = doc(&[("A1", "2026-12-18"), ("A2", "50%"), ("A3", "₩1,200"), ("A4", "'0012")]);
        assert_eq!(wb.display(0, 0, 0), "2026-12-18");
        assert_eq!(wb.display(0, 1, 0), "50%");
        assert_eq!(wb.display(0, 2, 0), "₩1,200");
        assert_eq!(wb.doc.sheets[0].value(3, 0), &Value::Str("0012".into()));
    }
}
