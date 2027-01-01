//! [`Expr`] → formula text (without the leading `=`).

use super::{CRef, Expr, RefExpr};
use crate::addr::col_name;
use crate::value::num_text;

pub fn print(e: &Expr) -> String {
    let mut out = String::new();
    write(e, &mut out, false);
    out
}

/// The text files store: structured references in their long form with the table name.
pub fn print_file(e: &Expr) -> String {
    let mut out = String::new();
    write(e, &mut out, true);
    out
}

/// A sheet name as a formula writes it (quoted when needed).
pub fn sheet_prefix(name: &str) -> String {
    // Another workbook (`[Book.xlsx]Sheet1`) or a span of sheets (`Jan:Mar`).
    let (book, rest) = match name.strip_prefix('[').and_then(|n| n.split_once(']')) {
        Some((b, r)) => (Some(b), r),
        None => (None, name),
    };
    let ok_book = book.is_none_or(|b| !b.is_empty() && b.chars().all(|c| c.is_alphanumeric() || matches!(c, '_' | '.')));
    let plain = match rest.split_once(':') {
        Some((a, b)) => plain_name(a) && plain_name(b),
        None => plain_name(rest) || (book.is_some() && rest.is_empty()),
    };
    if plain && ok_book {
        format!("{name}!")
    } else {
        format!("'{}'!", name.replace('\'', "''"))
    }
}

fn plain_name(name: &str) -> bool {
    !name.is_empty()
        && name.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '.')
        && !name.chars().next().unwrap().is_ascii_digit()
        && super::parser::cell_pattern(name).is_none()
        && !is_r1c1_like(name)
        && !name.eq_ignore_ascii_case("TRUE")
        && !name.eq_ignore_ascii_case("FALSE")
}

fn is_r1c1_like(name: &str) -> bool {
    let u = name.to_ascii_uppercase();
    (u.starts_with('R') || u.starts_with('C')) && u[1..].chars().all(|c| c.is_ascii_digit() || c == 'C')
}

fn cref(c: &CRef, out: &mut String) {
    if let Some(col) = c.col {
        if c.col_abs {
            out.push('$');
        }
        out.push_str(&col_name(col));
    }
    if let Some(row) = c.row {
        if c.row_abs {
            out.push('$');
        }
        out.push_str(&(row + 1).to_string());
    }
}

pub fn print_ref(r: &RefExpr) -> String {
    let mut out = String::new();
    if let Some(s) = &r.sheet {
        out.push_str(&sheet_prefix(s));
    }
    if r.invalid {
        out.push_str("#REF!");
        return out;
    }
    cref(&r.a, &mut out);
    if let Some(b) = &r.b {
        out.push(':');
        cref(b, &mut out);
    }
    out
}

fn string_lit(s: &str, out: &mut String) {
    out.push('"');
    out.push_str(&s.replace('"', "\"\""));
    out.push('"');
}

fn write(e: &Expr, out: &mut String, file: bool) {
    match e {
        Expr::Num(n) => out.push_str(&num_text(*n)),
        Expr::Str(s) => string_lit(s, out),
        Expr::Bool(b) => out.push_str(if *b { "TRUE" } else { "FALSE" }),
        Expr::Err(k) => out.push_str(k.text()),
        Expr::Ref(r) => out.push_str(&print_ref(r)),
        Expr::Spill(r) if file && !r.invalid => {
            out.push_str("_xlfn.ANCHORARRAY(");
            out.push_str(&print_ref(r));
            out.push(')');
        }
        Expr::Spill(r) => {
            out.push_str(&print_ref(r));
            if !r.invalid {
                out.push('#');
            }
        }
        Expr::Name(n) => out.push_str(n),
        Expr::Func(name, args) => {
            out.push_str(name);
            out.push('(');
            write_args(args, out, file);
            out.push(')');
        }
        Expr::Call(callee, args) => {
            write(callee, out, file);
            out.push('(');
            write_args(args, out, file);
            out.push(')');
        }
        Expr::Neg(x) => {
            out.push('-');
            write(x, out, file);
        }
        Expr::Plus(x) => {
            out.push('+');
            write(x, out, file);
        }
        Expr::Percent(x) => {
            write(x, out, file);
            out.push('%');
        }
        Expr::At(x) => {
            if file {
                out.push_str("_xlfn.SINGLE(");
                write(x, out, file);
                out.push(')');
            } else {
                out.push('@');
                write(x, out, file);
            }
        }
        Expr::Bin(op, a, b) => {
            write(a, out, file);
            out.push_str(op.text());
            write(b, out, file);
        }
        Expr::Paren(x) => {
            out.push('(');
            write(x, out, file);
            out.push(')');
        }
        Expr::Array(rows) => {
            out.push('{');
            for (i, row) in rows.iter().enumerate() {
                if i > 0 {
                    out.push(';');
                }
                for (j, item) in row.iter().enumerate() {
                    if j > 0 {
                        out.push(',');
                    }
                    write(item, out, file);
                }
            }
            out.push('}');
        }
        Expr::Missing => {}
        Expr::Table(t) => out.push_str(&super::structured::print_table_ref(t, file)),
    }
}

fn write_args(args: &[Expr], out: &mut String, file: bool) {
    for (i, a) in args.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write(a, out, file);
    }
}
