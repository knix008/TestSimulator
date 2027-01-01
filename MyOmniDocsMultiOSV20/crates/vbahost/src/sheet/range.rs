//! Range: addresses, moving around, values and formulas, and the things done to cells.

use super::sheets::{width_chars, width_px};
use super::*;
use sheetcore::addr::col_index;
use sheetcore::model::Sheet;

/// The most cells read into an array or written with one value.
const MAX_CELLS: u64 = 3_000_000;

fn too_many() -> RtError {
    RtError::say(7, "The range is too large for this.", "이 작업을 하기에는 범위가 너무 큽니다.")
}

impl SheetHost {
    /// A range from an argument: a Range, or its address as text.
    pub(super) fn range_arg(&mut self, home: u32, v: Value) -> Run<Rng> {
        match v {
            Value::Object(Some(Obj::Host(h))) => match node::<Node>(&h)? {
                Node::Range(r) => Ok((*r).clone()),
                Node::Name(n) => {
                    let refers = self.wb.doc.name(&n).map(|d| d.refers.clone()).ok_or_else(|| RtError::new(1004))?;
                    self.parse_ref(home, &refers)
                }
                _ => Err(RtError::new(13)),
            },
            Value::Object(_) => Err(RtError::new(91)),
            v => {
                let t = v.to_text()?.to_string();
                self.parse_ref(home, &t)
            }
        }
    }

    pub(super) fn range_count(&self, r: &Rng) -> u64 {
        match r.by {
            By::Cells => r.count(),
            By::Rows => r.first().rows() as u64,
            By::Cols => r.first().cols() as u64,
        }
    }

    pub(super) fn range_item(&self, r: &Rng, mut i: u64) -> Run<Rng> {
        let f = r.first();
        let one = |a: Rect, by: By| Ok(Rng { sheet: r.sheet, areas: vec![a], by });
        match r.by {
            By::Rows => {
                let row = f.r1 as u64 + i;
                if row >= MAX_ROWS as u64 {
                    return Err(RtError::new(1004));
                }
                one(Rect::new(row as u32, f.c1, row as u32, f.c2), By::Rows)
            }
            By::Cols => {
                let col = f.c1 as u64 + i;
                if col >= MAX_COLS as u64 {
                    return Err(RtError::new(1004));
                }
                one(Rect::new(f.r1, col as u32, f.r2, col as u32), By::Cols)
            }
            By::Cells => {
                for (k, a) in r.areas.iter().enumerate() {
                    if i < a.area() || k + 1 == r.areas.len() {
                        let (row, col) = (a.r1 as u64 + i / a.cols() as u64, a.c1 as u64 + i % a.cols() as u64);
                        if row >= MAX_ROWS as u64 {
                            return Err(RtError::new(1004));
                        }
                        return one(Rect::cell(row as u32, col as u32), By::Cells);
                    }
                    i -= a.area();
                }
                Err(RtError::new(9))
            }
        }
    }

    /// Item(row, column), Item(n), Rows(2), Columns("B:C")…
    fn pick(&mut self, r: &Rc<Rng>, a: &Args) -> Run<Rng> {
        let f = r.first();
        let a = self.plain_args(a)?;
        let one = a.need(0, "rowindex")?;
        let two = a.get(1, "columnindex");
        if r.by != By::Cells && two.is_none() {
            if let Value::Str(s) = &one {
                let t = s.replace('$', "");
                let (x, y) = t.split_once(':').unwrap_or((&t, &t));
                let bad = || RtError::new(1004);
                let rect = if r.by == By::Cols {
                    let (x, y) = (col_index(x).ok_or_else(bad)?, col_index(y).ok_or_else(bad)?);
                    Rect::new(f.r1, f.c1 + x.min(y), f.r2, f.c1 + x.max(y))
                } else {
                    let n = |t: &str| t.trim().parse::<u32>().ok().filter(|n| *n >= 1 && *n <= MAX_ROWS).map(|n| n - 1).ok_or_else(bad);
                    let (x, y) = (n(x)?, n(y)?);
                    Rect::new(f.r1 + x.min(y), f.c1, f.r1 + x.max(y), f.c2)
                };
                if rect.r2 >= MAX_ROWS || rect.c2 >= MAX_COLS {
                    return Err(bad());
                }
                return Ok(Rng { sheet: r.sheet, areas: vec![rect], by: r.by });
            }
            let i = one.to_i32()? as i64 - 1;
            let base = if r.by == By::Cols { f.c1 } else { f.r1 } as i64 + i;
            if base < 0 {
                return Err(RtError::new(1004));
            }
            return self.range_item(&Rng { areas: vec![f], ..(**r).clone() }, if i < 0 { return Err(RtError::new(1004)) } else { i as u64 });
        }
        let (row, col) = match two {
            Some(c) => {
                let col = match &c {
                    Value::Str(s) if s.parse::<f64>().is_err() => col_index(&s.replace('$', "")).ok_or_else(|| RtError::new(1004))? as i64,
                    c => c.to_i32()? as i64 - 1,
                };
                (one.to_i32()? as i64 - 1, col)
            }
            None => {
                let i = one.to_whole(i32::MIN as i64, i64::MAX)? - 1;
                let w = f.cols() as i64;
                (i.div_euclid(w), i.rem_euclid(w))
            }
        };
        let (row, col) = (f.r1 as i64 + row, f.c1 as i64 + col);
        if row < 0 || col < 0 || row >= MAX_ROWS as i64 || col >= MAX_COLS as i64 {
            return Err(RtError::new(1004));
        }
        Ok(Rng { sheet: r.sheet, areas: vec![Rect::cell(row as u32, col as u32)], by: By::Cells })
    }

    fn read_grid(&mut self, r: &Rng, raw: bool) -> Run<Value> {
        let si = self.si(r.sheet)?;
        let f = r.first();
        if f.area() == 1 {
            return Ok(self.cell_value(si, f.r1, f.c1, raw));
        }
        if f.area() > MAX_CELLS {
            return Err(too_many());
        }
        self.settle();
        Ok(Value::Array(Rc::new(Array::grid(f.rows() as usize, f.cols() as usize, |i, j| self.cell_value(si, f.r1 + i as u32, f.c1 + j as u32, raw)))))
    }

    /// Something of one cell; of several the same, or Null.
    fn same_cell(&self, r: &Rng, f: &dyn Fn(&Sheet, u32, u32) -> Value) -> Run<Value> {
        let sheet = &self.wb.doc.sheets[self.si(r.sheet)?];
        let mut seen: Option<Value> = None;
        for a in &r.areas {
            let a = ops::clip_to_used(sheet, *a);
            for row in a.r1..=a.r2 {
                for c in a.c1..=a.c2 {
                    let v = f(sheet, row, c);
                    match &seen {
                        None => seen = Some(v),
                        Some(s) if format!("{s:?}") != format!("{v:?}") => return Ok(Value::Null),
                        _ => {}
                    }
                }
            }
        }
        Ok(seen.unwrap_or(Value::Null))
    }

    fn formula_text(&self, si: usize, r: u32, c: u32, r1c1: bool) -> Value {
        let Some(cell) = self.wb.doc.sheets[si].get(r, c) else { return Value::str("") };
        if cell.formula.is_some() {
            return Value::str(&if r1c1 { refs::to_r1c1(&cell.input, r, c) } else { cell.input.clone() });
        }
        match &cell.value {
            Cell::Str(s) => Value::str(s),
            Cell::Num(n) => Value::str(&sheetcore::value::num_text(*n)),
            v => Value::str(&v.plain_text()),
        }
    }

    /// Writes one value, or an array, into every area.
    fn write_values(&mut self, r: &Rc<Rng>, v: Value, formula: Option<bool>) -> Run<()> {
        self.guard()?;
        let si = self.si(r.sheet)?;
        // Objects give their value.
        let v = match v {
            Value::Object(_) => self.plain(v)?,
            v => v,
        };
        for a in r.areas.clone() {
            let empty = matches!(&v, Value::Empty) || matches!(&v, Value::Str(s) if s.is_empty());
            let a = if empty { ops::clip_to_used(&self.wb.doc.sheets[si], a) } else { a };
            if a.area() > MAX_CELLS {
                return Err(too_many());
            }
            if let Value::Array(x) = &v {
                let (rows, cols) = x.shape();
                for i in 0..a.rows() {
                    for j in 0..a.cols() {
                        // One row or column of values repeats; beyond the array is #N/A.
                        let item = x.at(if rows == 1 { 0 } else { i as usize }, if cols == 1 { 0 } else { j as usize });
                        let t = match item {
                            Some(v) => {
                                let t = self.input_of(&v.clone())?;
                                self.formula_for(t, formula, (a.r1 + i, a.c1 + j), (a.r1 + i, a.c1 + j))
                            }
                            None => "#N/A".into(),
                        };
                        self.write_cell(si, a.r1 + i, a.c1 + j, &t)?;
                    }
                }
                continue;
            }
            let t = self.input_of(&v)?;
            let fixed = !t.starts_with('=');
            for i in a.r1..=a.r2 {
                for j in a.c1..=a.c2 {
                    if fixed {
                        self.write_cell(si, i, j, &t)?;
                    } else {
                        let f = self.formula_for(t.clone(), formula.or(Some(false)), (a.r1, a.c1), (i, j));
                        self.write_cell(si, i, j, &f)?;
                    }
                }
            }
        }
        self.changed(r);
        Ok(())
    }

    /// A formula as typed into the cell `to`; `Some(true)`: it is written in R1C1.
    fn formula_for(&self, t: String, r1c1: Option<bool>, from: (u32, u32), to: (u32, u32)) -> String {
        if !t.starts_with('=') {
            return t;
        }
        match r1c1 {
            Some(true) => refs::from_r1c1(&t, to.0, to.1),
            _ => refs::moved_formula(&t, from, to),
        }
    }

    /// Copies onto `target`; a block that fits several times is repeated.
    pub(super) fn paste(&mut self, target: &Rc<Rng>, what: &str, transpose: bool, skip: bool, from: Option<(Rc<Rng>, bool)>) -> Run<()> {
        let (src, cut) = match from.or_else(|| self.copied.clone()) {
            Some(x) => x,
            None => return Err(RtError::say(1004, "There is nothing to paste.", "붙여 넣을 내용이 없습니다.")),
        };
        let (s1, s2) = (self.si(src.sheet)?, self.si(target.sheet)?);
        let f = src.first();
        for t in &target.areas {
            let (h, w) = if transpose { (f.cols(), f.rows()) } else { (f.rows(), f.cols()) };
            let fits = |n: u32, k: u32| if !cut && n >= k && n.is_multiple_of(k) { n / k } else { 1 };
            let (n, m) = (fits(t.rows(), h), fits(t.cols(), w));
            if n as u64 * m as u64 * f.area() > MAX_CELLS && !whole_rows(&f) && !whole_cols(&f) {
                return Err(too_many());
            }
            // Whole rows and columns are copied once.
            let (n, m) = if whole_rows(&f) || whole_cols(&f) { (if whole_rows(&f) { n } else { 1 }, if whole_cols(&f) { m } else { 1 }) } else { (n, m) };
            for i in 0..n {
                for j in 0..m {
                    self.op(json!({ "op": "copy", "sheet": s1, "from": rect_json(&f), "toSheet": s2, "to": { "r": t.r1 + i * h, "c": t.c1 + j * w }, "what": what, "transpose": transpose, "cut": cut, "skipBlanks": skip }))?;
                }
            }
        }
        if cut {
            self.copied = None;
        }
        self.changed(target);
        Ok(())
    }

    /// The end of a block from a cell, as Ctrl+arrow finds it.
    fn end_of(&mut self, si: usize, r: u32, c: u32, dir: i32) -> Run<(u32, u32)> {
        self.settle();
        let sheet = &self.wb.doc.sheets[si];
        let full = |r: u32, c: u32| sheet.get(r, c).is_some_and(|x| x.has_content());
        let vertical = matches!(dir, -4162 | 3 | -4121 | 4);
        let up = match dir {
            -4162 | 3 | -4159 | 1 => true,
            -4121 | 4 | -4161 | 2 => false,
            _ => return Err(RtError::new(1004)),
        };
        // The filled lines along the way, in order.
        let has = |cell: &sheetcore::model::Cell| cell.has_content();
        let mut line: Box<dyn Iterator<Item = u32> + '_> = match (vertical, up) {
            (true, true) => Box::new(sheet.cells.range(..(r, 0)).rev().filter(move |((_, y), x)| *y == c && has(x)).map(|((x, _), _)| *x)),
            (true, false) => Box::new(sheet.cells.range((r + 1, 0)..).filter(move |((_, y), x)| *y == c && has(x)).map(|((x, _), _)| *x)),
            (false, true) => Box::new(sheet.cells.range((r, 0)..(r, c)).rev().filter(move |(_, x)| has(x)).map(|((_, y), _)| *y)),
            (false, false) => Box::new(sheet.cells.range((r, c + 1)..=(r, MAX_COLS)).filter(move |(_, x)| has(x)).map(|((_, y), _)| *y)),
        };
        let here = if vertical { r } else { c };
        let edge = match (up, vertical) {
            (true, _) => 0,
            (_, true) => MAX_ROWS - 1,
            _ => MAX_COLS - 1,
        };
        let step = |x: u32| if up { x.checked_sub(1) } else { Some(x + 1) };
        let mut to = match line.next() {
            None => edge,
            Some(first) if !full(r, c) || step(here) != Some(first) => first,
            Some(first) => {
                let mut last = first;
                for x in line {
                    if step(last) != Some(x) {
                        break;
                    }
                    last = x;
                }
                last
            }
        };
        if here == edge {
            to = edge;
        }
        Ok(if vertical { (to, c) } else { (r, to) })
    }

    /// The block of filled cells around a cell.
    pub(super) fn region(&mut self, si: usize, r: u32, c: u32) -> Rect {
        self.settle();
        let sheet = &self.wb.doc.sheets[si];
        let mut b = Rect::cell(r, c);
        loop {
            let around = Rect::new(b.r1.saturating_sub(1), b.c1.saturating_sub(1), (b.r2 + 1).min(MAX_ROWS - 1), (b.c2 + 1).min(MAX_COLS - 1));
            let mut grown = b;
            for (x, y, cell) in sheet.cells_in(around) {
                if cell.has_content() {
                    grown = Rect::new(grown.r1.min(x), grown.c1.min(y), grown.r2.max(x), grown.c2.max(y));
                }
            }
            if grown == b {
                return b;
            }
            b = grown;
        }
    }

    fn special_cells(&mut self, r: &Rc<Rng>, a: &Args) -> Run<Outcome> {
        self.settle();
        let kind = a.need(0, "type")?.to_i32()?;
        let wanted = a.int(1, "value")?.unwrap_or(23);
        let si = self.si(r.sheet)?;
        let used = self.used(si);
        if kind == 11 {
            return Ok(Outcome::Done(self.cell_at(r.sheet, used.r2, used.c2)));
        }
        // One cell means the whole sheet.
        let areas = if r.one() { vec![used] } else { r.areas.clone() };
        let sheet = &self.wb.doc.sheets[si];
        let of_kind = |v: &Cell| {
            wanted
                & match v {
                    Cell::Num(_) => 1,
                    Cell::Str(_) => 2,
                    Cell::Bool(_) => 4,
                    Cell::Err(_) => 16,
                    Cell::Empty => 0,
                }
                != 0
        };
        let fits = |x: u32, y: u32| -> bool {
            let cell = sheet.get(x, y);
            match kind {
                2 => cell.is_some_and(|k| k.formula.is_none() && !k.input.is_empty() && of_kind(&k.value)),
                -4123 => cell.is_some_and(|k| k.formula.is_some() && of_kind(&k.value)),
                4 => cell.is_none_or(|k| !k.has_content()),
                12 => !sheet.hidden_rows.contains(&x) && !sheet.filtered_rows.contains(&x) && !sheet.hidden_cols.contains(&y),
                -4144 => cell.is_some_and(|k| k.note.is_some()),
                -4172 | -4173 => sheet.conditional.iter().any(|v| v.range.contains(x, y)),
                -4174 | -4175 => sheet.validation.iter().any(|v| v.range.contains(x, y)),
                _ => false,
            }
        };
        let mut out: Vec<Rect> = Vec::new();
        for area in areas {
            // Blank cells count inside the used area only.
            let Some(area) = refs::intersect(&area, &used) else { continue };
            for x in area.r1..=area.r2 {
                let mut y = area.c1;
                while y <= area.c2 {
                    if !fits(x, y) {
                        y += 1;
                        continue;
                    }
                    let from = y;
                    while y < area.c2 && fits(x, y + 1) {
                        y += 1;
                    }
                    // A run under the same run above joins it.
                    match out.iter_mut().rev().find(|o| o.c1 == from && o.c2 == y && o.r2 + 1 == x) {
                        Some(o) => o.r2 = x,
                        None => out.push(Rect::new(x, from, x, y)),
                    }
                    y += 1;
                }
            }
        }
        if out.is_empty() {
            return Err(RtError::say(1004, "No cells were found.", "해당되는 셀이 없습니다."));
        }
        give(Node::Range(Rc::new(Rng { sheet: r.sheet, areas: out, by: By::Cells })))
    }

    pub(super) fn insert_delete(&mut self, r: &Rc<Rng>, insert: bool, a: &Args) -> Run<()> {
        let si = self.si(r.sheet)?;
        let shift = a.int(0, "shift")?;
        // From the last area up, so the others stay where they are.
        let mut areas = r.areas.clone();
        areas.sort_by_key(|x| std::cmp::Reverse((x.r1, x.c1)));
        for x in areas {
            let op = if whole_rows(&x) {
                json!({ "op": if insert { "insertRows" } else { "deleteRows" }, "sheet": si, "at": x.r1, "count": x.rows() })
            } else if whole_cols(&x) {
                json!({ "op": if insert { "insertCols" } else { "deleteCols" }, "sheet": si, "at": x.c1, "count": x.cols() })
            } else {
                let sideways = match shift {
                    Some(-4161 | -4159) => true,
                    Some(_) => false,
                    None => x.rows() > x.cols(),
                };
                json!({ "op": if insert { "insertCells" } else { "deleteCells" }, "sheet": si, "range": rect_json(&x), "shift": match (insert, sideways) { (true, true) => "right", (true, false) => "down", (false, true) => "left", _ => "up" } })
            };
            self.op(op)?;
        }
        // Insert right after Copy puts the copied cells in.
        if insert && self.copied.is_some() {
            self.paste(r, "all", false, false, None)?;
        }
        self.changed(r);
        Ok(())
    }

    pub(super) fn clear(&mut self, r: &Rc<Rng>, what: &str) -> Run<()> {
        let si = self.si(r.sheet)?;
        self.op(json!({ "op": "clear", "sheet": si, "ranges": r.ranges(), "what": what }))?;
        if matches!(what, "all" | "contents") {
            self.changed(r);
        }
        Ok(())
    }

    fn lines(&self, r: &Rng, rows: bool) -> Vec<u32> {
        let mut out: Vec<u32> = r.areas.iter().flat_map(|a| if rows { a.r1..=a.r2 } else { a.c1..=a.c2 }).take(MAX_COLS as usize * 4).collect();
        out.dedup();
        out
    }

    pub(super) fn range_call(&mut self, r: &Rc<Rng>, name: &str, a: Args, access: Access) -> Run<Outcome> {
        let f = r.first();
        let si = self.si(r.sheet)?;
        let make = |areas: Vec<Rect>, by: By| give(Node::Range(Rc::new(Rng { sheet: r.sheet, areas, by })));
        match name {
            "" if !a.is_empty() => {
                let x = self.pick(r, &a)?;
                give(Node::Range(Rc::new(x)))
            }
            "item" => {
                let x = self.pick(r, &a)?;
                give(Node::Range(Rc::new(x)))
            }
            "cells" => {
                let all = Rc::new(Rng { by: By::Cells, ..(**r).clone() });
                if a.is_empty() {
                    return give(Node::Range(all));
                }
                let x = self.pick(&all, &a)?;
                give(Node::Range(Rc::new(x)))
            }
            "rows" | "columns" => {
                let all = Rc::new(Rng { by: if name == "rows" { By::Rows } else { By::Cols }, ..(**r).clone() });
                if a.is_empty() {
                    return give(Node::Range(all));
                }
                let x = self.pick(&all, &a)?;
                give(Node::Range(Rc::new(x)))
            }
            // `Value2(1, 2)`: an item of the values.
            "value" | "value2" if a.get(1, "column").is_some() => {
                let (row, col) = (a.need(0, "row")?.to_i32()?, a.need(1, "column")?.to_i32()?);
                match self.read_grid(r, name == "value2")? {
                    Value::Array(x) if row > 0 && col > 0 => done(x.at(row as usize - 1, col as usize - 1).cloned().ok_or_else(|| RtError::new(9))?),
                    Value::Array(_) => Err(RtError::new(9)),
                    _ => Err(RtError::new(13)),
                }
            }
            "" | "value" => done(self.read_grid(r, false)?),
            "value2" => done(self.read_grid(r, true)?),
            "text" => {
                self.settle();
                let wb = &self.wb;
                done(self.same_cell(r, &|_, x, y| Value::str(&sheetcore::value::display_text(&wb.display(si, x, y))))?)
            }
            "formula" | "formulalocal" | "formular1c1" | "formular1c1local" | "formulaarray" | "formula2" | "formula2r1c1" => {
                let rc = name.contains("r1c1");
                if f.area() == 1 || name == "formulaarray" {
                    return done(self.formula_text(si, f.r1, f.c1, rc));
                }
                if f.area() > MAX_CELLS {
                    return Err(too_many());
                }
                done(Value::Array(Rc::new(Array::grid(f.rows() as usize, f.cols() as usize, |i, j| self.formula_text(si, f.r1 + i as u32, f.c1 + j as u32, rc)))))
            }
            "hasformula" => done(self.same_cell(r, &|s, x, y| Value::Bool(s.get(x, y).is_some_and(|c| c.formula.is_some())))?),
            "hasarray" | "hasspill" => boolean(self.wb.doc.sheets[si].get(f.r1, f.c1).is_some_and(|c| c.spill_size.is_some() || c.spill_from.is_some())),
            "currentarray" | "spillingtorange" => {
                let c = self.wb.doc.sheets[si].get(f.r1, f.c1);
                let at = c.and_then(|c| c.spill_from).unwrap_or((f.r1, f.c1));
                let (h, w) = self.wb.doc.sheets[si].get(at.0, at.1).and_then(|c| c.spill_size).ok_or_else(|| RtError::new(1004))?;
                make(vec![Rect::new(at.0, at.1, at.0 + h - 1, at.1 + w - 1)], By::Cells)
            }
            "count" | "countlarge" => {
                let n = self.range_count(r) as i64;
                if name == "count" && n > i32::MAX as i64 {
                    return Err(RtError::new(6));
                }
                long(n)
            }
            "row" => long(f.r1 as i64 + 1),
            "column" => long(f.c1 as i64 + 1),
            "address" | "addresslocal" => {
                let a = self.plain_args(&a)?;
                let (ra, ca) = (a.flag(0, "rowabsolute")?.unwrap_or(true), a.flag(1, "columnabsolute")?.unwrap_or(true));
                let rc = a.int(2, "referencestyle")? == Some(-4150);
                let mut pre = String::new();
                if a.flag(3, "external")?.unwrap_or(false) {
                    let p = self.sheet_prefix(r.sheet)?;
                    let quoted = p.starts_with('\'') || self.book_name.contains(' ');
                    let p = p.trim_end_matches('!').trim_matches('\'').to_string();
                    pre = if quoted { format!("'[{}]{p}'!", self.book_name) } else { format!("[{}]{p}!", self.book_name) };
                }
                let t: Vec<String> = r.areas.iter().map(|x| refs::address(x, ra, ca, rc, (0, 0))).collect();
                text(&format!("{pre}{}", t.join(",")))
            }
            "parent" | "worksheet" => give(Node::Sheet(r.sheet)),
            "areas" => self.or_item(Node::Areas(r.clone()), a),
            "range" => {
                let one = a.need(0, "cell1")?;
                let x = self.range_arg(r.sheet, one.clone())?;
                // Addresses count from this range's corner; a Range is where it is.
                let shift = |x: Rect| Rect::new((x.r1 + f.r1).min(MAX_ROWS - 1), (x.c1 + f.c1).min(MAX_COLS - 1), (x.r2 + f.r1).min(MAX_ROWS - 1), (x.c2 + f.c1).min(MAX_COLS - 1));
                let x: Vec<Rect> = if one.is_object() { x.areas } else { x.areas.into_iter().map(shift).collect() };
                match a.get(1, "cell2") {
                    Some(two) => {
                        let y = self.range_arg(r.sheet, two.clone())?.first();
                        let y = if two.is_object() { y } else { shift(y) };
                        let x = x[0];
                        make(vec![Rect::new(x.r1.min(y.r1), x.c1.min(y.c1), x.r2.max(y.r2), x.c2.max(y.c2))], By::Cells)
                    }
                    None => make(x, By::Cells),
                }
            }
            "offset" => {
                let a = self.plain_args(&a)?;
                let (dr, dc) = (a.int(0, "rowoffset")?.unwrap_or(0), a.int(1, "columnoffset")?.unwrap_or(0));
                let mut out = Vec::new();
                for x in &r.areas {
                    let (r1, c1, r2, c2) = (x.r1 as i64 + dr, x.c1 as i64 + dc, x.r2 as i64 + dr, x.c2 as i64 + dc);
                    if r1 < 0 || c1 < 0 || r2 >= MAX_ROWS as i64 || c2 >= MAX_COLS as i64 {
                        return Err(RtError::new(1004));
                    }
                    out.push(Rect::new(r1 as u32, c1 as u32, r2 as u32, c2 as u32));
                }
                make(out, r.by)
            }
            "resize" => {
                let a = self.plain_args(&a)?;
                let h = a.int(0, "rowsize")?.unwrap_or(f.rows() as i64);
                let w = a.int(1, "columnsize")?.unwrap_or(f.cols() as i64);
                if h < 1 || w < 1 || f.r1 as i64 + h > MAX_ROWS as i64 || f.c1 as i64 + w > MAX_COLS as i64 {
                    return Err(RtError::new(1004));
                }
                make(vec![Rect::new(f.r1, f.c1, f.r1 + h as u32 - 1, f.c1 + w as u32 - 1)], By::Cells)
            }
            "end" => {
                let (x, y) = self.end_of(si, f.r1, f.c1, a.need(0, "direction")?.to_i32()?)?;
                make(vec![Rect::cell(x, y)], By::Cells)
            }
            "currentregion" => {
                let b = self.region(si, f.r1, f.c1);
                make(vec![b], By::Cells)
            }
            "entirerow" => make(r.areas.iter().map(|x| Rect::new(x.r1, 0, x.r2, MAX_COLS - 1)).collect(), By::Rows),
            "entirecolumn" => make(r.areas.iter().map(|x| Rect::new(0, x.c1, MAX_ROWS - 1, x.c2)).collect(), By::Cols),
            "next" | "previous" => {
                let c = f.c1 as i64 + if name == "next" { 1 } else { -1 };
                if c < 0 || c >= MAX_COLS as i64 {
                    return Err(RtError::new(1004));
                }
                make(vec![Rect::cell(f.r1, c as u32)], By::Cells)
            }
            "mergecells" => {
                let merges = &self.wb.doc.sheets[si].merges;
                let all = r.areas.iter().all(|x| merges.iter().any(|m| m.contains_rect(x)));
                let any = r.areas.iter().any(|x| merges.iter().any(|m| m.intersects(x)));
                done(if all { Value::Bool(true) } else if any { Value::Null } else { Value::Bool(false) })
            }
            "mergearea" => {
                let m = self.wb.doc.sheets[si].merge_at(f.r1, f.c1).unwrap_or(Rect::cell(f.r1, f.c1));
                make(vec![m], By::Cells)
            }
            "merge" | "unmerge" => {
                let across = a.flag(0, "across")?.unwrap_or(false);
                for x in &r.areas {
                    self.op(if name == "merge" { json!({ "op": "merge", "sheet": si, "range": rect_json(x), "mode": if across { "across" } else { "merge" } }) } else { json!({ "op": "unmerge", "sheet": si, "range": rect_json(x), "ranges": [rect_json(x)] }) })?;
                }
                yes()
            }
            "select" => {
                self.guard()?;
                self.select_range(r, None)?;
                yes()
            }
            "activate" => {
                self.guard()?;
                // A cell inside the selection only becomes the active one.
                let inside = self.selection.sheet == r.sheet && self.active_uid() == r.sheet && self.selection.areas.iter().any(|x| x.contains(f.r1, f.c1)) && r.one();
                if inside {
                    self.active_cell = (f.r1, f.c1);
                    self.moved = true;
                } else {
                    self.select_range(r, None)?;
                }
                yes()
            }
            "show" => nothing(),
            "copy" | "cut" => {
                let cut = name == "cut";
                match a.get(0, "destination") {
                    Some(d) => {
                        let d = Rc::new(self.range_arg(r.sheet, d)?);
                        self.paste(&d, "all", false, false, Some((r.clone(), cut)))?;
                    }
                    None => {
                        self.guard()?;
                        self.copied = Some((r.clone(), cut));
                        self.objects = None;
                    }
                }
                yes()
            }
            "copypicture" => self.copy_picture(r.sheet, "", Some(r)),
            "pastespecial" => {
                self.paste_special(r, &a)?;
                yes()
            }
            "insert" | "delete" => {
                self.insert_delete(r, name == "insert", &a)?;
                yes()
            }
            "clear" => {
                self.clear(r, "all")?;
                yes()
            }
            "clearcontents" => {
                self.clear(r, "contents")?;
                yes()
            }
            "clearformats" => {
                self.clear(r, "formats")?;
                self.remove_rules(si, r)?;
                yes()
            }
            "clearcomments" | "clearnotes" => {
                self.clear(r, "comments")?;
                yes()
            }
            "clearhyperlinks" => {
                self.clear(r, "links")?;
                yes()
            }
            "clearoutline" => {
                self.op(json!({ "op": "clearOutline", "sheet": si }))?;
                yes()
            }
            "filldown" | "fillright" | "fillup" | "fillleft" => {
                for x in &r.areas {
                    let (from, to) = match name {
                        "filldown" => (Rect::new(x.r1, x.c1, x.r1, x.c2), Rect::new((x.r1 + 1).min(x.r2), x.c1, x.r2, x.c2)),
                        "fillup" => (Rect::new(x.r2, x.c1, x.r2, x.c2), Rect::new(x.r1, x.c1, x.r2.saturating_sub(1).max(x.r1), x.c2)),
                        "fillright" => (Rect::new(x.r1, x.c1, x.r2, x.c1), Rect::new(x.r1, (x.c1 + 1).min(x.c2), x.r2, x.c2)),
                        _ => (Rect::new(x.r1, x.c2, x.r2, x.c2), Rect::new(x.r1, x.c1, x.r2, x.c2.saturating_sub(1).max(x.c1))),
                    };
                    let (from, to) = (Rc::new(Rng { sheet: r.sheet, areas: vec![from], by: By::Cells }), Rc::new(Rng { sheet: r.sheet, areas: vec![to], by: By::Cells }));
                    if from != to {
                        self.paste(&to, "all", false, false, Some((from, false)))?;
                    }
                }
                yes()
            }
            "autofill" => {
                let to = a.need(0, "destination")?;
                let to = self.range_arg(r.sheet, to)?;
                match a.int(1, "type")?.unwrap_or(0) {
                    k @ (1 | 3 | 4) => {
                        let what = match k {
                            3 => "formats",
                            4 => "noBorders",
                            _ => "all",
                        };
                        let t = to.first();
                        // Only whole repeats are copied, the rest one by one.
                        for i in 0..t.rows() {
                            for j in 0..t.cols() {
                                let (x, y) = (t.r1 + i, t.c1 + j);
                                if !f.contains(x, y) {
                                    let cell = Rng { sheet: r.sheet, areas: vec![Rect::cell(f.r1 + i % f.rows(), f.c1 + j % f.cols())], by: By::Cells };
                                    self.paste(&Rc::new(Rng { sheet: r.sheet, areas: vec![Rect::cell(x, y)], by: By::Cells }), what, false, false, Some((Rc::new(cell), false)))?;
                                }
                            }
                        }
                    }
                    k @ 5..=10 => {
                        let unit = match k {
                            6 => "weekday",
                            7 => "month",
                            8 => "year",
                            _ => "day",
                        };
                        if k >= 9 {
                            self.op(json!({ "op": "fill", "sheet": si, "from": rect_json(&f), "to": rect_json(&to.first()) }))?;
                        } else {
                            self.op(json!({ "op": "fillSeries", "sheet": si, "range": rect_json(&to.first()), "series": if to.first().rows() > f.rows() { "columns" } else { "rows" }, "type": "date", "unit": unit, "step": 1 }))?;
                        }
                    }
                    _ => self.op(json!({ "op": "fill", "sheet": si, "from": rect_json(&f), "to": rect_json(&to.first()) }))?,
                }
                self.changed(&Rc::new(to));
                yes()
            }
            "dataseries" => {
                let a = self.plain_args(&a)?;
                let cols = a.int(0, "rowcol")?.map_or(f.rows() >= f.cols(), |n| n == 2);
                let kind = match a.int(1, "type")? {
                    Some(2) => "growth",
                    Some(3) => "date",
                    Some(4) => "autofill",
                    _ => "linear",
                };
                let unit = ["day", "day", "weekday", "month", "year"][a.int(2, "date")?.unwrap_or(1).clamp(0, 4) as usize];
                self.op(json!({ "op": "fillSeries", "sheet": si, "range": rect_json(&f), "series": if cols { "columns" } else { "rows" }, "type": kind, "unit": unit, "step": a.num(3, "step")?.unwrap_or(1.0), "stop": a.num(4, "stop")?, "trend": a.flag(5, "trend")?.unwrap_or(false) }))?;
                yes()
            }
            "flashfill" => {
                self.op(json!({ "op": "flashFill", "sheet": si, "r": f.r1, "c": f.c1, "range": rect_json(&f) }))?;
                yes()
            }
            "autofit" => {
                let mut op = json!({ "op": "autoFit", "sheet": si });
                let rows = r.by == By::Rows || (r.by == By::Cells && whole_rows(&f) && !whole_cols(&f));
                let mut lines = self.lines(r, rows);
                let used = self.used(si);
                lines.retain(|x| *x <= if rows { used.r2 } else { used.c2 });
                op[if rows { "rows" } else { "cols" }] = json!(lines);
                self.op(op)?;
                yes()
            }
            "rowheight" => {
                let s = &self.wb.doc.sheets[si];
                done(self.same_line(r, true, &|x| if s.hidden_rows.contains(&x) { 0.0 } else { s.row_height(x) * 0.75 }))
            }
            "columnwidth" => {
                let s = &self.wb.doc.sheets[si];
                done(self.same_line(r, false, &|x| if s.hidden_cols.contains(&x) { 0.0 } else { width_chars(s.col_width(x)) }))
            }
            "hidden" => {
                let s = &self.wb.doc.sheets[si];
                let rows = r.by == By::Rows || (whole_rows(&f) && !whole_cols(&f));
                let v = self.same_line(r, rows, &|x| f64::from(if rows { s.hidden_rows.contains(&x) || s.filtered_rows.contains(&x) } else { s.hidden_cols.contains(&x) }));
                done(if let Value::Double(n) = v { Value::Bool(n != 0.0) } else { v })
            }
            "left" | "top" | "width" | "height" => {
                let (x, y, w, h) = self.box_of(si, &f);
                double(match name {
                    "left" => x,
                    "top" => y,
                    "width" => w,
                    _ => h,
                })
            }
            "outlinelevel" => {
                let s = &self.wb.doc.sheets[si];
                long(1 + if r.by == By::Cols || whole_cols(&f) { s.col_levels.get(&f.c1) } else { s.row_levels.get(&f.r1) }.copied().unwrap_or(0) as i64)
            }
            "group" | "ungroup" => {
                let cols = r.by == By::Cols || whole_cols(&f);
                self.op(json!({ "op": name, "sheet": si, "axis": if cols { "cols" } else { "rows" }, "from": if cols { f.c1 } else { f.r1 }, "to": if cols { f.c2 } else { f.r2 } }))?;
                yes()
            }
            "find" | "findnext" | "findprevious" => self.range_find(r, name, &a),
            "replace" => self.range_replace(r, &a),
            "sort" => {
                self.range_sort(r, &a)?;
                yes()
            }
            "autofilter" => {
                self.auto_filter(r, &a)?;
                yes()
            }
            "advancedfilter" => {
                let copy = a.need(0, "action")?.to_i32()? == 2;
                let mut op = json!({ "op": "advancedFilter", "sheet": si, "range": rect_json(&f), "unique": a.flag(3, "unique")?.unwrap_or(false) });
                for (i, k, n) in [(1, "criteriarange", "criteria"), (2, "copytorange", "copyTo")] {
                    if let Some(v) = a.get(i, k) {
                        let x = self.range_arg(r.sheet, v)?;
                        if n == "criteria" || copy {
                            op[n] = json!(self.full_ref(&x)?);
                        }
                    }
                }
                self.op(op)?;
                yes()
            }
            "goalseek" => {
                self.guard()?;
                self.settle();
                let goal = a.need(0, "goal")?.to_f64()?;
                let cell = a.need(1, "changingcell")?;
                let x = self.range_arg(r.sheet, cell)?;
                let to = x.first();
                if x.sheet != r.sheet {
                    return Err(RtError::new(1004));
                }
                let s = sheetcore::whatif::goal_seek(&self.wb, si, (f.r1, f.c1), goal, (to.r1, to.c1)).map_err(|e| op_error(&e))?;
                if s.ok {
                    self.write_cell(si, to.r1, to.c1, &s.value.to_string())?;
                }
                boolean(s.ok)
            }
            "removeduplicates" => {
                let cols: Vec<u32> = match a.get(0, "columns") {
                    Some(Value::Array(x)) => x.data.iter().map(|v| v.to_i32().map(|n| f.c1 + n.max(1) as u32 - 1)).collect::<Run<_>>()?,
                    Some(v) => vec![f.c1 + v.to_i32()?.max(1) as u32 - 1],
                    None => Vec::new(),
                };
                let header = match a.int(1, "header")?.unwrap_or(2) {
                    1 => true,
                    0 => self.looks_like_header(si, &f),
                    _ => false,
                };
                self.op(json!({ "op": "removeDuplicates", "sheet": si, "range": rect_json(&f), "cols": cols, "header": header }))?;
                self.changed(r);
                nothing()
            }
            "texttocolumns" => {
                self.text_to_columns(r, &a)?;
                yes()
            }
            "subtotal" => {
                let cols: Vec<u32> = match a.get(2, "totallist") {
                    Some(Value::Array(x)) => x.data.iter().map(|v| v.to_i32().map(|n| f.c1 + n.max(1) as u32 - 1)).collect::<Run<_>>()?,
                    Some(v) => vec![f.c1 + v.to_i32()?.max(1) as u32 - 1],
                    None => return Err(RtError::new(449)),
                };
                let func = match a.need(1, "function")?.to_i32()? {
                    -4112 => "count",
                    -4106 => "average",
                    -4136 => "max",
                    -4139 => "min",
                    -4149 => "product",
                    _ => "sum",
                };
                let by = f.c1 + a.need(0, "groupby")?.to_i32()?.max(1) as u32 - 1;
                self.op(json!({ "op": "subtotal", "sheet": si, "range": rect_json(&f), "groupBy": by, "func": func, "cols": cols, "replace": a.flag(3, "replace")?.unwrap_or(true), "pageBreaks": a.flag(4, "pagebreaks")?.unwrap_or(false), "summaryBelow": a.int(5, "summarybelowdata")?.unwrap_or(1) == 1 }))?;
                yes()
            }
            "removesubtotal" => {
                self.op(json!({ "op": "removeSubtotals", "sheet": si, "range": rect_json(&f) }))?;
                yes()
            }
            "specialcells" => self.special_cells(r, &a),
            "precedents" | "directprecedents" | "dependents" | "directdependents" => self.related(r, name),
            "comment" | "commentthreaded" => done(if self.wb.doc.sheets[si].get(f.r1, f.c1).is_some_and(|c| c.note.is_some()) { wrap(Node::Comment(r.sheet, f.r1, f.c1)) } else { Value::Object(None) }),
            "addcomment" | "addcommentthreaded" => {
                if self.wb.doc.sheets[si].get(f.r1, f.c1).is_some_and(|c| c.note.is_some()) {
                    return Err(RtError::new(1004));
                }
                let t = a.get(0, "text").map(|v| v.to_text()).transpose()?.map_or(String::new(), |t| t.to_string());
                self.put_note(si, f.r1, f.c1, Some(&t))?;
                give(Node::Comment(r.sheet, f.r1, f.c1))
            }
            "notetext" => {
                if let Some(t) = a.text(0, "text")? {
                    self.put_note(si, f.r1, f.c1, Some(&t))?;
                }
                text(&self.wb.doc.sheets[si].get(f.r1, f.c1).and_then(|c| c.note.as_ref()).map_or(String::new(), |n| n.text.clone()))
            }
            "hyperlinks" => self.or_item(Node::Links(r.sheet, Some(r.clone())), a),
            "validation" => give(Node::Validation(r.clone())),
            "formatconditions" => self.or_item(Node::Conditions(r.clone()), a),
            "font" => give(Node::Font(r.clone())),
            "interior" => give(Node::Interior(r.clone())),
            "borders" => {
                if a.is_empty() {
                    give(Node::Borders(r.clone()))
                } else {
                    give(Node::Border(r.clone(), a.need(0, "index")?.to_i32()?))
                }
            }
            "characters" => {
                let s = a.int(0, "start")?.unwrap_or(1).max(1) as usize - 1;
                let n = a.int(1, "length")?.map_or(usize::MAX, |n| n.max(0) as usize);
                give(Node::Characters(r.clone(), s, n))
            }
            "borderaround" => {
                let weight = a.int(1, "weight")?;
                let style = format::border_style(a.int(0, "linestyle")?.unwrap_or(1), weight.unwrap_or(2));
                let color = match (a.int(3, "color")?, a.int(2, "colorindex")?) {
                    (Some(c), _) => Some(hex_color(c)),
                    (_, Some(i)) if i > 0 => Some(palette_hex(i)?),
                    _ => None,
                };
                self.op(json!({ "op": "border", "sheet": si, "ranges": r.ranges(), "preset": "outside", "style": style, "color": color }))?;
                yes()
            }
            "name" => {
                let t = self.full_ref(r)?;
                let found = self.wb.doc.names.iter().find(|n| n.refers.eq_ignore_ascii_case(&t)).map(|n| n.name.clone());
                give(Node::Name(found.ok_or_else(|| RtError::new(1004))?))
            }
            "listobject" => done(self.wb.doc.sheets[si].tables.iter().find(|t| t.range.contains(f.r1, f.c1)).map_or(Value::Object(None), |t| wrap(Node::Table(r.sheet, t.name.clone(), tables::TablePart::Table)))),
            "pivottable" => self.wb.doc.sheets[si].pivots.iter().find(|p| p.range.is_some_and(|x| x.contains(f.r1, f.c1))).map(|p| p.name.clone()).map_or(Err(RtError::new(1004)), |n| give(Node::Pivot(r.sheet, n, tables::PivotPart::Table))),
            "calculate" | "dirty" | "applynames" | "justify" | "autocomplete" | "showerrors" | "createnames" => {
                if name == "createnames" {
                    return self.create_names(r, &a);
                }
                if matches!(name, "applynames" | "justify" | "autocomplete") {
                    return Err(not_here(&format!("Range.{name}")));
                }
                self.settle();
                nothing()
            }
            "printout" | "printpreview" => self.ask(json!({ "kind": "print", "sheet": si }), Pending::Nothing),
            "exportasfixedformat" => self.ask(json!({ "kind": "pdf", "name": a.text(1, "filename")?, "sheet": si }), Pending::Nothing),
            "prefixcharacter" => text(if self.wb.doc.sheets[si].get(f.r1, f.c1).is_some_and(|c| c.input.starts_with('\'')) { "'" } else { "" }),
            "id" | "phonetic" => text(""),
            _ => {
                if let Some(v) = self.look_get(r, name)? {
                    return done(v);
                }
                let _ = access;
                Err(RtError::no_member("Range", name))
            }
        }
    }

    pub(super) fn put_note(&mut self, si: usize, r: u32, c: u32, t: Option<&str>) -> Run<()> {
        let author = self.wb.doc.sheets[si].get(r, c).and_then(|x| x.note.as_ref()).map_or_else(|| self.wb.doc.props.author.clone(), |n| n.author.clone());
        self.op(json!({ "op": "comment", "sheet": si, "r": r, "c": c, "note": t.map(|t| json!({ "author": author, "text": t })) }))
    }

    /// The box of cells in points from the sheet's corner.
    pub(super) fn box_of(&self, si: usize, f: &Rect) -> (f64, f64, f64, f64) {
        let s = &self.wb.doc.sheets[si];
        let col = |c: u32| if s.hidden_cols.contains(&c) { 0.0 } else { s.col_width(c) };
        let row = |r: u32| if s.hidden_rows.contains(&r) || s.filtered_rows.contains(&r) { 0.0 } else { s.row_height(r) };
        // Rows below the used area all have the default height.
        let span = |a: u32, b: u32| -> f64 {
            let last = s.row_heights.keys().next_back().copied().unwrap_or(0).max(s.hidden_rows.iter().next_back().copied().unwrap_or(0)).max(s.filtered_rows.iter().next_back().copied().unwrap_or(0)) + 1;
            (a..b.min(last.max(a))).map(row).sum::<f64>() + b.saturating_sub(last.max(a)) as f64 * s.default_row_height
        };
        let across = |a: u32, b: u32| (a..b).map(col).sum::<f64>() * 0.75;
        (across(0, f.c1), span(0, f.r1) * 0.75, across(f.c1, f.c2 + 1), span(f.r1, f.r2 + 1) * 0.75)
    }

    fn same_line(&self, r: &Rng, rows: bool, f: &dyn Fn(u32) -> f64) -> Value {
        let mut it = r.areas.iter().flat_map(|a| if rows { a.r1..=a.r2 } else { a.c1..=a.c2 }).take(MAX_COLS as usize * 2).map(f);
        let first = it.next().unwrap_or(0.0);
        if it.all(|x| x == first) {
            Value::Double(first)
        } else {
            Value::Null
        }
    }

    fn related(&mut self, r: &Rc<Rng>, name: &str) -> Run<Outcome> {
        self.settle();
        let si = self.si(r.sheet)?;
        let mut found: Vec<Rect> = Vec::new();
        let direct = name.starts_with("direct");
        let deps = name.ends_with("dependents");
        let mut next: Vec<Rect> = r.areas.clone();
        while let Some(x) = next.pop() {
            let mut new = Vec::new();
            if deps {
                for (&(a, b), cell) in &self.wb.doc.sheets[si].cells {
                    if let Some(e) = &cell.formula {
                        let mut p = Vec::new();
                        sheetcore::calc::precedents(&self.wb.doc, si, e, 0, &mut p);
                        if p.iter().any(|(s, y)| *s == si && y.intersects(&x)) {
                            new.push(Rect::cell(a, b));
                        }
                    }
                }
            } else {
                for (_, _, cell) in self.wb.doc.sheets[si].cells_in(x) {
                    if let Some(e) = &cell.formula {
                        let mut p = Vec::new();
                        sheetcore::calc::precedents(&self.wb.doc, si, e, 0, &mut p);
                        new.extend(p.into_iter().filter(|(s, _)| *s == si).map(|(_, y)| y));
                    }
                }
            }
            for y in new {
                if !found.contains(&y) {
                    found.push(y);
                    if !direct {
                        next.push(y);
                    }
                }
            }
        }
        if found.is_empty() {
            return Err(RtError::say(1004, "No cells were found.", "해당되는 셀이 없습니다."));
        }
        give(Node::Range(Rc::new(Rng { sheet: r.sheet, areas: found, by: By::Cells })))
    }

    /// CreateNames: names from the labels at the edges.
    fn create_names(&mut self, r: &Rc<Rng>, a: &Args) -> Run<Outcome> {
        let f = r.first();
        let si = self.si(r.sheet)?;
        let flags = [a.flag(0, "top")?.unwrap_or(false), a.flag(1, "left")?.unwrap_or(false), a.flag(2, "bottom")?.unwrap_or(false), a.flag(3, "right")?.unwrap_or(false)];
        let [top, left, bottom, right] = flags;
        let body = Rect::new(f.r1 + u32::from(top), f.c1 + u32::from(left), f.r2 - u32::from(bottom), f.c2 - u32::from(right));
        let mut names = Vec::new();
        for c in body.c1..=body.c2 {
            for (on, row) in [(top, f.r1), (bottom, f.r2)] {
                if on {
                    names.push(((row, c), Rect::new(body.r1, c, body.r2, c)));
                }
            }
        }
        for row in body.r1..=body.r2 {
            for (on, c) in [(left, f.c1), (right, f.c2)] {
                if on {
                    names.push(((row, c), Rect::new(row, body.c1, row, body.c2)));
                }
            }
        }
        let mut list = Vec::new();
        for ((x, y), rect) in names {
            let t: String = self.wb.display(si, x, y).trim().chars().map(|c| if c.is_alphanumeric() || c == '_' || c == '.' { c } else { '_' }).collect();
            if !t.is_empty() {
                let t = if t.starts_with(|c: char| c.is_ascii_digit()) { format!("_{t}") } else { t };
                list.push(json!({ "op": "name", "name": t, "ref": self.full_ref(&Rng { sheet: r.sheet, areas: vec![rect], by: By::Cells })? }));
            }
        }
        self.op_list(list)?;
        yes()
    }

    fn paste_special(&mut self, r: &Rc<Rng>, a: &Args) -> Run<()> {
        let kind = a.int(0, "paste")?.unwrap_or(-4104);
        let operation = a.int(1, "operation")?.unwrap_or(-4142);
        let skip = a.flag(2, "skipblanks")?.unwrap_or(false);
        let transpose = a.flag(3, "transpose")?.unwrap_or(false);
        if operation != -4142 {
            // Add, subtract, multiply or divide onto what is there.
            let Some((src, _)) = self.copied.clone() else { return Err(RtError::new(1004)) };
            let (s1, s2, f) = (self.si(src.sheet)?, self.si(r.sheet)?, src.first());
            let t = r.first();
            let (h, w) = (t.rows().max(if f.area() == 1 { 1 } else { f.rows() }), t.cols().max(if f.area() == 1 { 1 } else { f.cols() }));
            for i in 0..h {
                for j in 0..w {
                    let x = self.cell_value(s1, f.r1 + i % f.rows(), f.c1 + j % f.cols(), true);
                    if skip && matches!(x, Value::Empty) {
                        continue;
                    }
                    let y = self.cell_value(s2, t.r1 + i, t.c1 + j, true);
                    let (Ok(x), Ok(y)) = (x.to_f64(), y.to_f64()) else { continue };
                    let z = match operation {
                        2 => y + x,
                        3 => y - x,
                        4 => y * x,
                        _ if x == 0.0 => {
                            self.write_cell(s2, t.r1 + i, t.c1 + j, "#DIV/0!")?;
                            continue;
                        }
                        _ => y / x,
                    };
                    self.write_cell(s2, t.r1 + i, t.c1 + j, &num_input(z))?;
                }
            }
            self.changed(r);
            return Ok(());
        }
        let what = match kind {
            -4163 => "values",
            -4122 => "formats",
            -4123 => "formulas",
            7 => "noBorders",
            8 => "widths",
            11 | 12 => {
                self.paste(r, if kind == 11 { "formulas" } else { "values" }, transpose, skip, None)?;
                return self.paste_number_formats(r, transpose);
            }
            6 => {
                let Some((src, _)) = self.copied.clone() else { return Err(RtError::new(1004)) };
                let (s1, s2, f) = (self.si(src.sheet)?, self.si(r.sheet)?, src.first());
                let rules: Vec<_> = self.wb.doc.sheets[s1].validation.iter().filter(|v| v.range.intersects(&f)).cloned().collect();
                for mut v in rules {
                    v.range = r.first();
                    let rule = serde_json::to_value(&v).unwrap_or(Json::Null);
                    self.op(json!({ "op": "validation", "sheet": s2, "index": null, "rule": rule }))?;
                }
                return Ok(());
            }
            -4144 => {
                let Some((src, _)) = self.copied.clone() else { return Err(RtError::new(1004)) };
                let (s1, s2, f, t) = (self.si(src.sheet)?, self.si(r.sheet)?, src.first(), r.first());
                let notes: Vec<(u32, u32, String)> = self.wb.doc.sheets[s1].cells_in(f).filter_map(|(x, y, c)| Some((x - f.r1, y - f.c1, c.note.as_ref()?.text.clone()))).collect();
                for (x, y, n) in notes {
                    self.put_note(s2, t.r1 + x, t.c1 + y, Some(&n))?;
                }
                return Ok(());
            }
            _ => "all",
        };
        self.paste(r, what, transpose, skip, None)
    }

    fn paste_number_formats(&mut self, r: &Rc<Rng>, transpose: bool) -> Run<()> {
        let Some((src, _)) = self.copied.clone() else { return Ok(()) };
        let (s1, f) = (self.si(src.sheet)?, src.first());
        let f = ops::clip_to_used(&self.wb.doc.sheets[s1], f);
        let t = r.first();
        for x in 0..f.rows() {
            for y in 0..f.cols() {
                let style = self.wb.doc.sheets[s1].style_of(f.r1 + x, f.c1 + y);
                let fmt = self.wb.styles.get(style).num_fmt.clone();
                let (dx, dy) = if transpose { (y, x) } else { (x, y) };
                let cell = Rng { sheet: r.sheet, areas: vec![Rect::cell(t.r1 + dx, t.c1 + dy)], by: By::Cells };
                self.restyle(&cell, &mut |s| s.num_fmt = fmt.clone())?;
            }
        }
        Ok(())
    }

    fn text_to_columns(&mut self, r: &Rc<Rng>, a: &Args) -> Run<()> {
        let f = r.first();
        let si = self.si(r.sheet)?;
        let at = match a.get(0, "destination") {
            Some(v) => self.range_arg(r.sheet, v)?.first(),
            None => f,
        };
        let fixed = a.int(1, "datatype")? == Some(2);
        let quote = match a.int(2, "textqualifier")?.unwrap_or(1) {
            1 => Some('"'),
            2 => Some('\''),
            _ => None,
        };
        let joined = a.flag(3, "consecutivedelimiter")?.unwrap_or(false);
        let mut seps: Vec<char> = Vec::new();
        for (i, n, c) in [(4, "tab", '\t'), (5, "semicolon", ';'), (6, "comma", ','), (7, "space", ' ')] {
            if a.flag(i, n)?.unwrap_or(false) {
                seps.push(c);
            }
        }
        if a.flag(8, "other")?.unwrap_or(false) {
            seps.extend(a.text(9, "otherchar")?.and_then(|t| t.chars().next()));
        }
        // FieldInfo: Array(Array(column or position, kind), …)
        let mut fields: Vec<(usize, i32)> = Vec::new();
        if let Some(Value::Array(list)) = a.get(10, "fieldinfo") {
            let pair = |v: &Value| if let Value::Array(x) = v { Some((x.data.first()?.to_i32().ok()? as usize, x.data.get(1)?.to_i32().ok()?)) } else { None };
            fields = list.data.iter().filter_map(pair).collect();
            if fields.is_empty() {
                fields.extend(pair(&Value::Array(list)));
            }
        }
        let f = ops::clip_to_used(&self.wb.doc.sheets[si], f);
        for row in f.r1..=f.r2 {
            let t: Vec<char> = self.wb.doc.sheets[si].get(row, f.c1).map_or(String::new(), |c| c.value.plain_text()).chars().collect();
            let mut parts: Vec<String> = Vec::new();
            if fixed {
                for (i, (from, _)) in fields.iter().enumerate() {
                    let to = fields.get(i + 1).map_or(t.len(), |x| x.0).min(t.len());
                    parts.push(t[(*from).min(to)..to].iter().collect::<String>().trim().to_string());
                }
            } else {
                let mut cur = String::new();
                let (mut inside, mut last_sep) = (false, false);
                for &c in &t {
                    if Some(c) == quote && (inside || cur.is_empty()) {
                        inside = !inside;
                    } else if !inside && seps.contains(&c) {
                        if !(joined && last_sep) {
                            parts.push(std::mem::take(&mut cur));
                        }
                        last_sep = true;
                        continue;
                    } else {
                        cur.push(c);
                    }
                    last_sep = false;
                }
                parts.push(cur);
            }
            let mut col = at.c1;
            for (i, p) in parts.iter().enumerate() {
                let kind = if fixed { fields.get(i).map(|x| x.1) } else { fields.iter().find(|x| x.0 == i + 1).map(|x| x.1) }.unwrap_or(1);
                if kind == 9 {
                    continue;
                }
                let t = match kind {
                    2 if !p.is_empty() => format!("'{p}"),
                    3..=5 => {
                        let n: Vec<&str> = p.split(|c: char| !c.is_ascii_digit()).filter(|x| !x.is_empty()).collect();
                        match (kind, n.as_slice()) {
                            (3, [m, d, y]) | (4, [d, m, y]) | (5, [y, m, d]) => format!("{}-{m:0>2}-{d:0>2}", if y.len() == 2 { format!("20{y}") } else { y.to_string() }),
                            _ => p.clone(),
                        }
                    }
                    _ => p.clone(),
                };
                self.write_cell(si, at.r1 + row - f.r1, col, &t)?;
                col += 1;
            }
        }
        self.changed(r);
        Ok(())
    }

    /// Whether the first row looks like headings: texts over something else.
    pub(super) fn looks_like_header(&self, si: usize, f: &Rect) -> bool {
        if f.rows() < 2 {
            return false;
        }
        let s = &self.wb.doc.sheets[si];
        let text = |r: u32, c: u32| matches!(s.value(r, c), Cell::Str(_));
        (f.c1..=f.c2).all(|c| text(f.r1, c)) && (f.c1..=f.c2).any(|c| !text(f.r1 + 1, c) && !s.value(f.r1 + 1, c).is_empty())
    }

    pub(super) fn range_put(&mut self, r: &Rc<Rng>, name: &str, a: Args, v: Value) -> Run<()> {
        let f = r.first();
        let si = self.si(r.sheet)?;
        match name {
            "" | "item" | "cells" if !a.is_empty() => {
                let x = Rc::new(self.pick(r, &a)?);
                self.write_values(&x, v, None)
            }
            "" | "value" | "value2" | "cells" => self.write_values(r, v, None),
            "formula" | "formulalocal" | "formula2" => self.write_values(r, v, Some(false)),
            "formular1c1" | "formular1c1local" | "formula2r1c1" => self.write_values(r, v, Some(true)),
            "formulaarray" => {
                let t = self.plain(v)?.to_text()?.to_string();
                let t = if t.contains("R[") || t.contains("C[") { refs::from_r1c1(&t, f.r1, f.c1) } else { t };
                self.write_cell(si, f.r1, f.c1, &t)?;
                self.changed(r);
                Ok(())
            }
            "rowheight" | "columnwidth" => {
                let n = self.plain(v)?.to_f64()?;
                let rows = name == "rowheight";
                if n < 0.0 || n > if rows { 409.5 } else { 255.0 } {
                    return Err(RtError::new(1004));
                }
                let all = if rows { whole_cols(&f) } else { whole_rows(&f) };
                if all {
                    // Cells.ColumnWidth: the sheet's default.
                    self.guard()?;
                    let s = self.wb.doc.sheet_mut(si);
                    if rows {
                        s.default_row_height = n / 0.75;
                        s.row_heights.clear();
                    } else {
                        s.default_col_width = width_px(n);
                        s.col_widths.clear();
                    }
                    return Ok(());
                }
                let lines = self.lines(r, rows);
                self.op(if rows { json!({ "op": "rowHeight", "sheet": si, "rows": lines, "height": n / 0.75 }) } else { json!({ "op": "colWidth", "sheet": si, "cols": lines, "width": width_px(n) }) })
            }
            "hidden" => {
                let on = self.plain(v)?.to_bool()?;
                let rows = r.by == By::Rows || whole_rows(&f);
                if !rows && !(r.by == By::Cols || whole_cols(&f)) {
                    return Err(RtError::say(1004, "Only whole rows or columns can be hidden.", "행 전체나 열 전체만 숨길 수 있습니다."));
                }
                if rows && whole_cols(&f) {
                    // Rows.Hidden = False: every hidden row.
                    let list: Vec<u32> = if on { return Err(too_many()) } else { self.wb.doc.sheets[si].hidden_rows.iter().copied().collect() };
                    return self.op(json!({ "op": "hide", "sheet": si, "rows": list, "hidden": false }));
                }
                let lines = self.lines(r, rows);
                let mut op = json!({ "op": "hide", "sheet": si, "hidden": on });
                op[if rows { "rows" } else { "cols" }] = json!(lines);
                self.op(op)
            }
            "mergecells" => {
                let on = self.plain(v)?.to_bool()?;
                self.range_call(r, if on { "merge" } else { "unmerge" }, Args::default(), Access::Call).map(|_| ())
            }
            "name" => {
                let t = self.plain(v)?.to_text()?.to_string();
                let refers = self.full_ref(r)?;
                self.op(json!({ "op": "name", "name": t, "ref": refers }))
            }
            "outlinelevel" => {
                let n = self.plain(v)?.to_whole(1, 8)? as u8 - 1;
                self.guard()?;
                let cols = r.by == By::Cols || whole_cols(&f);
                let lines = self.lines(r, !cols);
                let s = self.wb.doc.sheet_mut(si);
                let map = if cols { &mut s.col_levels } else { &mut s.row_levels };
                for x in lines {
                    if n == 0 {
                        map.remove(&x);
                    } else {
                        map.insert(x, n);
                    }
                }
                Ok(())
            }
            "id" | "showdetail" => Ok(()),
            "interior" | "font" => Err(RtError::new(450)),
            _ => {
                let v = self.plain(v)?;
                self.look_put(r, name, v)
            }
        }
    }
}

pub fn rect_json(r: &Rect) -> Json {
    json!({ "r1": r.r1, "c1": r.c1, "r2": r.r2, "c2": r.c2 })
}
