//! Files keep formulas by the older rule: outside array formulas, a range where one value is wanted means the
//! cell in the formula's own row or column. `mark` writes that out with `@`, so such a formula gives the same here;
//! `needs_array` tells which of our formulas have to be stored as array formulas, so that other programs do not
//! apply the rule to them.

use super::{BinOp, Expr, RefExpr};

/// Functions whose arguments are all single values.
const SCALAR: &[&str] = &[
    "ABS", "ACOS", "ACOSH", "ACOT", "ACOTH", "ASIN", "ASINH", "ATAN", "ATAN2", "ATANH", "CEILING", "CHAR", "CLEAN", "CODE", "COMBIN", "COS",
    "COSH", "COT", "COTH", "CSC", "CSCH", "DATE", "DATEVALUE", "DAY", "DAYS360", "DEGREES", "DOLLAR", "EVEN", "EXACT", "EXP", "FACT", "FIND",
    "FINDB", "FIXED", "FLOOR", "HOUR", "INT", "ISBLANK", "ISERR", "ISERROR", "ISLOGICAL", "ISNA", "ISNONTEXT", "ISNUMBER", "ISTEXT", "LEFT",
    "LEFTB", "LEN", "LENB", "LN", "LOG", "LOG10", "LOWER", "MID", "MIDB", "MINUTE", "MOD", "MONTH", "NOT", "ODD", "PERMUT", "POWER", "PROPER",
    "RADIANS", "REPLACE", "REPT", "RIGHT", "RIGHTB", "ROUND", "ROUNDDOWN", "ROUNDUP", "SEARCH", "SEARCHB", "SEC", "SECH", "SECOND", "SIGN",
    "SIN", "SINH", "SQRT", "SUBSTITUTE", "TAN", "TANH", "TEXT", "TIME", "TIMEVALUE", "TRIM", "TRUNC", "UPPER", "VALUE", "WEEKDAY", "YEAR",
];

/// Functions that work on whole lists even outside array formulas (the lookups and the newer ones too).
const LISTS: &[&str] = &[
    "SUMPRODUCT", "MMULT", "MDETERM", "MINVERSE", "TRANSPOSE", "LOOKUP", "FREQUENCY", "LINEST", "LOGEST", "TREND", "GROWTH", "LET", "LAMBDA", "MAP",
    "REDUCE", "SCAN", "MAKEARRAY", "BYROW", "BYCOL", "FILTER", "SORT", "SORTBY", "UNIQUE", "XLOOKUP", "XMATCH", "SEQUENCE", "RANDARRAY", "TAKE",
    "DROP", "VSTACK", "HSTACK", "CHOOSECOLS", "CHOOSEROWS", "TOCOL", "TOROW", "WRAPROWS", "WRAPCOLS", "EXPAND", "GROUPBY", "PIVOTBY",
    "TRIMRANGE", "TEXTSPLIT", "AGGREGATE", "MODE.MULT", "SINGLE", "MUNIT", "PERCENTOF",
];

/// The arguments of `name` that take one value (the others take ranges).
fn one_value(name: &str, i: usize) -> bool {
    match name {
        "IF" => i == 0,
        "VLOOKUP" | "HLOOKUP" => i != 1,
        "MATCH" => i != 1,
        "INDEX" => i > 0,
        "OFFSET" => i > 0,
        "COUNTIF" | "SUMIF" | "AVERAGEIF" => i == 1,
        "SUMIFS" | "AVERAGEIFS" | "MAXIFS" | "MINIFS" => i > 0 && i.is_multiple_of(2),
        "COUNTIFS" => i % 2 == 1,
        "LARGE" | "SMALL" | "PERCENTILE" | "QUARTILE" | "PERCENTRANK" => i > 0,
        "RANK" => i != 1,
        "INDIRECT" | "ADDRESS" => true,
        "CHOOSE" => i == 0,
        "PMT" | "PV" | "FV" | "NPER" | "RATE" | "SLN" | "SYD" | "DDB" | "DB" | "IPMT" | "PPMT" => true,
        _ => SCALAR.contains(&name),
    }
}

fn area(r: &RefExpr) -> bool {
    r.b.is_some_and(|b| b.row != r.a.row || b.col != r.a.col || b.row.is_none() || b.col.is_none())
}

/// `names`: whether a defined name stands for more than one cell.
struct Mark<'a> {
    names: &'a dyn Fn(&str) -> bool,
    n: usize,
}

impl Mark<'_> {
    /// `one`: a single value is wanted here.
    fn go(&mut self, e: &mut Expr, one: bool) {
        match e {
            Expr::Ref(r) if one && !r.invalid && area(r) => self.wrap(e),
            Expr::Table(t) if one && t.bound.as_ref().is_some_and(area) => self.wrap(e),
            Expr::Name(n) if one && (self.names)(n) => self.wrap(e),
            Expr::Bin(BinOp::Range | BinOp::Union | BinOp::Isect, ..) => {
                if one {
                    self.wrap(e);
                }
            }
            Expr::Bin(_, a, b) => {
                self.go(a, true);
                self.go(b, true);
            }
            Expr::Neg(x) | Expr::Percent(x) => self.go(x, true),
            Expr::Plus(x) | Expr::Paren(x) => self.go(x, one),
            Expr::Func(name, args) => {
                if LISTS.contains(&name.as_str()) {
                    return;
                }
                let name = name.clone();
                let through = matches!(name.as_str(), "IF" | "CHOOSE" | "IFERROR");
                for (i, a) in args.iter_mut().enumerate() {
                    self.go(a, one_value(&name, i) || (through && one));
                }
                if one && matches!(name.as_str(), "OFFSET" | "INDIRECT" | "INDEX") && !matches!(args.last(), Some(Expr::Num(_)) if name == "INDEX") {
                    self.wrap(e);
                }
            }
            _ => {}
        }
    }

    fn wrap(&mut self, e: &mut Expr) {
        self.n += 1;
        let x = std::mem::replace(e, Expr::Missing);
        *e = Expr::At(Box::new(x));
    }
}

/// Marks the ranges that stand for one value in a formula that is no array formula. Returns whether any was.
pub fn mark(e: &mut Expr, names: &dyn Fn(&str) -> bool) -> bool {
    let mut m = Mark { names, n: 0 };
    m.go(e, true);
    m.n > 0
}

/// Whether the older rule would change what the formula gives.
pub fn needs_array(e: &Expr, names: &dyn Fn(&str) -> bool) -> bool {
    let mut e = e.clone();
    // A function that may give a range is no reason by itself.
    let mut m = Mark { names, n: 0 };
    m.go(&mut e, true);
    if m.n == 0 {
        return false;
    }
    let mut only = true;
    e.walk(&mut |x| {
        if let Expr::At(x) = x {
            only &= matches!(**x, Expr::Func(..));
        }
    });
    !only
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::formula::{parse, print};

    #[test]
    fn older_formulas_take_the_cell_of_their_row() {
        let m = |f: &str| {
            let mut e = parse(f).unwrap();
            mark(&mut e, &|n| n == "Rates");
            print(&e)
        };
        assert_eq!(m("A1:A3*2"), "@A1:A3*2");
        assert_eq!(m("SUM(A1:A3)"), "SUM(A1:A3)");
        assert_eq!(m("SUM(A1:A3*B1:B3)"), "SUM(@A1:A3*@B1:B3)");
        assert_eq!(m("SUMPRODUCT(A1:A3*B1:B3)"), "SUMPRODUCT(A1:A3*B1:B3)");
        assert_eq!(m("VLOOKUP(A:A,D1:E9,2,FALSE)"), "VLOOKUP(@A:A,D1:E9,2,FALSE)");
        assert_eq!(m("Rates*2+Other"), "@Rates*2+Other");
        assert_eq!(m("IF(A1:A3>1,B1:B3,0)"), "IF(@A1:A3>1,@B1:B3,0)");
        assert_eq!(m("COUNTIF(A1:A9,B1:B9)"), "COUNTIF(A1:A9,@B1:B9)");
        assert_eq!(m("INDEX(A1:A9,3)"), "INDEX(A1:A9,3)");
        assert!(needs_array(&parse("SUM(A1:A3*2)").unwrap(), &|_| false));
        assert!(!needs_array(&parse("SUM(A1:A3)*2").unwrap(), &|_| false));
        assert!(!needs_array(&parse("OFFSET(A1,1,0)+1").unwrap(), &|_| false));
    }
}
