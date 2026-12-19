//! References as text: addresses, names, row/column notation, and finding cells.

use super::*;
use crate::obj::wild;
use sheetcore::addr::{col_index, col_name, parse_cell};
use sheetcore::eval::{Ctx, V};

/// What Find looks for; FindNext goes on with it.
#[derive(Clone)]
pub struct Finding {
    what: String,
    /// -4163 values, -4123 formulas, -4144 notes.
    look_in: i64,
    whole: bool,
    by_columns: bool,
    case: bool,
    within: Rc<Rng>,
}

/// Splits at a character outside quotes and brackets.
fn split_top(t: &str, at: char) -> Vec<String> {
    let mut out = vec![String::new()];
    let (mut quote, mut depth) = (false, 0);
    for c in t.chars() {
        match c {
            '\'' => quote = !quote,
            '(' | '[' if !quote => depth += 1,
            ')' | ']' if !quote => depth -= 1,
            _ => {}
        }
        if c == at && !quote && depth == 0 {
            out.push(String::new());
        } else if let Some(l) = out.last_mut() {
            l.push(c);
        }
    }
    out
}

pub fn intersect(a: &Rect, b: &Rect) -> Option<Rect> {
    a.intersects(b).then(|| Rect::new(a.r1.max(b.r1), a.c1.max(b.c1), a.r2.min(b.r2), a.c2.min(b.c2)))
}

impl SheetHost {
    /// "A1:B2", "A:C", "Sheet2!A1", a defined name, "Table1[Amount]", "A1,C3".
    pub(super) fn parse_ref(&mut self, home: u32, text: &str) -> Run<Rng> {
        let bad = || RtError::say(1004, &format!("{text} is not a range."), &format!("{text} 은(는) 범위가 아닙니다."));
        let text_ = text.trim().trim_start_matches('=');
        let mut areas = Vec::new();
        let mut sheet = None;
        for part in split_top(text_, ',') {
            let part = part.trim();
            let (uid, list) = self.one_ref(home, part).ok_or_else(bad)?;
            if *sheet.get_or_insert(uid) != uid {
                return Err(bad());
            }
            areas.extend(list);
        }
        match sheet {
            Some(sheet) if !areas.is_empty() => Ok(Rng { sheet, areas, by: By::Cells }),
            _ => Err(bad()),
        }
    }

    fn one_ref(&mut self, home: u32, t: &str) -> Option<(u32, Vec<Rect>)> {
        if let Some(r) = Rect::parse(t).filter(|_| !t.contains('!')) {
            return Some((home, vec![r]));
        }
        // A space between two ranges: what they share.
        let parts = split_top(t, ' ');
        if parts.len() == 2 && !parts[0].is_empty() {
            if let (Some(a), Some(b)) = (Rect::parse(&parts[0]), Rect::parse(&parts[1])) {
                return Some((home, vec![intersect(&a, &b)?]));
            }
        }
        if let Some((s, r)) = t.rsplit_once('!') {
            let s = s.trim_matches('\'').replace("''", "'");
            let s = s.rsplit(']').next().unwrap_or(&s);
            if let (Some(si), Some(rect)) = (self.wb.doc.sheet_index(s), Rect::parse(r)) {
                return Some((self.uid(si), vec![rect]));
            }
        }
        // Names, table references and functions that give a reference.
        if !self.manual {
            self.settle();
        }
        let si = self.si(home).ok()?;
        let mut e = sheetcore::formula::parse(t).ok()?;
        sheetcore::tables::bind_expr(&self.wb.doc, si, 0, 0, &mut e);
        let ctx = Ctx::new(&self.wb.doc, &self.wb.styles, si, 0, 0, self.wb.now(), 1);
        match ctx.eval(&e) {
            V::Ref(r) => Some((self.uid(r.sheet), vec![r.rect])),
            _ => None,
        }
    }

    /// A sheet's name as formulas write it, with the exclamation mark.
    pub(super) fn sheet_prefix(&self, uid: u32) -> Run<String> {
        let n = &self.wb.doc.sheets[self.si(uid)?].name;
        let plain = n.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '.') && !n.starts_with(|c: char| c.is_ascii_digit()) && Rect::parse(n).is_none();
        Ok(if plain { format!("{n}!") } else { format!("'{}'!", n.replace('\'', "''")) })
    }

    /// Finds a cell: the first after `after` in the order asked for.
    pub(super) fn find_in(&mut self, f: &Finding, after: Option<(u32, u32)>, back: bool) -> Option<(u32, u32)> {
        self.settle();
        let si = self.si(f.within.sheet).ok()?;
        let sheet = &self.wb.doc.sheets[si];
        let fold = |s: &str| if f.case { s.to_string() } else { s.to_lowercase() };
        let pattern: Vec<char> = {
            let w = fold(&f.what);
            if f.whole { w } else { format!("*{w}*") }.chars().collect()
        };
        let mut hits: Vec<(u32, u32)> = Vec::new();
        for a in &f.within.areas {
            for (r, c, cell) in sheet.cells_in(*a) {
                let t = match f.look_in {
                    -4163 => sheetcore::numfmt::format(&cell.value, self.wb.styles.num_fmt(cell.style)).text,
                    -4144 | -4184 => match &cell.note {
                        Some(n) => n.text.clone(),
                        None => continue,
                    },
                    _ => cell.input.trim_start_matches('\'').to_string(),
                };
                if t.is_empty() && !f.what.is_empty() {
                    continue;
                }
                let t: Vec<char> = fold(&t).chars().collect();
                // A number is found by its value as well as by the way it is shown.
                let plain = || if let Cell::Num(n) = &cell.value { wild(&pattern, &sheetcore::value::num_text(*n).chars().collect::<Vec<_>>()) } else { false };
                if wild(&pattern, &t) || (f.look_in == -4163 && plain()) {
                    hits.push((r, c));
                }
            }
        }
        let order = |p: &(u32, u32)| if f.by_columns { (p.1, p.0) } else { (p.0, p.1) };
        hits.sort_by_key(order);
        hits.dedup();
        let start = after.map(|p| order(&p));
        if back {
            return start.and_then(|s| hits.iter().rev().find(|p| order(p) < s)).or(hits.last()).copied();
        }
        start.and_then(|s| hits.iter().find(|p| order(p) > s)).or(hits.first()).copied()
    }

    /// Range.Find and FindNext.
    pub(super) fn range_find(&mut self, rng: &Rc<Rng>, name: &str, a: &Args) -> Run<Outcome> {
        let cell_of = |v: Option<Value>| -> Run<Option<(u32, u32)>> {
            match v {
                Some(Value::Object(Some(Obj::Host(h)))) => match node::<Node>(&h)? {
                    Node::Range(r) => Ok(Some((r.first().r1, r.first().c1))),
                    _ => Err(RtError::new(13)),
                },
                Some(Value::Object(None)) | None => Ok(None),
                _ => Err(RtError::new(13)),
            }
        };
        if name != "find" {
            let Some(f) = self.last_find.clone() else { return done(Value::Object(None)) };
            let f = Finding { within: rng.clone(), ..f };
            let after = cell_of(a.get(0, "after"))?;
            let hit = self.find_in(&f, after, name == "findprevious");
            return Ok(Outcome::Done(hit.map_or(Value::Object(None), |(r, c)| self.cell_at(rng.sheet, r, c))));
        }
        let old = self.last_find.clone();
        let what = self.plain(a.need(0, "what")?)?;
        let what = if let Value::Date(_) = what { self.input_of(&what)? } else { what.to_text()?.to_string() };
        let f = Finding {
            what,
            look_in: a.int(2, "lookin")?.or(old.as_ref().map(|o| o.look_in)).unwrap_or(-4123),
            whole: a.int(3, "lookat")?.map(|n| n == 1).or(old.as_ref().map(|o| o.whole)).unwrap_or(false),
            by_columns: a.int(4, "searchorder")?.map(|n| n == 2).or(old.as_ref().map(|o| o.by_columns)).unwrap_or(false),
            case: a.flag(6, "matchcase")?.unwrap_or(false),
            within: rng.clone(),
        };
        let back = a.int(5, "searchdirection")? == Some(2);
        // Without After the search starts behind the first cell.
        let after = match cell_of(a.get(1, "after"))? {
            Some(p) => Some(p),
            None => Some((rng.first().r1, rng.first().c1)),
        };
        self.last_find = Some(f.clone());
        let hit = self.find_in(&f, after, back);
        Ok(Outcome::Done(hit.map_or(Value::Object(None), |(r, c)| self.cell_at(rng.sheet, r, c))))
    }

    /// Range.Replace.
    pub(super) fn range_replace(&mut self, rng: &Rc<Rng>, a: &Args) -> Run<Outcome> {
        let a = self.plain_args(a)?;
        let what = a.text(0, "what")?.unwrap_or_default();
        let with = a.text(1, "replacement")?.unwrap_or_default();
        let whole = a.int(2, "lookat")? == Some(1);
        let case = a.flag(4, "matchcase")?.unwrap_or(false);
        let si = self.si(rng.sheet)?;
        self.settle();
        let mut edits = Vec::new();
        let fold = |s: &str| if case { s.to_string() } else { s.to_lowercase() };
        let w: Vec<char> = fold(&what).chars().collect();
        let star = w.iter().any(|c| matches!(c, '*' | '?' | '~'));
        for area in &rng.areas {
            for (r, c, cell) in self.wb.doc.sheets[si].cells_in(*area) {
                if cell.input.is_empty() {
                    continue;
                }
                let t: Vec<char> = cell.input.chars().collect();
                let low: Vec<char> = t.iter().map(|c| if case { *c } else { c.to_lowercase().next().unwrap_or(*c) }).collect();
                if whole {
                    if wild(&w, &low) {
                        edits.push((r, c, with.clone()));
                    }
                    continue;
                }
                let mut out = String::new();
                let (mut i, mut hit) = (0, false);
                while i < t.len() {
                    // The shortest piece that fits, so "a*" stops at once.
                    let len = if w.is_empty() {
                        None
                    } else if star {
                        (1..=t.len() - i).find(|&n| wild(&w, &low[i..i + n]))
                    } else {
                        low[i..].starts_with(&w).then_some(w.len())
                    };
                    match len {
                        Some(n) => {
                            out.push_str(&with);
                            i += n;
                            hit = true;
                        }
                        None => {
                            out.push(t[i]);
                            i += 1;
                        }
                    }
                }
                if hit {
                    edits.push((r, c, out));
                }
            }
        }
        for (r, c, t) in &edits {
            self.write_cell(si, *r, *c, t)?;
        }
        if !edits.is_empty() {
            self.changed(rng);
        }
        yes()
    }

    pub(super) fn cell_at(&self, uid: u32, r: u32, c: u32) -> Value {
        wrap(Node::Range(Rc::new(Rng { sheet: uid, areas: vec![Rect::cell(r, c)], by: By::Cells })))
    }
}

/// Range.Address.
pub fn address(r: &Rect, row_abs: bool, col_abs: bool, r1c1: bool, base: (u32, u32)) -> String {
    if r1c1 {
        let row = |x: u32| if row_abs { format!("R{}", x + 1) } else { relative('R', x as i64 - base.0 as i64) };
        let col = |x: u32| if col_abs { format!("C{}", x + 1) } else { relative('C', x as i64 - base.1 as i64) };
        let pair = |a: String, b: String| if a == b { a } else { format!("{a}:{b}") };
        if whole_rows(r) {
            return pair(row(r.r1), row(r.r2));
        }
        if whole_cols(r) {
            return pair(col(r.c1), col(r.c2));
        }
        return pair(format!("{}{}", row(r.r1), col(r.c1)), format!("{}{}", row(r.r2), col(r.c2)));
    }
    let row = |x: u32| format!("{}{}", if row_abs { "$" } else { "" }, x + 1);
    let col = |x: u32| format!("{}{}", if col_abs { "$" } else { "" }, col_name(x));
    if whole_cols(r) && !whole_rows(r) {
        return format!("{}:{}", col(r.c1), col(r.c2));
    }
    if whole_rows(r) {
        return format!("{}:{}", row(r.r1), row(r.r2));
    }
    let a = format!("{}{}", col(r.c1), row(r.r1));
    if r.area() == 1 {
        a
    } else {
        format!("{a}:{}{}", col(r.c2), row(r.r2))
    }
}

fn relative(letter: char, n: i64) -> String {
    if n == 0 {
        letter.to_string()
    } else {
        format!("{letter}[{n}]")
    }
}

/// Goes through a formula's text outside its quotes; `f` may replace the word at a place.
fn each_word(text: &str, f: &mut dyn FnMut(&[char]) -> Option<(usize, String)>) -> String {
    let t: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < t.len() {
        let c = t[i];
        if c == '"' || c == '\'' {
            out.push(c);
            i += 1;
            while i < t.len() {
                out.push(t[i]);
                i += 1;
                if t[i - 1] == c {
                    break;
                }
            }
            continue;
        }
        if c.is_alphanumeric() || matches!(c, '_' | '$' | '\\' | '.') {
            if let Some((n, s)) = f(&t[i..]) {
                let next = t.get(i + n);
                if next.is_none_or(|c| !(c.is_alphanumeric() || matches!(c, '_' | '.' | '(' | '!'))) {
                    out.push_str(&s);
                    i += n;
                    continue;
                }
            }
            while i < t.len() && (t[i].is_alphanumeric() || matches!(t[i], '_' | '$' | '\\' | '.')) {
                out.push(t[i]);
                i += 1;
            }
            continue;
        }
        out.push(c);
        i += 1;
    }
    out
}

/// R1C1 references in a formula → A1 for the cell (r, c).
pub fn from_r1c1(text: &str, r: u32, c: u32) -> String {
    // One axis: R, R5, R[-2].
    fn axis(t: &[char], letter: char, base: u32, max: u32) -> Option<(usize, u32, bool)> {
        if !t.first()?.eq_ignore_ascii_case(&letter) {
            return None;
        }
        let digits = |s: &[char]| s.iter().take_while(|c| c.is_ascii_digit()).count();
        if t.get(1) == Some(&'[') {
            let neg = t.get(2) == Some(&'-');
            let from = 2 + usize::from(neg);
            let n = digits(&t[from..]);
            if n == 0 || t.get(from + n) != Some(&']') {
                return None;
            }
            let v: i64 = t[from..from + n].iter().collect::<String>().parse().ok()?;
            let at = base as i64 + if neg { -v } else { v };
            // Past the edge it comes in again on the other side.
            return Some((from + n + 1, at.rem_euclid(max as i64) as u32, false));
        }
        let n = digits(&t[1..]);
        if n == 0 {
            return Some((1, base, false));
        }
        let v: u32 = t[1..1 + n].iter().collect::<String>().parse().ok()?;
        (v >= 1 && v <= max).then_some((1 + n, v - 1, true))
    }
    let d = |abs: bool| if abs { "$" } else { "" };
    let mut pending_row: Option<bool> = None;
    each_word(text, &mut |t| {
        let end = |n: usize| t.get(n).is_none_or(|c| !(c.is_alphanumeric() || matches!(c, '_' | '[' | '.')));
        if let Some((n, row, abs)) = axis(t, 'R', r, MAX_ROWS) {
            if let Some((m, col, cabs)) = axis(&t[n..], 'C', c, MAX_COLS) {
                return end(n + m).then(|| (n + m, format!("{}{}{}{}", d(cabs), col_name(col), d(abs), row + 1)));
            }
            if n > 1 && end(n) {
                // A whole row: R3 is 3:3, R3:R5 is 3:5.
                let one = format!("{}{}", d(abs), row + 1);
                let second = pending_row.take().is_some();
                let first = t.get(n) == Some(&':');
                if first {
                    pending_row = Some(true);
                }
                return Some((n, if first || second { one } else { format!("{one}:{one}") }));
            }
        }
        if let Some((n, col, abs)) = axis(t, 'C', c, MAX_COLS) {
            if n > 1 && end(n) {
                let one = format!("{}{}", d(abs), col_name(col));
                let second = pending_row.take().is_some();
                let first = t.get(n) == Some(&':');
                if first {
                    pending_row = Some(false);
                }
                return Some((n, if first || second { one } else { format!("{one}:{one}") }));
            }
        }
        None
    })
}

/// A1 references in a formula → R1C1 seen from the cell (r, c).
pub fn to_r1c1(text: &str, r: u32, c: u32) -> String {
    let mut range = false;
    each_word(text, &mut |t| {
        let word: String = t.iter().take_while(|c| c.is_ascii_alphanumeric() || **c == '$').collect();
        let n = word.chars().count();
        let after_colon = std::mem::replace(&mut range, false);
        let colon = t.get(n) == Some(&':');
        let letters: String = word.trim_start_matches('$').chars().take_while(|c| c.is_ascii_alphabetic()).collect();
        let col_abs = word.starts_with('$') && !letters.is_empty();
        let rest = &word[usize::from(word.starts_with('$')) + letters.len()..];
        let row_abs = rest.starts_with('$') || (letters.is_empty() && word.starts_with('$'));
        let digits = rest.trim_start_matches('$');
        if let Some((row, col)) = parse_cell(&format!("{letters}{digits}")).filter(|_| !letters.is_empty() && !digits.is_empty()) {
            range = colon;
            let a = address(&Rect::cell(row, col), row_abs, col_abs, true, (r, c));
            return Some((n, a));
        }
        let other: String = t.iter().skip(n + 1).take_while(|c| c.is_ascii_alphanumeric() || **c == '$').collect();
        if !letters.is_empty() && digits.is_empty() && (after_colon || (colon && col_index(&other.replace('$', "")).is_some())) {
            let col = col_index(&letters)?;
            range = colon;
            return Some((n, if col_abs { format!("C{}", col + 1) } else { relative('C', col as i64 - c as i64) }));
        }
        if letters.is_empty() && (after_colon || (colon && other.replace('$', "").parse::<u32>().is_ok())) {
            let row: u32 = digits.parse::<u32>().ok().filter(|x| *x >= 1)?;
            range = colon;
            return Some((n, if row_abs { format!("R{row}") } else { relative('R', row as i64 - 1 - r as i64) }));
        }
        None
    })
}

/// A formula written for one cell, for another: relative references move along.
pub fn moved_formula(text: &str, from: (u32, u32), to: (u32, u32)) -> String {
    if from == to {
        return text.to_string();
    }
    from_r1c1(&to_r1c1(text, from.0, from.1), to.0, to.1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn row_column_notation() {
        assert_eq!(from_r1c1("=RC[-1]*2+R1C1", 4, 2), "=B5*2+$A$1");
        assert_eq!(from_r1c1("=SUM(R[-3]C:R[-1]C)&\"RC\"", 3, 1), "=SUM(B1:B3)&\"RC\"");
        assert_eq!(from_r1c1("=SUM(C1)+SUM(R2:R3)+ROUND(R[1]C,1)+Sheet1!RC", 0, 0), "=SUM($A:$A)+SUM($2:$3)+ROUND(A2,1)+Sheet1!A1");
        assert_eq!(to_r1c1("=B5*2+$A$1", 4, 2), "=RC[-1]*2+R1C1");
        assert_eq!(to_r1c1("=SUM(A:B)+LOG10(A$2)+SUM(3:3)", 0, 0), "=SUM(C:C[1])+LOG10(R2C)+SUM(R[2]:R[2])");
        assert_eq!(moved_formula("=A1+$B$1+C$1", (0, 3), (5, 4)), "=B6+$B$1+D$1");
        assert_eq!(address(&Rect::new(0, 0, 4, 2), true, true, false, (0, 0)), "$A$1:$C$5");
        assert_eq!(address(&Rect::new(0, 1, MAX_ROWS - 1, 2), true, true, false, (0, 0)), "$B:$C");
    }
}
