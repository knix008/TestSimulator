//! The formula evaluator: values with arrays and references, coercion, operators,
//! and the helpers every function uses.

pub mod criteria;
mod bond;
mod db;
mod ets;
mod group;
mod more;
mod date;
mod eng;
pub(crate) mod extra;
mod fin;
mod info;
mod logic;
mod lookup;
mod math;
mod stats;
mod text;

use crate::addr::{Rect, MAX_COLS, MAX_ROWS};
use crate::formula::{BinOp, Expr, RefExpr};
use crate::model::{Doc, Styles};
use crate::numfmt;
use crate::value::{num_text, ErrKind, Value};
use std::cell::{Cell, RefCell};
use std::cmp::Ordering;
use std::rc::Rc;

/// A rectangular reference on one sheet.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ref {
    pub sheet: usize,
    pub rect: Rect,
}

/// A 2-D array of scalar values (row-major).
#[derive(Debug, Clone, PartialEq)]
pub struct Arr {
    pub rows: usize,
    pub cols: usize,
    pub data: Vec<V>,
}

impl Arr {
    pub fn new(rows: usize, cols: usize, data: Vec<V>) -> Arr {
        debug_assert_eq!(rows * cols, data.len());
        Arr { rows, cols, data }
    }
    pub fn filled(rows: usize, cols: usize, v: V) -> Arr {
        Arr { rows, cols, data: vec![v; rows * cols] }
    }
    pub fn get(&self, r: usize, c: usize) -> &V {
        &self.data[r * self.cols + c]
    }
    /// Broadcast read: a single row / column repeats; outside the shape is #N/A.
    pub fn at(&self, r: usize, c: usize) -> V {
        let rr = if self.rows == 1 { 0 } else { r };
        let cc = if self.cols == 1 { 0 } else { c };
        if rr < self.rows && cc < self.cols {
            self.data[rr * self.cols + cc].clone()
        } else {
            V::Err(ErrKind::NA)
        }
    }
    pub fn row(&self, r: usize) -> &[V] {
        &self.data[r * self.cols..(r + 1) * self.cols]
    }
    pub fn col(&self, c: usize) -> Vec<V> {
        (0..self.rows).map(|r| self.get(r, c).clone()).collect()
    }
    pub fn transpose(&self) -> Arr {
        let mut data = Vec::with_capacity(self.data.len());
        for c in 0..self.cols {
            for r in 0..self.rows {
                data.push(self.get(r, c).clone());
            }
        }
        Arr::new(self.cols, self.rows, data)
    }
    pub fn column(data: Vec<V>) -> Arr {
        let n = data.len();
        Arr::new(n, 1, data)
    }
    pub fn row_of(data: Vec<V>) -> Arr {
        let n = data.len();
        Arr::new(1, n, data)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Lambda {
    pub params: Vec<String>,
    pub body: Expr,
    pub captured: Vec<(String, V)>,
}

/// An evaluation result.
#[derive(Debug, Clone, PartialEq)]
pub enum V {
    Empty,
    Num(f64),
    Str(String),
    Bool(bool),
    Err(ErrKind),
    Arr(Rc<Arr>),
    Ref(Ref),
    /// Several areas: `(A1:A3,C1)` or the same range on a span of sheets.
    Refs(Rc<Vec<Ref>>),
    Lambda(Rc<Lambda>),
}

impl V {
    pub fn arr(a: Arr) -> V {
        if a.rows == 1 && a.cols == 1 {
            return a.data.into_iter().next().unwrap_or(V::Empty);
        }
        if a.rows == 0 || a.cols == 0 {
            return V::Err(ErrKind::Calc);
        }
        V::Arr(Rc::new(a))
    }
    pub fn num(n: f64) -> V {
        if n.is_finite() {
            V::Num(if n == 0.0 { 0.0 } else { n })
        } else {
            V::Err(ErrKind::Num)
        }
    }
    pub fn from_result(r: Result<f64, ErrKind>) -> V {
        match r {
            Ok(n) => V::num(n),
            Err(e) => V::Err(e),
        }
    }
    pub fn str(s: impl Into<String>) -> V {
        V::Str(s.into())
    }
    pub fn from_value(v: &Value) -> V {
        match v {
            Value::Empty => V::Empty,
            Value::Num(n) => V::Num(*n),
            Value::Str(s) => V::Str(s.clone()),
            Value::Bool(b) => V::Bool(*b),
            Value::Err(e) => V::Err(*e),
        }
    }
    /// Scalar → stored value (arrays give their first element).
    pub fn to_value(&self) -> Value {
        match self {
            V::Empty => Value::Empty,
            V::Num(n) => {
                if n.is_finite() {
                    Value::Num(*n)
                } else {
                    Value::Err(ErrKind::Num)
                }
            }
            V::Str(s) => Value::Str(s.clone()),
            V::Bool(b) => Value::Bool(*b),
            V::Err(e) => Value::Err(*e),
            V::Arr(a) => a.data.first().map(|v| v.to_value()).unwrap_or(Value::Empty),
            V::Ref(_) | V::Refs(_) => Value::Err(ErrKind::Value),
            V::Lambda(_) => Value::Err(ErrKind::Calc),
        }
    }
    pub fn err(&self) -> Option<ErrKind> {
        match self {
            V::Err(e) => Some(*e),
            _ => None,
        }
    }
    pub fn is_empty(&self) -> bool {
        matches!(self, V::Empty)
    }
}

/// Number coercion of a scalar.
pub fn to_num(v: &V) -> Result<f64, ErrKind> {
    match v {
        V::Num(n) => Ok(*n),
        V::Bool(b) => Ok(if *b { 1.0 } else { 0.0 }),
        V::Empty => Ok(0.0),
        V::Str(s) => {
            if s.trim().is_empty() {
                return Err(ErrKind::Value);
            }
            numfmt::parse_number_text(s, 2000).map(|(n, _)| n).ok_or(ErrKind::Value)
        }
        V::Err(e) => Err(*e),
        V::Arr(a) => to_num(a.data.first().unwrap_or(&V::Empty)),
        V::Ref(_) | V::Refs(_) | V::Lambda(_) => Err(ErrKind::Value),
    }
}

/// Text coercion of a scalar.
pub fn to_str(v: &V) -> Result<String, ErrKind> {
    match v {
        V::Num(n) => Ok(num_text(*n)),
        V::Bool(b) => Ok(if *b { "TRUE" } else { "FALSE" }.into()),
        V::Empty => Ok(String::new()),
        V::Str(s) => Ok(crate::value::display_text(s).into_owned()),
        V::Err(e) => Err(*e),
        V::Arr(a) => to_str(a.data.first().unwrap_or(&V::Empty)),
        V::Ref(_) | V::Refs(_) | V::Lambda(_) => Err(ErrKind::Value),
    }
}

/// Logical coercion of a scalar.
pub fn to_bool(v: &V) -> Result<bool, ErrKind> {
    match v {
        V::Num(n) => Ok(*n != 0.0),
        V::Bool(b) => Ok(*b),
        V::Empty => Ok(false),
        V::Str(s) => match s.to_ascii_uppercase().as_str() {
            "TRUE" => Ok(true),
            "FALSE" => Ok(false),
            _ => Err(ErrKind::Value),
        },
        V::Err(e) => Err(*e),
        V::Arr(a) => to_bool(a.data.first().unwrap_or(&V::Empty)),
        V::Ref(_) | V::Refs(_) | V::Lambda(_) => Err(ErrKind::Value),
    }
}

fn type_rank(v: &V) -> u8 {
    match v {
        V::Num(_) | V::Empty => 0,
        V::Str(_) => 1,
        V::Bool(_) => 2,
        _ => 3,
    }
}

/// Ordering used by comparison operators, sorting and lookups
/// (numbers < text < logicals; text without case).
pub fn compare(a: &V, b: &V) -> Ordering {
    match (a, b) {
        (V::Empty, V::Empty) => Ordering::Equal,
        (V::Empty, V::Str(s)) => "".cmp(s.to_lowercase().as_str()),
        (V::Str(s), V::Empty) => s.to_lowercase().as_str().cmp(""),
        (V::Empty, V::Bool(b)) => false.cmp(b),
        (V::Bool(b), V::Empty) => b.cmp(&false),
        (V::Num(x), V::Num(y)) => x.partial_cmp(y).unwrap_or(Ordering::Equal),
        (V::Empty, V::Num(y)) => 0.0f64.partial_cmp(y).unwrap_or(Ordering::Equal),
        (V::Num(x), V::Empty) => x.partial_cmp(&0.0).unwrap_or(Ordering::Equal),
        (V::Str(x), V::Str(y)) => cmp_text(x, y),
        (V::Bool(x), V::Bool(y)) => x.cmp(y),
        _ => type_rank(a).cmp(&type_rank(b)),
    }
}

pub fn cmp_text(x: &str, y: &str) -> Ordering {
    x.to_lowercase().cmp(&y.to_lowercase())
}

/// Equality for lookups (case-insensitive text, exact numbers).
pub fn equal(a: &V, b: &V) -> bool {
    match (a, b) {
        (V::Num(x), V::Num(y)) => (x - y).abs() <= 1e-12 * x.abs().max(y.abs()).max(1e-300) || x == y,
        (V::Str(x), V::Str(y)) => x.to_lowercase() == y.to_lowercase(),
        (V::Bool(x), V::Bool(y)) => x == y,
        (V::Empty, V::Empty) => true,
        _ => false,
    }
}

/// Options for collecting numbers from arguments.
#[derive(Clone, Copy, Default)]
pub struct NumOpts {
    /// Text in references counts as 0 and logicals as 1/0 (AVERAGEA, COUNTA …).
    pub a_mode: bool,
    /// Errors are skipped (AGGREGATE).
    pub skip_errors: bool,
    /// Rows hidden (manually) are skipped; filtered rows are always skipped then too.
    pub skip_hidden: bool,
    /// Rows hidden by a filter are skipped (SUBTOTAL).
    pub skip_filtered: bool,
}

/// Evaluation context of one formula.
pub struct Ctx<'a> {
    pub doc: &'a Doc,
    pub styles: &'a Styles,
    pub sheet: usize,
    pub row: u32,
    pub col: u32,
    /// "Now" as a serial number (local time).
    pub now: f64,
    pub rng: Cell<u64>,
    locals: RefCell<Vec<(String, V)>>,
    depth: Cell<u32>,
}

pub const VOLATILE: &[&str] = &["NOW", "TODAY", "RAND", "RANDBETWEEN", "RANDARRAY", "OFFSET", "INDIRECT", "CELL", "INFO"];

impl<'a> Ctx<'a> {
    pub fn new(doc: &'a Doc, styles: &'a Styles, sheet: usize, row: u32, col: u32, now: f64, seed: u64) -> Ctx<'a> {
        Ctx { doc, styles, sheet, row, col, now, rng: Cell::new(seed | 1), locals: RefCell::new(Vec::new()), depth: Cell::new(0) }
    }

    /// A pseudo-random number in [0, 1).
    pub fn random(&self) -> f64 {
        // xorshift64*
        let mut x = self.rng.get();
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.rng.set(x);
        (x.wrapping_mul(0x2545F4914F6CDD1D) >> 11) as f64 / (1u64 << 53) as f64
    }

    pub fn resolve_sheet(&self, name: &Option<String>) -> Option<usize> {
        match name {
            None => Some(self.sheet),
            Some(n) => self.doc.sheet_index(n),
        }
    }

    pub fn ref_of(&self, r: &RefExpr) -> Result<Ref, ErrKind> {
        if r.invalid {
            return Err(ErrKind::Ref);
        }
        let sheet = self.resolve_sheet(&r.sheet).ok_or(ErrKind::Ref)?;
        let b = r.b.unwrap_or(r.a);
        let (r1, r2) = match (r.a.row, b.row) {
            (Some(x), Some(y)) => (x.min(y), x.max(y)),
            _ => (0, MAX_ROWS - 1),
        };
        let (c1, c2) = match (r.a.col, b.col) {
            (Some(x), Some(y)) => (x.min(y), x.max(y)),
            _ => (0, MAX_COLS - 1),
        };
        Ok(Ref { sheet, rect: Rect { r1, c1, r2, c2 } })
    }

    fn eval_ref(&self, r: &RefExpr) -> V {
        if let Some(name) = r.sheet.as_deref().filter(|_| !r.invalid) {
            if name.contains('[') {
                return crate::links::value(self.doc, r);
            }
            if let Some((a, b)) = name.split_once(':') {
                let (Some(a), Some(b)) = (self.doc.sheet_index(a), self.doc.sheet_index(b)) else { return V::Err(ErrKind::Ref) };
                let one = RefExpr { sheet: None, ..r.clone() };
                return match self.ref_of(&one) {
                    Ok(x) => V::Refs(Rc::new((a.min(b)..=a.max(b)).map(|sheet| Ref { sheet, rect: x.rect }).collect())),
                    Err(e) => V::Err(e),
                };
            }
        }
        match self.ref_of(r) {
            Ok(r) => V::Ref(r),
            Err(e) => V::Err(e),
        }
    }

    /// The areas an operand of the reference operators names.
    fn areas(&self, e: &Expr) -> Result<Vec<Ref>, ErrKind> {
        match self.eval(e) {
            V::Ref(r) => Ok(vec![r]),
            V::Refs(l) => Ok((*l).clone()),
            V::Err(e) => Err(e),
            _ => Err(ErrKind::Value),
        }
    }

    /// The cell of a range that is in the formula's own row or column.
    pub fn here(&self, r: &Ref) -> Option<Ref> {
        let x = r.rect;
        let row = if x.r1 == x.r2 { x.r1 } else { Some(self.row).filter(|v| (x.r1..=x.r2).contains(v))? };
        let col = if x.c1 == x.c2 { x.c1 } else { Some(self.col).filter(|v| (x.c1..=x.c2).contains(v))? };
        Some(Ref { sheet: r.sheet, rect: Rect::cell(row, col) })
    }

    /// What a defined name stands for at this cell: None = no such name, Some(None) = it cannot be read.
    fn named(&self, name: &str) -> Option<Option<Expr>> {
        let def = self.doc.name_at(self.sheet, name)?;
        Some(def.expr.as_ref().map(|x| if x.has_relative() { x.seen_from(self.row as i64, self.col as i64) } else { (**x).clone() }))
    }

    pub fn cell(&self, sheet: usize, r: u32, c: u32) -> V {
        match self.doc.sheets.get(sheet) {
            Some(s) => V::from_value(s.value(r, c)),
            None => V::Err(ErrKind::Ref),
        }
    }

    /// The part of a reference worth reading: whole columns / rows are cut to the used extent.
    pub fn clip(&self, r: &Ref) -> Rect {
        let rect = r.rect;
        if rect.area() <= 65_536 {
            return rect;
        }
        let (rows, cols) = self.doc.sheets.get(r.sheet).map(|s| s.extent()).unwrap_or((0, 0));
        let r2 = rect.r2.min(rows.max(rect.r1 + 1) - 1).max(rect.r1);
        let c2 = rect.c2.min(cols.max(rect.c1 + 1) - 1).max(rect.c1);
        Rect { r1: rect.r1, c1: rect.c1, r2, c2 }
    }

    pub fn ref_arr(&self, r: &Ref) -> Arr {
        let rect = self.clip(r);
        let (rows, cols) = (rect.rows() as usize, rect.cols() as usize);
        let mut data = vec![V::Empty; rows * cols];
        if let Some(s) = self.doc.sheets.get(r.sheet) {
            for (rr, cc, cell) in s.cells_in(rect) {
                data[(rr - rect.r1) as usize * cols + (cc - rect.c1) as usize] = V::from_value(&cell.value);
            }
        }
        Arr::new(rows, cols, data)
    }

    /// Dereferences: one cell → its value; a range → an array.
    pub fn deref(&self, v: V) -> V {
        match v {
            V::Ref(r) => {
                if r.rect.r1 == r.rect.r2 && r.rect.c1 == r.rect.c2 {
                    self.cell(r.sheet, r.rect.r1, r.rect.c1)
                } else {
                    V::Arr(Rc::new(self.ref_arr(&r)))
                }
            }
            V::Refs(_) => V::Err(ErrKind::Value),
            other => other,
        }
    }

    pub fn to_arr(&self, v: V) -> Arr {
        // Several areas stand below each other.
        if let V::Refs(list) = &v {
            let parts: Vec<Arr> = list.iter().map(|r| self.ref_arr(r)).collect();
            let cols = parts.iter().map(|a| a.cols).max().unwrap_or(1);
            let mut data = Vec::new();
            for a in &parts {
                for r in 0..a.rows {
                    data.extend((0..cols).map(|c| if c < a.cols { a.get(r, c).clone() } else { V::Err(ErrKind::NA) }));
                }
            }
            return Arr::new(data.len() / cols.max(1), cols, data);
        }
        match self.deref(v) {
            V::Arr(a) => Rc::try_unwrap(a).unwrap_or_else(|a| (*a).clone()),
            other => Arr::new(1, 1, vec![other]),
        }
    }

    /// Evaluates keeping references.
    pub fn eval(&self, e: &Expr) -> V {
        let d = self.depth.get();
        if d > 200 {
            return V::Err(ErrKind::Calc);
        }
        self.depth.set(d + 1);
        let v = self.eval_inner(e);
        self.depth.set(d);
        v
    }

    /// Evaluates to a value: references become values / arrays.
    pub fn val(&self, e: &Expr) -> V {
        let v = self.eval(e);
        self.deref(v)
    }

    /// One scalar: a range in a formula's row / column intersects; arrays give the first item.
    pub fn scalar(&self, e: &Expr) -> V {
        let v = self.eval(e);
        self.to_scalar(v)
    }

    pub fn to_scalar(&self, v: V) -> V {
        match v {
            V::Ref(r) => {
                let rect = r.rect;
                if rect.r1 == rect.r2 && rect.c1 == rect.c2 {
                    self.cell(r.sheet, rect.r1, rect.c1)
                } else if rect.c1 == rect.c2 && rect.r1 <= self.row && self.row <= rect.r2 {
                    self.cell(r.sheet, self.row, rect.c1)
                } else if rect.r1 == rect.r2 && rect.c1 <= self.col && self.col <= rect.c2 {
                    self.cell(r.sheet, rect.r1, self.col)
                } else {
                    V::Err(ErrKind::Value)
                }
            }
            V::Arr(a) => a.data.first().cloned().unwrap_or(V::Empty),
            V::Refs(_) => V::Err(ErrKind::Value),
            other => other,
        }
    }

    pub fn num(&self, e: &Expr) -> Result<f64, ErrKind> {
        if matches!(e, Expr::Missing) {
            return Ok(0.0);
        }
        to_num(&self.scalar(e))
    }

    pub fn int(&self, e: &Expr) -> Result<i64, ErrKind> {
        Ok(self.num(e)?.trunc() as i64)
    }

    pub fn text(&self, e: &Expr) -> Result<String, ErrKind> {
        to_str(&self.scalar(e))
    }

    pub fn boolean(&self, e: &Expr) -> Result<bool, ErrKind> {
        to_bool(&self.scalar(e))
    }

    /// Optional numeric argument.
    pub fn opt_num(&self, args: &[Expr], i: usize, default: f64) -> Result<f64, ErrKind> {
        match args.get(i) {
            None | Some(Expr::Missing) => Ok(default),
            Some(e) => self.num(e),
        }
    }
    pub fn opt_bool(&self, args: &[Expr], i: usize, default: bool) -> Result<bool, ErrKind> {
        match args.get(i) {
            None | Some(Expr::Missing) => Ok(default),
            Some(e) => self.boolean(e),
        }
    }
    pub fn opt_text(&self, args: &[Expr], i: usize, default: &str) -> Result<String, ErrKind> {
        match args.get(i) {
            None | Some(Expr::Missing) => Ok(default.to_string()),
            Some(e) => self.text(e),
        }
    }

    fn row_hidden(&self, sheet: usize, r: u32, opts: NumOpts) -> bool {
        let Some(s) = self.doc.sheets.get(sheet) else { return false };
        (opts.skip_filtered && s.filtered_rows.contains(&r)) || (opts.skip_hidden && s.hidden_rows.contains(&r))
    }

    /// Cells inside a SUBTOTAL / AGGREGATE range that are themselves subtotals are skipped.
    fn is_subtotal_cell(&self, sheet: usize, r: u32, c: u32) -> bool {
        let Some(cell) = self.doc.sheets.get(sheet).and_then(|s| s.get(r, c)) else { return false };
        match cell.formula.as_deref() {
            Some(f) => {
                let mut found = false;
                f.walk(&mut |e| {
                    if let Expr::Func(n, _) = e {
                        if n == "SUBTOTAL" || n == "AGGREGATE" {
                            found = true;
                        }
                    }
                });
                found
            }
            None => false,
        }
    }

    /// Visits every scalar in the arguments: `direct` tells typed arguments from range / array items.
    pub fn visit(&self, args: &[Expr], opts: NumOpts, f: &mut dyn FnMut(&V, bool) -> Result<(), ErrKind>) -> Result<(), ErrKind> {
        for a in args {
            if matches!(a, Expr::Missing) {
                continue;
            }
            let v = self.eval(a);
            self.visit_value(&v, opts, f)?;
        }
        Ok(())
    }

    pub fn visit_value(&self, v: &V, opts: NumOpts, f: &mut dyn FnMut(&V, bool) -> Result<(), ErrKind>) -> Result<(), ErrKind> {
        match v {
            V::Ref(r) => {
                let Some(s) = self.doc.sheets.get(r.sheet) else { return Err(ErrKind::Ref) };
                let sub = opts.skip_filtered || opts.skip_hidden;
                for (rr, cc, cell) in s.cells_in(r.rect) {
                    if sub && (self.row_hidden(r.sheet, rr, opts) || self.is_subtotal_cell(r.sheet, rr, cc)) {
                        continue;
                    }
                    if cell.value.is_empty() {
                        continue;
                    }
                    f(&V::from_value(&cell.value), false)?;
                }
                Ok(())
            }
            V::Refs(list) => {
                for r in list.iter() {
                    self.visit_value(&V::Ref(*r), opts, f)?;
                }
                Ok(())
            }
            V::Arr(a) => {
                for x in &a.data {
                    f(x, false)?;
                }
                Ok(())
            }
            other => f(other, true),
        }
    }

    /// Numbers of the arguments, the way SUM / AVERAGE / MAX read them.
    pub fn numbers(&self, args: &[Expr], opts: NumOpts) -> Result<Vec<f64>, ErrKind> {
        let mut out = Vec::new();
        self.visit(args, opts, &mut |v, direct| {
            push_number(&mut out, v, direct, opts)
        })?;
        Ok(out)
    }

    pub fn numbers_of(&self, v: &V, opts: NumOpts) -> Result<Vec<f64>, ErrKind> {
        let mut out = Vec::new();
        self.visit_value(v, opts, &mut |x, direct| push_number(&mut out, x, direct, opts))?;
        Ok(out)
    }

    /// Elementwise application over arrays (with broadcasting) of a scalar function.
    pub fn lift(&self, vals: Vec<V>, f: &dyn Fn(&[V]) -> V) -> V {
        let vals: Vec<V> = vals.into_iter().map(|v| self.deref(v)).collect();
        let mut rows = 0;
        let mut cols = 0;
        let mut any = false;
        for v in &vals {
            if let V::Arr(a) = v {
                any = true;
                rows = rows.max(a.rows);
                cols = cols.max(a.cols);
            }
        }
        if !any {
            return f(&vals);
        }
        let mut data = Vec::with_capacity(rows * cols);
        let mut buf = vals.clone();
        for r in 0..rows {
            for c in 0..cols {
                for (k, v) in vals.iter().enumerate() {
                    buf[k] = match v {
                        V::Arr(a) => a.at(r, c),
                        other => other.clone(),
                    };
                }
                data.push(f(&buf));
            }
        }
        V::arr(Arr::new(rows, cols, data))
    }

    /// Evaluates the arguments (Missing stays Empty) and lifts a scalar function over them.
    pub fn lift_args(&self, args: &[Expr], f: &dyn Fn(&[V]) -> V) -> V {
        let vals: Vec<V> = args.iter().map(|a| if matches!(a, Expr::Missing) { V::Empty } else { self.eval(a) }).collect();
        self.lift(vals, f)
    }

    pub fn push_locals(&self, vars: Vec<(String, V)>) -> usize {
        let mut l = self.locals.borrow_mut();
        let n = l.len();
        l.extend(vars);
        n
    }
    pub fn push_local(&self, name: String, v: V) {
        self.locals.borrow_mut().push((name, v));
    }
    pub fn pop_locals(&self, to: usize) {
        self.locals.borrow_mut().truncate(to);
    }
    pub fn locals_snapshot(&self) -> Vec<(String, V)> {
        self.locals.borrow().clone()
    }
    fn local(&self, name: &str) -> Option<V> {
        let lower = name.to_lowercase();
        self.locals.borrow().iter().rev().find(|(n, _)| n.to_lowercase() == lower).map(|(_, v)| v.clone())
    }

    /// Calls a lambda with argument values.
    pub fn call_lambda(&self, l: &Lambda, args: Vec<V>) -> V {
        if args.len() > l.params.len() {
            return V::Err(ErrKind::Value);
        }
        let mark = self.push_locals(l.captured.clone());
        for (i, p) in l.params.iter().enumerate() {
            let v = args.get(i).cloned().unwrap_or(V::Empty);
            self.push_local(p.clone(), v);
        }
        let v = self.eval(&l.body);
        self.pop_locals(mark);
        v
    }

    fn eval_inner(&self, e: &Expr) -> V {
        match e {
            Expr::Num(n) => V::Num(*n),
            Expr::Str(s) => V::Str(s.clone()),
            Expr::Bool(b) => V::Bool(*b),
            Expr::Err(k) => V::Err(*k),
            Expr::Missing => V::Empty,
            Expr::Ref(r) => self.eval_ref(r),
            Expr::Table(t) => match t.bound.as_ref().map(|r| self.ref_of(r)) {
                Some(Ok(r)) => V::Ref(r),
                Some(Err(e)) => V::Err(e),
                None => V::Err(ErrKind::Ref),
            },
            Expr::Spill(r) => match self.ref_of(r) {
                Ok(anchor) => {
                    let Some(s) = self.doc.sheets.get(anchor.sheet) else { return V::Err(ErrKind::Ref) };
                    match s.get(anchor.rect.r1, anchor.rect.c1) {
                        Some(cell) => match (cell.spill_size, &cell.value) {
                            (Some(_), Value::Err(ErrKind::Spill)) => V::Err(ErrKind::Spill),
                            (Some((h, w)), _) => V::Ref(Ref {
                                sheet: anchor.sheet,
                                rect: Rect::new(anchor.rect.r1, anchor.rect.c1, anchor.rect.r1 + h - 1, anchor.rect.c1 + w - 1),
                            }),
                            _ if cell.formula.is_some() => V::Ref(anchor),
                            _ => V::Err(ErrKind::Ref),
                        },
                        None => V::Err(ErrKind::Ref),
                    }
                }
                Err(e) => V::Err(e),
            },
            Expr::Name(n) => {
                if let Some(v) = self.local(n) {
                    return v;
                }
                match self.named(n) {
                    Some(Some(x)) => self.eval(&x),
                    Some(None) => V::Err(ErrKind::Name),
                    None if n.contains('!') => crate::links::name_value(self, n),
                    None => eta_lambda(n),
                }
            }
            Expr::Func(name, args) => {
                // A LET / LAMBDA variable holding a lambda.
                if let Some(V::Lambda(l)) = self.local(name) {
                    let vals = args.iter().map(|a| self.eval(a)).collect();
                    return self.call_lambda(&l, vals);
                }
                if let Some(Some(x)) = self.named(name) {
                    if let V::Lambda(l) = self.eval(&x) {
                        let vals = args.iter().map(|a| self.eval(a)).collect();
                        return self.call_lambda(&l, vals);
                    }
                }
                call(self, name, args)
            }
            Expr::Call(callee, args) => match self.eval(callee) {
                V::Lambda(l) => {
                    let vals = args.iter().map(|a| self.eval(a)).collect();
                    self.call_lambda(&l, vals)
                }
                V::Err(e) => V::Err(e),
                _ => V::Err(ErrKind::Value),
            },
            Expr::Neg(x) => {
                let v = self.eval(x);
                self.lift(vec![v], &|a| match to_num(&a[0]) {
                    Ok(n) => V::num(-n),
                    Err(e) => V::Err(e),
                })
            }
            Expr::Plus(x) => self.eval(x),
            Expr::Percent(x) => {
                let v = self.eval(x);
                self.lift(vec![v], &|a| match to_num(&a[0]) {
                    Ok(n) => V::num(n / 100.0),
                    Err(e) => V::Err(e),
                })
            }
            Expr::Paren(x) => self.eval(x),
            Expr::At(x) => match self.eval(x) {
                V::Ref(r) => match self.here(&r) {
                    Some(r) => V::Ref(r),
                    None => V::Err(ErrKind::Value),
                },
                V::Arr(a) => a.data.first().cloned().unwrap_or(V::Empty),
                V::Refs(_) => V::Err(ErrKind::Value),
                other => other,
            },
            Expr::Array(rows) => {
                let h = rows.len();
                let w = rows.first().map_or(0, |r| r.len());
                let mut data = Vec::with_capacity(h * w);
                for row in rows {
                    for item in row {
                        data.push(self.to_scalar(self.eval(item)));
                    }
                }
                V::arr(Arr::new(h, w, data))
            }
            Expr::Bin(BinOp::Range, a, b) => {
                let (a, b) = (self.eval(a), self.eval(b));
                match (a, b) {
                    (V::Ref(x), V::Ref(y)) if x.sheet == y.sheet => V::Ref(Ref {
                        sheet: x.sheet,
                        rect: Rect::new(
                            x.rect.r1.min(y.rect.r1),
                            x.rect.c1.min(y.rect.c1),
                            x.rect.r2.max(y.rect.r2),
                            x.rect.c2.max(y.rect.c2),
                        ),
                    }),
                    (V::Err(e), _) | (_, V::Err(e)) => V::Err(e),
                    _ => V::Err(ErrKind::Value),
                }
            }
            Expr::Bin(BinOp::Union, a, b) => match (self.areas(a), self.areas(b)) {
                (Ok(mut x), Ok(y)) => {
                    x.extend(y);
                    V::Refs(Rc::new(x))
                }
                (Err(e), _) | (_, Err(e)) => V::Err(e),
            },
            Expr::Bin(BinOp::Isect, a, b) => match (self.areas(a), self.areas(b)) {
                (Ok(x), Ok(y)) => {
                    let mut out = Vec::new();
                    for p in &x {
                        for q in y.iter().filter(|q| q.sheet == p.sheet && q.rect.intersects(&p.rect)) {
                            let (s, t) = (p.rect, q.rect);
                            out.push(Ref { sheet: p.sheet, rect: Rect { r1: s.r1.max(t.r1), c1: s.c1.max(t.c1), r2: s.r2.min(t.r2), c2: s.c2.min(t.c2) } });
                        }
                    }
                    match out.len() {
                        0 => V::Err(ErrKind::Null),
                        1 => V::Ref(out[0]),
                        _ => V::Refs(Rc::new(out)),
                    }
                }
                (Err(e), _) | (_, Err(e)) => V::Err(e),
            },
            Expr::Bin(op, a, b) => {
                let (x, y) = (self.eval(a), self.eval(b));
                let op = *op;
                self.lift(vec![x, y], &|v| binary(op, &v[0], &v[1]))
            }
        }
    }
}

fn push_number(out: &mut Vec<f64>, v: &V, direct: bool, opts: NumOpts) -> Result<(), ErrKind> {
    match v {
        V::Num(n) => out.push(*n),
        V::Bool(b) => {
            if direct || opts.a_mode {
                out.push(if *b { 1.0 } else { 0.0 })
            }
        }
        V::Str(s) => {
            if direct {
                out.push(to_num(&V::Str(s.clone()))?);
            } else if opts.a_mode {
                out.push(0.0);
            }
        }
        V::Err(e)
            if !opts.skip_errors => {
                return Err(*e);
            }
        _ => {}
    }
    Ok(())
}

/// What is left of a sum that should have been zero (`0.1+0.2-0.3`) is zero.
fn near_zero(z: f64, x: f64, y: f64) -> f64 {
    if z != 0.0 && z.abs() < x.abs().max(y.abs()) * 1.8e-15 {
        0.0
    } else {
        z
    }
}

/// Numbers are the same when their 15 significant digits are.
fn same_digits(x: f64, y: f64) -> bool {
    x == y || ((x - y).abs() <= x.abs().max(y.abs()) * 1e-14 && crate::value::round15(x) == crate::value::round15(y))
}

/// A binary operator on two scalars.
pub fn binary(op: BinOp, a: &V, b: &V) -> V {
    match op {
        BinOp::Add | BinOp::Sub | BinOp::Mul | BinOp::Div | BinOp::Pow => {
            let x = match to_num(a) {
                Ok(x) => x,
                Err(e) => return V::Err(e),
            };
            let y = match to_num(b) {
                Ok(y) => y,
                Err(e) => return V::Err(e),
            };
            match op {
                BinOp::Add => V::num(near_zero(x + y, x, y)),
                BinOp::Sub => V::num(near_zero(x - y, x, y)),
                BinOp::Mul => V::num(x * y),
                BinOp::Div => {
                    if y == 0.0 {
                        V::Err(ErrKind::Div0)
                    } else {
                        V::num(x / y)
                    }
                }
                _ => {
                    if x == 0.0 && y == 0.0 {
                        V::Err(ErrKind::Num)
                    } else if x == 0.0 && y < 0.0 {
                        V::Err(ErrKind::Div0)
                    } else {
                        V::num(x.powf(y))
                    }
                }
            }
        }
        BinOp::Concat => match (to_str(a), to_str(b)) {
            (Ok(x), Ok(y)) => V::Str(x + &y),
            (Err(e), _) | (_, Err(e)) => V::Err(e),
        },
        _ => {
            if let V::Err(e) = a {
                return V::Err(*e);
            }
            if let V::Err(e) = b {
                return V::Err(*e);
            }
            let ord = match (a, b) {
                (V::Num(x), V::Num(y)) if same_digits(*x, *y) => Ordering::Equal,
                _ => compare(a, b),
            };
            let eq = match (a, b) {
                (V::Str(_), V::Str(_)) | (V::Str(_), V::Empty) | (V::Empty, V::Str(_)) => ord == Ordering::Equal,
                _ => ord == Ordering::Equal,
            };
            let r = match op {
                BinOp::Eq => eq,
                BinOp::Ne => !eq,
                BinOp::Lt => ord == Ordering::Less,
                BinOp::Gt => ord == Ordering::Greater,
                BinOp::Le => ord != Ordering::Greater,
                BinOp::Ge => ord != Ordering::Less,
                _ => false,
            };
            V::Bool(r)
        }
    }
}

/// PERCENTILE.INC of data (for colour scales).
pub fn stats_percentile(data: &[f64], k: f64) -> f64 {
    stats::percentile_inc(data, k).unwrap_or(0.0)
}

/// Every function name the engine knows.
pub fn function_names() -> Vec<&'static str> {
    let mut v: Vec<&'static str> = Vec::new();
    for list in [math::NAMES, stats::NAMES, logic::NAMES, lookup::NAMES, text::NAMES, date::NAMES, fin::NAMES, info::NAMES, eng::NAMES, bond::NAMES, db::NAMES, ets::NAMES, group::NAMES, more::NAMES, extra::NAMES] {
        v.extend_from_slice(list);
    }
    v.sort_unstable();
    v.dedup();
    v
}

pub fn is_function(name: &str) -> bool {
    function_names().binary_search(&name).is_ok()
}

/// A function name written alone (`GROUPBY(A:A, B:B, SUM)`) is a lambda calling that function:
/// two parameters for PERCENTOF, one for the rest.
fn eta_lambda(name: &str) -> V {
    let up = name.to_ascii_uppercase();
    if !is_function(&up) || extra::PLAIN_WORDS.contains(&up.as_str()) {
        return V::Err(ErrKind::Name);
    }
    let params: Vec<String> = if up == "PERCENTOF" { vec!["_eta1".into(), "_eta2".into()] } else { vec!["_eta1".into()] };
    let body = Expr::Func(up, params.iter().map(|p| Expr::Name(p.clone())).collect());
    V::Lambda(Rc::new(Lambda { params, body, captured: Vec::new() }))
}

/// Dispatches a function call.
pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> V {
    let r = logic::call(ctx, name, args)
        .or_else(|| math::call(ctx, name, args))
        .or_else(|| stats::call(ctx, name, args))
        .or_else(|| lookup::call(ctx, name, args))
        .or_else(|| text::call(ctx, name, args))
        .or_else(|| date::call(ctx, name, args))
        .or_else(|| fin::call(ctx, name, args))
        .or_else(|| info::call(ctx, name, args))
        .or_else(|| eng::call(ctx, name, args))
        .or_else(|| bond::call(ctx, name, args))
        .or_else(|| db::call(ctx, name, args))
        .or_else(|| ets::call(ctx, name, args))
        .or_else(|| group::call(ctx, name, args))
        .or_else(|| more::call(ctx, name, args))
        .or_else(|| extra::call(ctx, name, args));
    // The functions of the workbook's macros come last.
    r.or_else(|| crate::udf::call(ctx, name, args)).unwrap_or(V::Err(ErrKind::Name))
}

/// Checks an argument count; returns the error value when wrong.
pub fn arity(args: &[Expr], min: usize, max: usize) -> Option<V> {
    if args.len() < min || args.len() > max {
        Some(V::Err(ErrKind::Value))
    } else {
        None
    }
}

/// `?`-style early return for Result<_, ErrKind> inside functions returning V.
#[macro_export]
macro_rules! tri {
    ($e:expr) => {
        match $e {
            Ok(v) => v,
            Err(e) => return $crate::eval::V::Err(e),
        }
    };
}

/// Result of evaluating a cell formula.
impl Ctx<'_> {
    /// The result rounded to what a number format shows of it.
    pub fn as_shown(&self, v: V, fmt: &str) -> V {
        match v {
            V::Num(n) => V::Num(crate::numfmt::as_shown(n, fmt)),
            V::Arr(a) => {
                let mut a = (*a).clone();
                for x in &mut a.data {
                    if let V::Num(n) = x {
                        *n = crate::numfmt::as_shown(*n, fmt);
                    }
                }
                V::arr(a)
            }
            v => v,
        }
    }
}

pub fn eval_formula(ctx: &Ctx, e: &Expr) -> V {
    extra::begin();
    let v = ctx.eval(e);
    // Data from outside that cannot be had now stays as it was last seen.
    if let Some(v) = extra::kept(ctx, e) {
        return v;
    }
    match v {
        V::Refs(_) => V::Err(ErrKind::Value),
        V::Ref(r) => {
            if r.rect.r1 == r.rect.r2 && r.rect.c1 == r.rect.c2 {
                let x = ctx.cell(r.sheet, r.rect.r1, r.rect.c1);
                if x.is_empty() {
                    V::Num(0.0)
                } else {
                    x
                }
            } else {
                // Spilled ranges: empty cells show 0.
                let mut a = ctx.ref_arr(&r);
                for x in &mut a.data {
                    if x.is_empty() {
                        *x = V::Num(0.0);
                    }
                }
                V::arr(a)
            }
        }
        V::Lambda(_) => V::Err(ErrKind::Calc),
        V::Arr(a) => {
            let mut a = (*a).clone();
            for x in &mut a.data {
                if x.is_empty() {
                    *x = V::Num(0.0);
                }
            }
            V::arr(a)
        }
        V::Empty => V::Num(0.0),
        other => other,
    }
}

#[cfg(test)]
pub(crate) mod testutil {
    use crate::model::{Cell, Doc, Props, Sheet, Styles};
    use crate::value::Value;
    use std::sync::Arc;

    /// A one-sheet document from (A1 address, input) pairs, recalculated.
    pub fn doc(cells: &[(&str, &str)]) -> crate::workbook::Workbook {
        let mut wb = crate::workbook::Workbook::new("en");
        for (a, input) in cells {
            let (r, c) = crate::addr::parse_cell(a).unwrap();
            wb.set_input(0, r, c, input).unwrap();
        }
        wb.recalc_all();
        wb
    }

    pub fn eval(wb: &crate::workbook::Workbook, formula: &str) -> Value {
        wb.evaluate(0, formula).0
    }

    #[allow(dead_code)]
    pub fn empty() -> (Doc, Styles) {
        let mut s = Sheet::new("Sheet1");
        s.cells.insert((0, 0), Cell { value: Value::Num(1.0), ..Default::default() });
        (Doc { sheets: vec![Arc::new(s)], names: vec![], props: Props::default(), active: 0, protection: None }, Styles::default())
    }
}
