//! Row and column outlines (grouping): group, ungroup, hide and show detail, show levels,
//! and automatic subtotals.
//!
//! A line's outline level is 0 (not grouped) to 7. A group's summary line is the line right
//! after the group (summary below / right) or right before it; `collapsed_rows` / `collapsed_cols`
//! hold the summary lines of hidden groups, and the lines of a hidden group are in
//! `hidden_rows` / `hidden_cols`, as the file formats keep them.

use crate::addr::{col_name, Rect, MAX_COLS, MAX_ROWS};
use crate::model::Sheet;
use std::collections::{BTreeMap, BTreeSet};

pub const MAX_LEVEL: u8 = 7;

struct Axis<'a> {
    levels: &'a mut BTreeMap<u32, u8>,
    collapsed: &'a mut BTreeSet<u32>,
    hidden: &'a mut BTreeSet<u32>,
    after: bool,
    limit: u32,
}

fn axis(sheet: &mut Sheet, rows: bool) -> Axis<'_> {
    if rows {
        Axis { levels: &mut sheet.row_levels, collapsed: &mut sheet.collapsed_rows, hidden: &mut sheet.hidden_rows, after: sheet.summary_below, limit: MAX_ROWS }
    } else {
        Axis { levels: &mut sheet.col_levels, collapsed: &mut sheet.collapsed_cols, hidden: &mut sheet.hidden_cols, after: sheet.summary_right, limit: MAX_COLS }
    }
}

impl Axis<'_> {
    fn level(&self, i: u32) -> u8 {
        self.levels.get(&i).copied().unwrap_or(0)
    }

    fn set_level(&mut self, i: u32, l: u8) {
        if l == 0 {
            self.levels.remove(&i);
        } else {
            self.levels.insert(i, l.min(MAX_LEVEL));
        }
    }

    /// The line before (summary after the group) or after a summary line.
    fn inner(&self, s: u32) -> Option<u32> {
        if self.after {
            s.checked_sub(1)
        } else if s + 1 < self.limit {
            Some(s + 1)
        } else {
            None
        }
    }

    /// Whether `s` is the summary line of a group (the line next to it is deeper).
    fn is_summary(&self, s: u32) -> bool {
        self.inner(s).is_some_and(|i| self.level(i) > self.level(s))
    }

    /// The lines of the group whose summary line is `s` (deeper than `s`, next to it).
    fn group_of(&self, s: u32) -> Vec<u32> {
        let base = self.level(s);
        let mut out = Vec::new();
        let mut i = s;
        while let Some(n) = if self.after { i.checked_sub(1) } else { (i + 1 < self.limit).then_some(i + 1) } {
            if self.level(n) <= base {
                break;
            }
            out.push(n);
            i = n;
        }
        out
    }

    /// The summary line for a line inside a group (or the line itself when it is one).
    fn summary_for(&self, i: u32) -> Option<u32> {
        if self.is_summary(i) {
            return Some(i);
        }
        let l = self.level(i);
        if l == 0 {
            return None;
        }
        let mut j = i;
        loop {
            let n = if self.after { j.checked_add(1).filter(|x| *x < self.limit) } else { j.checked_sub(1) };
            match n {
                Some(n) if self.level(n) >= l => j = n,
                Some(n) => return Some(n),
                None => return None,
            }
        }
    }

    fn collapse(&mut self, s: u32) {
        for i in self.group_of(s) {
            self.hidden.insert(i);
        }
        self.collapsed.insert(s);
    }

    /// Shows a group, keeping groups inside it that are still collapsed hidden.
    fn expand(&mut self, s: u32) {
        self.collapsed.remove(&s);
        let lines = self.group_of(s);
        let mut keep: BTreeSet<u32> = BTreeSet::new();
        for &i in &lines {
            if self.collapsed.contains(&i) && self.is_summary(i) {
                keep.extend(self.group_of(i));
            }
        }
        for i in lines {
            if !keep.contains(&i) {
                self.hidden.remove(&i);
            }
        }
    }
}

/// Groups lines `from..=to` one level deeper.
pub fn group(sheet: &mut Sheet, rows: bool, from: u32, to: u32) -> Result<(), String> {
    let (from, to) = (from.min(to), from.max(to));
    let mut a = axis(sheet, rows);
    if (from..=to).any(|i| a.level(i) >= MAX_LEVEL) {
        return Err("invalid: outlines go up to eight levels".into());
    }
    for i in from..=to {
        let l = a.level(i);
        a.set_level(i, l + 1);
    }
    Ok(())
}

/// Ungroups lines `from..=to` one level (and shows them).
pub fn ungroup(sheet: &mut Sheet, rows: bool, from: u32, to: u32) -> Result<(), String> {
    let (from, to) = (from.min(to), from.max(to));
    let mut a = axis(sheet, rows);
    if (from..=to).all(|i| a.level(i) == 0) {
        return Err("invalid: the selection is not grouped".into());
    }
    // Groups touching the lines lose their collapsed state.
    let mut touched = BTreeSet::new();
    for i in from..=to {
        if let Some(s) = a.summary_for(i) {
            touched.insert(s);
        }
    }
    for s in touched {
        if a.collapsed.contains(&s) {
            a.expand(s);
        }
    }
    for i in from..=to {
        let l = a.level(i);
        if l > 0 {
            a.set_level(i, l - 1);
            a.hidden.remove(&i);
        }
    }
    let stale: Vec<u32> = a.collapsed.iter().copied().filter(|&s| !a.is_summary(s)).collect();
    for s in stale {
        a.collapsed.remove(&s);
    }
    Ok(())
}

/// Hides (collapsed) or shows the group of line `at` (a summary line or a line inside a group).
pub fn collapse(sheet: &mut Sheet, rows: bool, at: u32, collapsed: bool) -> Result<(), String> {
    let mut a = axis(sheet, rows);
    let s = a.summary_for(at).ok_or("invalid: no group there")?;
    if collapsed {
        a.collapse(s);
    } else {
        a.expand(s);
    }
    Ok(())
}

/// Shows outline levels 1..=n: lines at level n and deeper are hidden.
pub fn show_level(sheet: &mut Sheet, rows: bool, n: u8) {
    let a = axis(sheet, rows);
    let lines: Vec<(u32, u8)> = a.levels.iter().map(|(k, v)| (*k, *v)).collect();
    for (i, l) in &lines {
        if *l >= n {
            a.hidden.insert(*i);
        } else {
            a.hidden.remove(i);
        }
    }
    a.collapsed.clear();
    let mut summaries = BTreeSet::new();
    for (i, _) in &lines {
        let s = if a.after { i + 1 } else { i.saturating_sub(1) };
        if a.is_summary(s) {
            summaries.insert(s);
        }
    }
    for s in summaries {
        if a.level(s) + 1 >= n {
            a.collapsed.insert(s);
        }
    }
}

/// Removes every group of an axis (showing the lines they hid).
pub fn clear(sheet: &mut Sheet, rows: bool) {
    let a = axis(sheet, rows);
    let lines: Vec<u32> = a.levels.keys().copied().collect();
    for i in lines {
        a.hidden.remove(&i);
    }
    a.levels.clear();
    a.collapsed.clear();
}

/// The deepest level of an axis.
pub fn max_level(sheet: &Sheet, rows: bool) -> u8 {
    let m = if rows { &sheet.row_levels } else { &sheet.col_levels };
    m.values().copied().max().unwrap_or(0)
}

/// SUBTOTAL function numbers.
pub fn subtotal_number(func: &str) -> Option<u32> {
    Some(match func {
        "average" => 1,
        "countNums" => 2,
        "count" => 3,
        "max" => 4,
        "min" => 5,
        "product" => 6,
        "stdev" => 7,
        "stdevp" => 8,
        "sum" => 9,
        "var" => 10,
        "varp" => 11,
        _ => return None,
    })
}

/// One subtotal row to insert: after data row `after`, labelled, summing rows `from..=to`.
pub struct SubRow {
    pub after: u32,
    pub label: String,
    pub from: u32,
    pub to: u32,
}

/// Plans subtotal rows for a range (header in the first row) grouped on column `by`.
pub fn plan_subtotals(keys: &[String], r1: u32, total_word: &str) -> Vec<SubRow> {
    let mut out = Vec::new();
    let mut start = 0usize;
    for i in 1..=keys.len() {
        if i == keys.len() || keys[i] != keys[start] {
            let label = if total_word.starts_with(' ') || total_word.is_empty() { format!("{}{}", keys[start], total_word) } else { format!("{} {}", keys[start], total_word) };
            out.push(SubRow { after: r1 + i as u32, label, from: r1 + 1 + start as u32, to: r1 + i as u32 });
            start = i;
        }
    }
    out
}

/// `=SUBTOTAL(n,C5:C9)`.
pub fn subtotal_formula(n: u32, col: u32, from: u32, to: u32) -> String {
    let c = col_name(col);
    format!("=SUBTOTAL({n},{c}{}:{c}{})", from + 1, to + 1)
}

/// Rows in `r` whose cells hold a SUBTOTAL formula (bottom first).
pub fn subtotal_rows(sheet: &Sheet, r: Rect) -> Vec<u32> {
    let mut rows: BTreeSet<u32> = BTreeSet::new();
    for (rr, _, cell) in sheet.cells_in(r) {
        if cell.input.to_ascii_uppercase().starts_with("=SUBTOTAL(") {
            rows.insert(rr);
        }
    }
    rows.into_iter().rev().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sheet() -> Sheet {
        Sheet::new("S")
    }

    #[test]
    fn group_collapse_expand() {
        let mut s = sheet();
        group(&mut s, true, 1, 4).unwrap();
        group(&mut s, true, 2, 3).unwrap();
        assert_eq!(s.row_levels.get(&1), Some(&1));
        assert_eq!(s.row_levels.get(&2), Some(&2));
        assert_eq!(max_level(&s, true), 2);
        // Inner group (rows 2-3) has its summary at row 4, outer (1-4) at row 5.
        collapse(&mut s, true, 2, true).unwrap();
        assert!(s.collapsed_rows.contains(&4));
        assert_eq!(s.hidden_rows.iter().copied().collect::<Vec<_>>(), vec![2, 3]);
        collapse(&mut s, true, 5, true).unwrap();
        assert_eq!(s.hidden_rows.iter().copied().collect::<Vec<_>>(), vec![1, 2, 3, 4]);
        collapse(&mut s, true, 5, false).unwrap();
        // The inner group stays hidden.
        assert_eq!(s.hidden_rows.iter().copied().collect::<Vec<_>>(), vec![2, 3]);
        show_level(&mut s, true, 3);
        assert!(s.hidden_rows.is_empty());
        assert!(s.collapsed_rows.is_empty());
        show_level(&mut s, true, 1);
        assert_eq!(s.hidden_rows.len(), 4);
        assert!(s.collapsed_rows.contains(&5) && s.collapsed_rows.contains(&4));
        ungroup(&mut s, true, 1, 4).unwrap();
        assert_eq!(max_level(&s, true), 1);
        assert!(s.hidden_rows.is_empty());
        clear(&mut s, true);
        assert!(s.row_levels.is_empty());
        assert!(ungroup(&mut s, true, 1, 4).is_err());
    }

    #[test]
    fn summary_before() {
        let mut s = sheet();
        s.summary_right = false;
        group(&mut s, false, 3, 5).unwrap();
        collapse(&mut s, false, 4, true).unwrap();
        assert!(s.collapsed_cols.contains(&2));
        assert_eq!(s.hidden_cols.len(), 3);
    }

    #[test]
    fn levels_cap() {
        let mut s = sheet();
        for _ in 0..7 {
            group(&mut s, true, 0, 0).unwrap();
        }
        assert!(group(&mut s, true, 0, 0).is_err());
    }

    #[test]
    fn plan() {
        let keys: Vec<String> = ["a", "a", "b", "c", "c"].iter().map(|s| s.to_string()).collect();
        let p = plan_subtotals(&keys, 0, "Total");
        assert_eq!(p.len(), 3);
        assert_eq!((p[0].after, p[0].from, p[0].to, p[0].label.as_str()), (2, 1, 2, "a Total"));
        assert_eq!((p[2].after, p[2].from, p[2].to), (5, 4, 5));
        assert_eq!(subtotal_formula(9, 2, 1, 2), "=SUBTOTAL(9,C2:C3)");
    }
}
