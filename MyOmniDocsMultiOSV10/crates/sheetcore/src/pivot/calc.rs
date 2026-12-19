//! The formulas of calculated fields and items: names of fields (or items) instead of cells.

use crate::eval::{Ctx, V};
use crate::formula::{self, Expr};
use crate::model::{Doc, Styles};
use crate::value::Value;

pub struct Compiled {
    pub expr: Expr,
    /// The names used, by their place in the list given.
    pub used: Vec<usize>,
    /// The formula with every name in quotes where files need them, without the equals sign.
    pub text: String,
}

fn word(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '.'
}

/// Reads a formula whose names come from `names`; `Field[Item]` is read as the item when `field` is given.
pub fn compile(text: &str, names: &[String], field: Option<&str>) -> Result<Compiled, String> {
    let chars: Vec<char> = text.trim().trim_start_matches('=').chars().collect();
    let mut by_len: Vec<usize> = (0..names.len()).filter(|i| !names[*i].is_empty()).collect();
    by_len.sort_by_key(|i| std::cmp::Reverse(names[*i].chars().count()));
    let exact = |t: &str| names.iter().position(|n| n == t).or_else(|| names.iter().position(|n| n.eq_ignore_ascii_case(t)));
    let matches = |at: usize, n: &str| -> Option<usize> {
        let mut i = at;
        for c in n.chars() {
            if i >= chars.len() || !chars[i].to_lowercase().eq(c.to_lowercase()) {
                return None;
            }
            i += 1;
        }
        (i >= chars.len() || !word(chars[i])).then_some(i)
    };
    let mut out = String::new();
    let mut text = String::new();
    let mut used: Vec<usize> = Vec::new();
    let mut put = |out: &mut String, text: &mut String, k: usize| {
        let i = used.iter().position(|x| *x == k).unwrap_or_else(|| {
            used.push(k);
            used.len() - 1
        });
        out.push_str(&format!("pvx_{i}_"));
        text.push_str(&quote(&names[k]));
    };
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '"' {
            let mut j = i + 1;
            while j < chars.len() && !(chars[j] == '"' && chars.get(j + 1) != Some(&'"')) {
                j += if chars[j] == '"' { 2 } else { 1 };
            }
            out.extend(&chars[i..(j + 1).min(chars.len())]);
            text.extend(&chars[i..(j + 1).min(chars.len())]);
            i = j + 1;
            continue;
        }
        let quoted = |i: usize| -> Option<(String, usize)> {
            let mut t = String::new();
            let mut j = i + 1;
            while j < chars.len() {
                if chars[j] == '\'' {
                    if chars.get(j + 1) != Some(&'\'') {
                        return Some((t, j + 1));
                    }
                    j += 1;
                }
                t.push(chars[j]);
                j += 1;
            }
            None
        };
        // Field[Item]
        if let Some(f) = field {
            let after = if c == '\'' { quoted(i).filter(|(t, _)| t.eq_ignore_ascii_case(f)).map(|x| x.1) } else if i == 0 || !word(chars[i - 1]) { matches(i, f) } else { None };
            if let Some(a) = after.filter(|a| chars.get(*a) == Some(&'[')) {
                if let Some(e) = chars[a..].iter().position(|c| *c == ']') {
                    let t: String = chars[a + 1..a + e].iter().collect();
                    let k = exact(t.trim().trim_matches('\'')).ok_or_else(|| format!("invalid: no item \"{t}\""))?;
                    put(&mut out, &mut text, k);
                    i = a + e + 1;
                    continue;
                }
            }
        }
        if c == '\'' {
            let (t, j) = quoted(i).ok_or("invalid: a quote is not closed")?;
            let k = exact(&t).ok_or_else(|| format!("invalid: no name \"{t}\""))?;
            put(&mut out, &mut text, k);
            i = j;
            continue;
        }
        if word(c) && (i == 0 || !word(chars[i - 1])) {
            let hit = by_len.iter().filter(|k| names[**k].chars().next().is_some_and(|c| c.is_alphabetic() || c == '_')).find_map(|k| matches(i, &names[*k]).map(|e| (*k, e)));
            if let Some((k, e)) = hit {
                // `Max(…)` is the function even when there is a field "Max".
                if chars[e..].iter().find(|c| !c.is_whitespace()) != Some(&'(') {
                    put(&mut out, &mut text, k);
                    i = e;
                    continue;
                }
            }
            while i < chars.len() && word(chars[i]) {
                out.push(chars[i]);
                text.push(chars[i]);
                i += 1;
            }
            continue;
        }
        out.push(c);
        text.push(c);
        i += 1;
    }
    if out.trim().is_empty() {
        return Err("invalid: the formula is empty".into());
    }
    let expr = formula::parse(&out).map_err(|e| format!("invalid: the formula cannot be read ({e})"))?;
    let mut bad = None;
    check(&expr, &mut bad);
    match bad {
        Some(b) => Err(format!("invalid: {b}")),
        None => Ok(Compiled { expr, used, text: text.trim().to_string() }),
    }
}

/// A calculated formula knows only its own names and constants.
fn check(e: &Expr, bad: &mut Option<String>) {
    match e {
        Expr::Ref(_) | Expr::Spill(_) | Expr::Table(_) => *bad = Some("cells cannot be used in this formula".into()),
        Expr::Name(n) if !(n.to_lowercase().starts_with("pvx_")) => *bad = Some(format!("no name \"{n}\"")),
        Expr::Func(_, a) => a.iter().for_each(|x| check(x, bad)),
        Expr::Call(f, a) => {
            check(f, bad);
            a.iter().for_each(|x| check(x, bad));
        }
        Expr::Neg(x) | Expr::Plus(x) | Expr::Percent(x) | Expr::Paren(x) | Expr::At(x) => check(x, bad),
        Expr::Bin(_, a, b) => {
            check(a, bad);
            check(b, bad);
        }
        Expr::Array(rows) => rows.iter().flatten().for_each(|x| check(x, bad)),
        _ => {}
    }
}

/// The formula's value for the values of the names it uses.
pub fn run(doc: &Doc, styles: &Styles, c: &Compiled, vals: &[Value]) -> Value {
    let ctx = Ctx::new(doc, styles, 0, 0, 0, 0.0, 1);
    for (i, v) in vals.iter().enumerate() {
        ctx.push_local(format!("pvx_{i}_"), V::from_value(v));
    }
    let v = ctx.scalar(&c.expr);
    v.to_value()
}

/// How a name is written in a formula.
pub fn quote(name: &str) -> String {
    if name.chars().next().is_some_and(|c| c.is_alphabetic() || c == '_') && name.chars().all(|c| c.is_alphanumeric() || c == '_') {
        name.to_string()
    } else {
        format!("'{}'", name.replace('\'', "''"))
    }
}
