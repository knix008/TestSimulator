//! Formula syntax: tokenizer, parser, printer and reference adjustment.

pub mod adjust;
pub mod legacy;
mod lexer;
mod parser;
mod print;
pub mod r1c1;
pub mod structured;

pub use parser::parse;
pub use print::{print, print_file, print_ref, sheet_prefix as print_sheet_prefix};
pub use parser::parse_areas;
pub use structured::{TableArea, TableRef};

use crate::value::ErrKind;

/// One end of a reference. `row` / `col` are `None` for whole columns / whole rows.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CRef {
    pub row: Option<u32>,
    pub col: Option<u32>,
    pub row_abs: bool,
    pub col_abs: bool,
}

/// A reference: a cell, a range, whole columns (`A:C`) or whole rows (`3:5`).
#[derive(Debug, Clone, PartialEq)]
pub struct RefExpr {
    /// The sheet name as written (`None`: the formula's own sheet).
    pub sheet: Option<String>,
    pub a: CRef,
    pub b: Option<CRef>,
    /// Became `#REF!` (deleted).
    pub invalid: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BinOp {
    Add,
    Sub,
    Mul,
    Div,
    Pow,
    Concat,
    Eq,
    Ne,
    Lt,
    Gt,
    Le,
    Ge,
    /// `:` between non-literal references (`A1:INDEX(…)`).
    Range,
    /// `,` between references inside parentheses: several areas as one reference.
    Union,
    /// A space between references: the cells they share.
    Isect,
}

impl BinOp {
    pub fn text(self) -> &'static str {
        match self {
            BinOp::Add => "+",
            BinOp::Sub => "-",
            BinOp::Mul => "*",
            BinOp::Div => "/",
            BinOp::Pow => "^",
            BinOp::Concat => "&",
            BinOp::Eq => "=",
            BinOp::Ne => "<>",
            BinOp::Lt => "<",
            BinOp::Gt => ">",
            BinOp::Le => "<=",
            BinOp::Ge => ">=",
            BinOp::Range => ":",
            BinOp::Union => ",",
            BinOp::Isect => " ",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Expr {
    Num(f64),
    Str(String),
    Bool(bool),
    Err(ErrKind),
    Ref(RefExpr),
    /// `A1#`: the spill range anchored at a cell.
    Spill(RefExpr),
    /// Defined name or LET / LAMBDA variable (as written).
    Name(String),
    /// Upper-case function name.
    Func(String, Vec<Expr>),
    /// Calling a lambda value: `LAMBDA(x, x+1)(2)` or `f(2)` where f is a LET name.
    Call(Box<Expr>, Vec<Expr>),
    Neg(Box<Expr>),
    Plus(Box<Expr>),
    Percent(Box<Expr>),
    /// `@A1:A9`: the one cell of a range in the formula's own row or column (a list gives its first value).
    At(Box<Expr>),
    Bin(BinOp, Box<Expr>, Box<Expr>),
    Paren(Box<Expr>),
    Array(Vec<Vec<Expr>>),
    /// An omitted argument (`IF(A1,,2)`).
    Missing,
    /// A structured reference to a formatted table.
    Table(Box<TableRef>),
}

/// `Sheet1!Rate` as (sheet name, name); None for a name without a sheet.
pub fn split_name(n: &str) -> Option<(String, &str)> {
    let (sheet, name) = n.rsplit_once('!')?;
    let sheet = match sheet.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')) {
        Some(s) => s.replace("''", "'"),
        None => sheet.to_string(),
    };
    Some((sheet, name))
}

impl Expr {
    /// Whether a reference in it moves with the cell it is used in.
    pub fn has_relative(&self) -> bool {
        let mut any = false;
        self.refs(&mut |r, _| {
            let rel = |c: &CRef| (c.row.is_some() && !c.row_abs) || (c.col.is_some() && !c.col_abs);
            any |= !r.invalid && (rel(&r.a) || r.b.as_ref().is_some_and(rel));
        });
        any
    }

    /// The expression of a name (written as seen from A1) for the cell (row, col): relative parts move
    /// with the cell and wrap around the edges of the sheet.
    pub fn seen_from(&self, row: i64, col: i64) -> Expr {
        let mut e = self.clone();
        let one = |c: &mut CRef| {
            if let Some(r) = c.row.filter(|_| !c.row_abs) {
                c.row = Some((r as i64 + row).rem_euclid(crate::addr::MAX_ROWS as i64) as u32);
            }
            if let Some(k) = c.col.filter(|_| !c.col_abs) {
                c.col = Some((k as i64 + col).rem_euclid(crate::addr::MAX_COLS as i64) as u32);
            }
        };
        e.refs_mut(&mut |r| {
            one(&mut r.a);
            if let Some(b) = &mut r.b {
                one(b);
            }
        });
        e
    }

    /// Every reference with `$` on both parts.
    pub fn absolute(&self) -> Expr {
        let mut e = self.clone();
        let one = |c: &mut CRef| {
            c.row_abs = c.row.is_some();
            c.col_abs = c.col.is_some();
        };
        e.refs_mut(&mut |r| {
            one(&mut r.a);
            if let Some(b) = &mut r.b {
                one(b);
            }
        });
        e
    }

    /// Every reference (mutable), for adjustment.
    pub fn refs_mut(&mut self, f: &mut dyn FnMut(&mut RefExpr)) {
        match self {
            Expr::Ref(r) | Expr::Spill(r) => f(r),
            Expr::Table(t) => {
                if let Some(r) = &mut t.bound {
                    f(r)
                }
            }
            Expr::Func(_, args) => args.iter_mut().for_each(|a| a.refs_mut(f)),
            Expr::Call(callee, args) => {
                callee.refs_mut(f);
                args.iter_mut().for_each(|a| a.refs_mut(f));
            }
            Expr::Neg(e) | Expr::Plus(e) | Expr::Percent(e) | Expr::At(e) | Expr::Paren(e) => e.refs_mut(f),
            Expr::Bin(_, a, b) => {
                a.refs_mut(f);
                b.refs_mut(f);
            }
            Expr::Array(rows) => rows.iter_mut().flatten().for_each(|a| a.refs_mut(f)),
            _ => {}
        }
    }

    pub fn refs(&self, f: &mut dyn FnMut(&RefExpr, bool)) {
        match self {
            Expr::Ref(r) => f(r, false),
            Expr::Spill(r) => f(r, true),
            Expr::Table(t) => {
                if let Some(r) = &t.bound {
                    f(r, false)
                }
            }
            Expr::Func(_, args) => args.iter().for_each(|a| a.refs(f)),
            Expr::Call(callee, args) => {
                callee.refs(f);
                args.iter().for_each(|a| a.refs(f));
            }
            Expr::Neg(e) | Expr::Plus(e) | Expr::Percent(e) | Expr::At(e) | Expr::Paren(e) => e.refs(f),
            Expr::Bin(_, a, b) => {
                a.refs(f);
                b.refs(f);
            }
            Expr::Array(rows) => rows.iter().flatten().for_each(|a| a.refs(f)),
            _ => {}
        }
    }

    /// Visits every node.
    pub fn walk(&self, f: &mut dyn FnMut(&Expr)) {
        f(self);
        match self {
            Expr::Func(_, args) => args.iter().for_each(|a| a.walk(f)),
            Expr::Call(callee, args) => {
                callee.walk(f);
                args.iter().for_each(|a| a.walk(f));
            }
            Expr::Neg(e) | Expr::Plus(e) | Expr::Percent(e) | Expr::At(e) | Expr::Paren(e) => e.walk(f),
            Expr::Bin(_, a, b) => {
                a.walk(f);
                b.walk(f);
            }
            Expr::Array(rows) => rows.iter().flatten().for_each(|a| a.walk(f)),
            _ => {}
        }
    }

    pub fn walk_mut(&mut self, f: &mut dyn FnMut(&mut Expr)) {
        f(self);
        match self {
            Expr::Func(_, args) => args.iter_mut().for_each(|a| a.walk_mut(f)),
            Expr::Call(callee, args) => {
                callee.walk_mut(f);
                args.iter_mut().for_each(|a| a.walk_mut(f));
            }
            Expr::Neg(e) | Expr::Plus(e) | Expr::Percent(e) | Expr::At(e) | Expr::Paren(e) => e.walk_mut(f),
            Expr::Bin(_, a, b) => {
                a.walk_mut(f);
                b.walk_mut(f);
            }
            Expr::Array(rows) => rows.iter_mut().flatten().for_each(|a| a.walk_mut(f)),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn round(text: &str) -> String {
        print(&parse(text).unwrap_or_else(|e| panic!("{text}: {e}")))
    }

    #[test]
    fn parse_and_print() {
        for f in [
            "SUM(A1:B3)",
            "$A$1+B$2*$C3",
            "Sheet2!A1",
            "'My sheet'!A1:B2",
            "A:A",
            "$3:$5",
            "-2^2",
            "50%",
            "\"a\"\"b\"&C1",
            "IF(A1>=1,\"yes\",FALSE)",
            "{1,2;3,4}",
            "SUM(Total)",
            "A1#",
            "IF(A1,,2)",
            "LAMBDA(x,x+1)(2)",
            "#REF!+1",
            "(1+2)*3",
            "A1<>B1",
            "NORM.S.DIST(1,TRUE)",
            "A1:INDEX(B:B,3)",
            "시트1!A1+이름",
        ] {
            assert_eq!(round(f), f, "{f}");
        }
        assert_eq!(round("sum( a1 , 2 )"), "SUM(A1,2)");
        assert_eq!(round("_xlfn.XLOOKUP(1,A:A,B:B)"), "XLOOKUP(1,A:A,B:B)");
        assert_eq!(round("Sheet1!A1:Sheet1!B2"), "Sheet1!A1:B2");
        for f in ["SUM((A1:A2,B1))", "SUM(A1:B2 B1:B3)", "Sheet1:Sheet3!A1", "'My 1:My 3'!A1:B2", "[Book.xlsx]Sheet1!A1", "'C:\\a\\[My book.xlsx]S 1'!$A$1", "@A1:A3*2", "@Total", "Sheet1!Total", "'My sheet'!Total+1", "(A1:C1 B1:B3,D4)"] {
            assert_eq!(round(f), f, "{f}");
        }
        assert_eq!(round("_xlfn.SINGLE(A1:A3)"), "@A1:A3");
        assert_eq!(round("_xlfn.ANCHORARRAY(A1)"), "A1#");
        assert_eq!(round("@A1"), "A1");
        assert_eq!(round("SUM( A1 , B1 )  + 1"), "SUM(A1,B1)+1");
        assert_eq!(round("SUM(A1~B1)"), "SUM((A1,B1))");
        assert!(parse("A1 3").is_err());
        assert!(parse("SUM(").is_err());
        assert!(parse("1+").is_err());
    }

    #[test]
    fn precedence() {
        match parse("1+2*3").unwrap() {
            Expr::Bin(BinOp::Add, _, b) => assert!(matches!(*b, Expr::Bin(BinOp::Mul, _, _))),
            other => panic!("{other:?}"),
        }
        match parse("-2^2").unwrap() {
            Expr::Bin(BinOp::Pow, a, _) => assert!(matches!(*a, Expr::Neg(_))),
            other => panic!("{other:?}"),
        }
        match parse("1&2=\"12\"").unwrap() {
            Expr::Bin(BinOp::Eq, a, _) => assert!(matches!(*a, Expr::Bin(BinOp::Concat, _, _))),
            other => panic!("{other:?}"),
        }
    }
}
