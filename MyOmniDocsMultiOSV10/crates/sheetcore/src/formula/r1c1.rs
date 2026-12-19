//! References by row and column numbers (R2C3, R[-1]C): what files of the older exchange formats hold.
//! The text of a formula is changed reference by reference, outside quoted text.

use crate::addr::{col_index, col_name};

const MAX_ROWS: i64 = 1_048_576;
const MAX_COLS: i64 = 16_384;

fn word(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '.' | '\\' | '$')
}

/// Copies `text`, giving `change` every stretch that starts where a reference may start; it answers with
/// how many characters it took and what stands there instead.
fn each(text: &str, mut change: impl FnMut(&[char]) -> Option<(usize, String)>) -> String {
    let t: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len() + 16);
    let mut i = 0;
    while i < t.len() {
        if matches!(t[i], '"' | '\'') {
            let q = t[i];
            let mut j = i + 1;
            while j < t.len() && !(t[j] == q && t.get(j + 1) != Some(&q)) {
                j += if t[j] == q { 2 } else { 1 };
            }
            let end = (j + 1).min(t.len());
            out.extend(&t[i..end]);
            i = end;
            continue;
        }
        if !word(t[i]) {
            out.push(t[i]);
            i += 1;
            continue;
        }
        if let Some((n, s)) = change(&t[i..]).filter(|(n, _)| !t.get(i + n).is_some_and(|c| word(*c) || matches!(c, '(' | '!' | '['))) {
            out.push_str(&s);
            i += n;
            continue;
        }
        // A name or a number goes as it is.
        while i < t.len() && word(t[i]) {
            out.push(t[i]);
            i += 1;
        }
    }
    out
}

/// One end of a reference: (row, absolute), (column, absolute) and how many characters it takes.
type End = (Option<(i64, bool)>, Option<(i64, bool)>, usize);

/// Both ends say the same parts (row, column or both).
fn alike(a: &End, b: &End) -> bool {
    (a.0.is_some(), a.1.is_some()) == (b.0.is_some(), b.1.is_some())
}

fn a1_end(t: &[char]) -> Option<End> {
    let run = |from: usize, f: fn(&char) -> bool| t[from..].iter().take_while(|c| f(c)).count();
    let first = t.first() == Some(&'$');
    let from = usize::from(first);
    let n = run(from, char::is_ascii_alphabetic);
    let mut end = from + n;
    let col = if n == 0 { None } else { Some((i64::from(col_index(&t[from..end].iter().collect::<String>())?), first)) };
    if n > 3 || col.is_some_and(|c| c.0 >= MAX_COLS) {
        return None;
    }
    let second = col.is_some() && t.get(end) == Some(&'$');
    let at = end + usize::from(second);
    let digits = run(at.min(t.len()), char::is_ascii_digit);
    let row = t.get(at..at + digits).and_then(|d| d.iter().collect::<String>().parse::<i64>().ok()).filter(|n| (1..=MAX_ROWS).contains(n));
    if row.is_some() {
        end = at + digits;
    }
    (row.is_some() || col.is_some()).then_some((row.map(|n| (n - 1, if col.is_some() { second } else { first })), col, end))
}

/// A formula with A1 references, written for the cell (r, c) with R1C1 ones.
pub fn to_r1c1(text: &str, r: u32, c: u32) -> String {
    let step = |(v, abs): (i64, bool), at: u32| match v - i64::from(at) {
        _ if abs => (v + 1).to_string(),
        0 => String::new(),
        d => format!("[{d}]"),
    };
    let one = |e: &End| format!("{}{}", e.0.map(|x| format!("R{}", step(x, r))).unwrap_or_default(), e.1.map(|x| format!("C{}", step(x, c))).unwrap_or_default());
    each(text, |t| {
        let a = a1_end(t)?;
        if t.get(a.2) == Some(&':') {
            if let Some(b) = a1_end(&t[a.2 + 1..]).filter(|b| alike(&a, b)) {
                let (x, y) = (one(&a), one(&b));
                let whole = x == y && (a.0.is_none() || a.1.is_none());
                return Some((a.2 + 1 + b.2, if whole { x } else { format!("{x}:{y}") }));
            }
        }
        (a.0.is_some() && a.1.is_some()).then(|| (a.2, one(&a)))
    })
}

/// `R…` or `C…` at `i`: the number and where it ends; None when it is no such part or lies outside the sheet.
fn rc_part(t: &[char], i: &mut usize, letter: char, at: u32, max: i64) -> Option<Option<(i64, bool)>> {
    if !t.get(*i).is_some_and(|x| x.eq_ignore_ascii_case(&letter)) {
        return Some(None);
    }
    let rel = t.get(*i + 1) == Some(&'[');
    let from = *i + 1 + usize::from(rel);
    let mut j = from;
    while t.get(j).is_some_and(|x| x.is_ascii_digit() || (rel && j == from && matches!(x, '-' | '+'))) {
        j += 1;
    }
    let n: String = t[from..j].iter().collect();
    let v = if rel {
        if t.get(j) != Some(&']') {
            return None;
        }
        j += 1;
        (i64::from(at) + n.parse::<i64>().ok()?, false)
    } else if n.is_empty() {
        (i64::from(at), false)
    } else {
        (n.parse::<i64>().ok()? - 1, true)
    };
    *i = j;
    (0..max).contains(&v.0).then_some(Some(v))
}

fn rc_end(t: &[char], r: u32, c: u32) -> Option<End> {
    let mut i = 0;
    let row = rc_part(t, &mut i, 'R', r, MAX_ROWS)?;
    let col = rc_part(t, &mut i, 'C', c, MAX_COLS)?;
    (row.is_some() || col.is_some()).then_some((row, col, i))
}

/// A formula with R1C1 references, as the parser reads it.
pub fn from_r1c1(text: &str, r: u32, c: u32) -> String {
    let d = |abs: bool| if abs { "$" } else { "" };
    let row = |x: (i64, bool)| format!("{}{}", d(x.1), x.0 + 1);
    let col = |x: (i64, bool)| format!("{}{}", d(x.1), col_name(x.0 as u32));
    let one = |e: &End| format!("{}{}", e.1.map(col).unwrap_or_default(), e.0.map(row).unwrap_or_default());
    each(text, |t| {
        let a = rc_end(t, r, c)?;
        if t.get(a.2) == Some(&':') {
            if let Some(b) = rc_end(&t[a.2 + 1..], r, c).filter(|b| alike(&a, b)) {
                return Some((a.2 + 1 + b.2, format!("{}:{}", one(&a), one(&b))));
            }
        }
        let x = one(&a);
        Some((a.2, if a.0.is_some() && a.1.is_some() { x } else { format!("{x}:{x}") }))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_ways() {
        // For the cell C5 (row 4, column 2).
        for (a, rc) in [
            ("A1+$B$2", "R[-4]C[-2]+R2C2"),
            ("SUM(C1:C4)*$A5", "SUM(R[-4]C:R[-1]C)*RC1"),
            ("SUM(A:A,$2:$3)", "SUM(C[-2],R2:R3)"),
            ("IF(C5>1,\"A1 R1C1\",'A1 B2'!D6)", "IF(RC>1,\"A1 R1C1\",'A1 B2'!R[1]C[1])"),
            ("LOG10(Sheet2!A1)", "LOG10(Sheet2!R[-4]C[-2])"),
        ] {
            assert_eq!(to_r1c1(a, 4, 2), rc);
            assert_eq!(from_r1c1(rc, 4, 2), a, "{rc}");
        }
        assert_eq!(from_r1c1("rate+R_1+ROUND(r1c1,0)", 4, 2), "rate+R_1+ROUND($A$1,0)");
        assert_eq!(to_r1c1("Tax1x+XFE1+\"\"\"A1\"", 0, 0), "Tax1x+XFE1+\"\"\"A1\"");
    }
}
