//! Formulas of a binary workbook: their tokens as the text a package formula has, and back.

use super::records::{Body, Cur};
use crate::formula::structured::{TableArea, TableRef};
use crate::formula::{self, BinOp, CRef, Expr, RefExpr};
use crate::io::xls_write::FUNCS;
use crate::value::ErrKind;

pub const ROWS: u32 = 1_048_576;
pub const COLS: u32 = 16_384;

/// The functions that have a number only in this format: (name, number, count of arguments or -1).
#[rustfmt::skip]
const MORE_FUNCS: &[(&str, u16, i8)] = &[
    ("USDOLLAR", 204, -1), ("FINDB", 205, -1), ("SEARCHB", 206, -1), ("REPLACEB", 207, 4), ("LEFTB", 208, -1), ("RIGHTB", 209, -1),
    ("MIDB", 210, 3), ("LENB", 211, 1), ("DATESTRING", 352, 1), ("NUMBERSTRING", 353, 2), ("GETPIVOTDATA", 358, -1),
    ("PHONETIC", 360, 1), ("THAIDAYOFWEEK", 369, 1), ("THAIDIGIT", 370, 1), ("THAIMONTHOFYEAR", 371, 1), ("THAINUMSOUND", 372, 1),
    ("THAINUMSTRING", 373, 1), ("THAISTRINGLENGTH", 374, 1), ("ISTHAIDIGIT", 375, 1), ("ROUNDBAHTDOWN", 376, 1),
    ("ROUNDBAHTUP", 377, 1), ("THAIYEAR", 378, 1), ("RTD", 379, -1), ("CUBEVALUE", 380, -1), ("CUBEMEMBER", 381, -1),
    ("CUBEMEMBERPROPERTY", 382, 3), ("CUBERANKEDMEMBER", 383, -1), ("HEX2BIN", 384, -1), ("HEX2DEC", 385, 1), ("HEX2OCT", 386, -1),
    ("DEC2BIN", 387, -1), ("DEC2HEX", 388, -1), ("DEC2OCT", 389, -1), ("OCT2BIN", 390, -1), ("OCT2HEX", 391, -1),
    ("OCT2DEC", 392, 1), ("BIN2DEC", 393, 1), ("BIN2OCT", 394, -1), ("BIN2HEX", 395, -1), ("IMSUB", 396, 2), ("IMDIV", 397, 2),
    ("IMPOWER", 398, 2), ("IMABS", 399, 1), ("IMSQRT", 400, 1), ("IMLN", 401, 1), ("IMLOG2", 402, 1), ("IMLOG10", 403, 1),
    ("IMSIN", 404, 1), ("IMCOS", 405, 1), ("IMEXP", 406, 1), ("IMARGUMENT", 407, 1), ("IMCONJUGATE", 408, 1), ("IMAGINARY", 409, 1),
    ("IMREAL", 410, 1), ("COMPLEX", 411, -1), ("IMSUM", 412, -1), ("IMPRODUCT", 413, -1), ("SERIESSUM", 414, 4),
    ("FACTDOUBLE", 415, 1), ("SQRTPI", 416, 1), ("QUOTIENT", 417, 2), ("DELTA", 418, -1), ("GESTEP", 419, -1), ("ISEVEN", 420, 1),
    ("ISODD", 421, 1), ("MROUND", 422, 2), ("ERF", 423, -1), ("ERFC", 424, 1), ("BESSELJ", 425, 2), ("BESSELK", 426, 2),
    ("BESSELY", 427, 2), ("BESSELI", 428, 2), ("XIRR", 429, -1), ("XNPV", 430, 3), ("PRICEMAT", 431, -1), ("YIELDMAT", 432, -1),
    ("INTRATE", 433, -1), ("RECEIVED", 434, -1), ("DISC", 435, -1), ("PRICEDISC", 436, -1), ("YIELDDISC", 437, -1),
    ("TBILLEQ", 438, 3), ("TBILLPRICE", 439, 3), ("TBILLYIELD", 440, 3), ("PRICE", 441, -1), ("YIELD", 442, -1),
    ("DOLLARDE", 443, 2), ("DOLLARFR", 444, 2), ("NOMINAL", 445, 2), ("EFFECT", 446, 2), ("CUMPRINC", 447, 6), ("CUMIPMT", 448, 6),
    ("EDATE", 449, 2), ("EOMONTH", 450, 2), ("YEARFRAC", 451, -1), ("COUPDAYBS", 452, -1), ("COUPDAYS", 453, -1),
    ("COUPDAYSNC", 454, -1), ("COUPNCD", 455, -1), ("COUPNUM", 456, -1), ("COUPPCD", 457, -1), ("DURATION", 458, -1),
    ("MDURATION", 459, -1), ("ODDLPRICE", 460, -1), ("ODDLYIELD", 461, -1), ("ODDFPRICE", 462, -1), ("ODDFYIELD", 463, -1),
    ("RANDBETWEEN", 464, 2), ("WEEKNUM", 465, -1), ("AMORDEGRC", 466, -1), ("AMORLINC", 467, -1), ("CONVERT", 468, 3),
    ("ACCRINT", 469, -1), ("ACCRINTM", 470, -1), ("WORKDAY", 471, -1), ("NETWORKDAYS", 472, -1), ("GCD", 473, -1),
    ("MULTINOMIAL", 474, -1), ("LCM", 475, -1), ("FVSCHEDULE", 476, 2), ("CUBEKPIMEMBER", 477, -1), ("CUBESET", 478, -1),
    ("CUBESETCOUNT", 479, 1), ("IFERROR", 480, 2), ("COUNTIFS", 481, -1), ("SUMIFS", 482, -1), ("AVERAGEIF", 483, -1),
    ("AVERAGEIFS", 484, -1),
];

fn func_named(name: &str) -> Option<(u16, i8)> {
    FUNCS.iter().chain(MORE_FUNCS).find(|f| f.0 == name).map(|f| (f.1, f.2))
}
fn func_numbered(n: u16) -> Option<(&'static str, i8)> {
    FUNCS.iter().chain(MORE_FUNCS).find(|f| f.1 == n).map(|f| (f.0, f.2))
}

pub fn err_code(e: ErrKind) -> u8 {
    match e {
        ErrKind::Null => 0x00,
        ErrKind::Div0 => 0x07,
        ErrKind::Value => 0x0F,
        ErrKind::Ref => 0x17,
        ErrKind::Name => 0x1D,
        ErrKind::Num => 0x24,
        ErrKind::NA => 0x2A,
        ErrKind::Spill | ErrKind::Calc | ErrKind::Circ => 0x0F,
    }
}
pub fn err_text(code: u8) -> &'static str {
    match code {
        0x00 => "#NULL!",
        0x07 => "#DIV/0!",
        0x0F => "#VALUE!",
        0x17 => "#REF!",
        0x1D => "#NAME?",
        0x24 => "#NUM!",
        0x2B => "#GETTING_DATA",
        _ => "#N/A",
    }
}

// ───────────────────────── the book around a formula

/// A formatted table as formulas know it.
#[derive(Clone, Default)]
pub struct TableInfo {
    pub id: u32,
    pub name: String,
    pub columns: Vec<String>,
    /// The sheet it stands on.
    pub sheet: u32,
}

/// What a sheet reference leads to: the book it names, and its first and last sheet there.
#[derive(Clone, Copy, PartialEq)]
pub struct Extern {
    pub book: u32,
    pub first: i32,
    pub last: i32,
}

/// Another workbook formulas refer to.
#[derive(Clone, Default)]
pub struct Linked {
    pub sheets: Vec<String>,
    pub names: Vec<String>,
}

/// The books of the reference list.
#[derive(Clone, Copy, PartialEq)]
pub enum Source {
    /// This workbook.
    Own,
    /// The n-th linked workbook (from 1).
    Link(usize),
    /// Functions of an add-in.
    Addin,
}

#[derive(Clone, Default)]
pub struct DefName {
    pub name: String,
    /// The sheet it belongs to; None: the whole book.
    pub scope: Option<u32>,
}

/// What the formulas of a book name.
#[derive(Default)]
pub struct Book {
    pub sheets: Vec<String>,
    /// The defined names in their order; behind them those formulas made necessary
    /// (newer functions, functions of macros, variables).
    pub names: Vec<DefName>,
    pub externs: Vec<Extern>,
    pub sources: Vec<Source>,
    pub links: Vec<Linked>,
    pub tables: Vec<TableInfo>,
    /// The book is one of this program's: an area where one value is wanted means the cell beside the formula.
    /// (In other books the reader finds these places itself.)
    pub own: bool,
}

// ───────────────────────── reading

/// A stored formula.
#[derive(Clone, Default, PartialEq, Debug)]
pub struct Tokens {
    pub rgce: Vec<u8>,
    pub rgcb: Vec<u8>,
}

/// The formula `#NAME?`: what a name without a meaning holds.
pub fn unknown() -> Tokens {
    Tokens { rgce: vec![0x1C, 0x1D], rgcb: vec![] }
}

/// A formula as it stands in a record.
pub fn tokens(c: &mut Cur) -> Tokens {
    let n = c.u32() as usize;
    let rgce = c.take(n).to_vec();
    let m = c.u32() as usize;
    Tokens { rgce, rgcb: c.take(m).to_vec() }
}

/// How firmly a piece of text holds together: an operand.
const ATOM: u8 = 9;

struct Place {
    r: u32,
    c: u32,
    rr: bool,
    cr: bool,
}

fn place(row: u32, col: u16, base: (u32, u32), moved: bool) -> Place {
    let (cr, rr) = (col & 0x4000 != 0, col & 0x8000 != 0);
    let (mut r, mut c) = (row & (ROWS - 1), (col & 0x3FFF) as u32);
    if moved && rr {
        r = (r + base.0) & (ROWS - 1);
    }
    if moved && cr {
        c = (c + base.1) & (COLS - 1);
    }
    Place { r, c, rr, cr }
}

fn cref(p: &Place) -> CRef {
    CRef { row: Some(p.r), col: Some(p.c), row_abs: !p.rr, col_abs: !p.cr }
}

fn cell_text(p: &Place) -> String {
    formula::print_file(&Expr::Ref(RefExpr { sheet: None, a: cref(p), b: None, invalid: false }))
}

fn area_text(a: &Place, b: &Place) -> String {
    let (mut x, mut y) = (cref(a), cref(b));
    if a.r == 0 && b.r == ROWS - 1 {
        (x.row, y.row) = (None, None);
    } else if a.c == 0 && b.c == COLS - 1 {
        (x.col, y.col) = (None, None);
    }
    formula::print_file(&Expr::Ref(RefExpr { sheet: None, a: x, b: Some(y), invalid: false }))
}

/// A sheet name in front of a name or reference, in quotes when it needs them.
pub fn quoted(name: &str) -> String {
    let mut c = name.chars();
    let simple = c.next().is_some_and(|c| c.is_alphabetic() || c == '_') && c.all(|c| c.is_alphanumeric() || c == '_') && crate::addr::parse_cell(name).is_none();
    if simple {
        name.to_string()
    } else {
        format!("'{}'", name.replace('\'', "''"))
    }
}

impl Book {
    /// `Sheet1!`, `'Jan:Mar'!`, `'[1]Sheet1'!`; None: it leads nowhere any more.
    fn prefix(&self, ixti: u16) -> Option<String> {
        let x = self.externs.get(ixti as usize)?;
        let (first, last) = (usize::try_from(x.first).ok()?, usize::try_from(x.last).ok()?);
        let (list, book) = match self.sources.get(x.book as usize)? {
            Source::Own => (&self.sheets, String::new()),
            Source::Link(n) => (&self.links.get(n - 1)?.sheets, format!("[{n}]")),
            Source::Addin => return None,
        };
        let a = list.get(first)?;
        if last == first && book.is_empty() {
            return Some(quoted(a) + "!");
        }
        let name = if last == first { format!("{book}{a}") } else { format!("{book}{a}:{}", list.get(last)?) };
        Some(format!("'{}'!", name.replace('\'', "''")))
    }

    /// A defined name by its number (from 1), for a formula of the sheet `home`.
    fn name(&self, i: u32, home: Option<u32>) -> Option<String> {
        let n = self.names.get((i as usize).checked_sub(1)?)?;
        Some(match n.scope {
            Some(s) if Some(s) != home => format!("{}!{}", quoted(self.sheets.get(s as usize)?), n.name),
            _ => n.name.clone(),
        })
    }

    fn table_text(&self, c: &mut Cur) -> String {
        c.u16();
        let flags = c.u16();
        let id = c.u32();
        let (c1, c2) = (c.u16() as usize, c.u16() as usize);
        let Some(t) = self.tables.iter().find(|t| t.id == id).filter(|_| flags & 0x3000 == 0) else { return "#REF!".into() };
        let col = |i: usize| {
            let s = t.columns.get(i).cloned().unwrap_or_default();
            s.chars().flat_map(|ch| if matches!(ch, '[' | ']' | '#' | '\'') { vec!['\'', ch] } else { vec![ch] }).collect::<String>()
        };
        let mut parts: Vec<String> = match (flags >> 2) & 0x1F {
            0x01 => vec!["[#All]".into()],
            0x02 => vec!["[#Headers]".into()],
            0x06 => vec!["[#Headers]".into(), "[#Data]".into()],
            0x08 => vec!["[#Totals]".into()],
            0x0C => vec!["[#Data]".into(), "[#Totals]".into()],
            0x10 => vec!["[#This Row]".into()],
            _ => vec![],
        };
        match flags & 3 {
            1 => parts.push(format!("[{}]", col(c1))),
            2 => parts.push(format!("[{}]:[{}]", col(c1), col(c2))),
            _ => {}
        }
        match parts.len() {
            0 => format!("{}[]", t.name),
            1 if flags & 3 != 2 => format!("{}{}", t.name, parts[0]),
            _ => format!("{}[{}]", t.name, parts.join(",")),
        }
    }

    /// A formula as text. `base`: the cell relative places are counted from; `home`: the sheet it stands on.
    pub fn text(&self, f: &Tokens, base: (u32, u32), home: Option<u32>) -> Option<String> {
        let mut st: Vec<(String, u8)> = Vec::new();
        let mut c = Cur::new(&f.rgce);
        let mut extra = Cur::new(&f.rgcb);
        let single = |t: u8, s: String| if self.own && home.is_some() && t & 0x60 == 0x40 { format!("_xlfn.SINGLE({s})") } else { s };
        let wrap = |s: &(String, u8), min: u8| if s.1 < min { format!("({})", s.0) } else { s.0.clone() };
        while c.left() > 0 {
            let t = c.u8();
            let item = match t {
                0x03..=0x11 => {
                    let b = st.pop()?;
                    let a = st.pop()?;
                    let (op, prec) = match t {
                        0x03 => ("+", 3),
                        0x04 => ("-", 3),
                        0x05 => ("*", 4),
                        0x06 => ("/", 4),
                        0x07 => ("^", 5),
                        0x08 => ("&", 2),
                        0x09 => ("<", 1),
                        0x0A => ("<=", 1),
                        0x0B => ("=", 1),
                        0x0C => (">=", 1),
                        0x0D => (">", 1),
                        0x0E => ("<>", 1),
                        0x0F => (" ", 8),
                        0x10 => (",", 0),
                        _ => (":", 8),
                    };
                    let text = format!("{}{op}{}", wrap(&a, prec), wrap(&b, prec + 1));
                    (text, prec)
                }
                0x12 | 0x13 => {
                    let a = st.pop()?;
                    (format!("{}{}", if t == 0x12 { "+" } else { "-" }, wrap(&a, 6)), 7)
                }
                0x14 => {
                    let a = st.pop()?;
                    (format!("{}%", wrap(&a, 6)), 6)
                }
                0x15 => {
                    let a = st.pop()?;
                    (format!("({})", a.0), ATOM)
                }
                0x16 => (String::new(), ATOM),
                0x17 => {
                    let n = c.u16() as usize;
                    (format!("\"{}\"", c.chars(n).replace('"', "\"\"")), ATOM)
                }
                0x18 => match c.u8() {
                    0x19 => (self.table_text(&mut c), ATOM),
                    0x1D => (format!("pvx_{}_", c.u32()), ATOM),
                    _ => return None,
                },
                0x19 => {
                    let kind = c.u8();
                    let data = c.u16() as usize;
                    if kind & 0x04 != 0 {
                        c.take((data + 1) * 2);
                    }
                    if kind & 0x10 == 0 {
                        continue;
                    }
                    let a = st.pop()?;
                    (format!("SUM({})", a.0), ATOM)
                }
                0x1C => (err_text(c.u8()).into(), ATOM),
                0x1D => (if c.u8() == 1 { "TRUE" } else { "FALSE" }.into(), ATOM),
                0x1E => (c.u16().to_string(), ATOM),
                0x1F => (crate::value::num_text(c.f64()), ATOM),
                0x20..=0x7F => match (t & 0x1F) | 0x20 {
                    0x20 => {
                        c.take(14);
                        (array_text(&mut extra)?, ATOM)
                    }
                    0x21 => {
                        let (name, n) = func_numbered(c.u16())?;
                        let args = st.split_off(st.len().checked_sub(n.max(0) as usize)?);
                        (call_text(name, &args), ATOM)
                    }
                    0x22 => {
                        let n = (c.u8() & 0x7F) as usize;
                        let i = c.u16() & 0x7FFF;
                        let mut args = st.split_off(st.len().checked_sub(n)?);
                        if i == 255 {
                            if args.is_empty() {
                                return None;
                            }
                            let name = args.remove(0).0;
                            (call_text(&name, &args), ATOM)
                        } else {
                            (call_text(func_numbered(i)?.0, &args), ATOM)
                        }
                    }
                    0x23 => (self.name(c.u32(), home)?, ATOM),
                    k @ (0x24 | 0x2C) => {
                        let (r, col) = (c.u32(), c.u16());
                        (cell_text(&place(r, col, base, k == 0x2C)), ATOM)
                    }
                    k @ (0x25 | 0x2D) => {
                        let (r1, r2, c1, c2) = (c.u32(), c.u32(), c.u16(), c.u16());
                        let moved = k == 0x2D;
                        (single(t, area_text(&place(r1, c1, base, moved), &place(r2, c2, base, moved))), ATOM)
                    }
                    0x26..=0x28 => {
                        c.take(6);
                        continue;
                    }
                    0x29 | 0x2E | 0x2F => {
                        c.take(2);
                        continue;
                    }
                    0x2A => {
                        c.take(6);
                        ("#REF!".into(), ATOM)
                    }
                    0x2B => {
                        c.take(12);
                        ("#REF!".into(), ATOM)
                    }
                    0x39 => {
                        let (ixti, i) = (c.u16() as usize, c.u32());
                        let x = self.externs.get(ixti)?;
                        let text = match self.sources.get(x.book as usize)? {
                            Source::Own => self.name(i, home)?,
                            Source::Link(n) => format!("[{n}]!{}", self.links.get(n - 1)?.names.get((i as usize).checked_sub(1)?)?),
                            Source::Addin => return None,
                        };
                        (text, ATOM)
                    }
                    0x3A => {
                        let (ixti, r, col) = (c.u16(), c.u32(), c.u16());
                        (self.prefix(ixti).map_or("#REF!".into(), |p| p + &cell_text(&place(r, col, base, false))), ATOM)
                    }
                    0x3B => {
                        let (ixti, r1, r2, c1, c2) = (c.u16(), c.u32(), c.u32(), c.u16(), c.u16());
                        (self.prefix(ixti).map_or("#REF!".into(), |p| single(t, p + &area_text(&place(r1, c1, base, false), &place(r2, c2, base, false)))), ATOM)
                    }
                    0x3C => {
                        c.take(8);
                        ("#REF!".into(), ATOM)
                    }
                    0x3D => {
                        c.take(14);
                        ("#REF!".into(), ATOM)
                    }
                    _ => return None,
                },
                _ => return None,
            };
            st.push(item);
        }
        let last = st.pop()?;
        st.is_empty().then_some(last.0)
    }
}

fn call_text(name: &str, args: &[(String, u8)]) -> String {
    // (A list of areas is one argument.)
    format!("{name}({})", args.iter().map(|a| if a.1 == 0 { format!("({})", a.0) } else { a.0.clone() }).collect::<Vec<_>>().join(","))
}

fn array_text(c: &mut Cur) -> Option<String> {
    let (rows, cols) = (c.u32(), c.u32());
    if rows == 0 || cols == 0 || rows as u64 * cols as u64 > c.left() as u64 {
        return None;
    }
    let mut out = String::from("{");
    for r in 0..rows {
        for k in 0..cols {
            if k > 0 {
                out.push(',');
            } else if r > 0 {
                out.push(';');
            }
            match c.u8() {
                0 => out += &crate::value::num_text(c.f64()),
                1 => {
                    let n = c.u16() as usize;
                    out += &format!("\"{}\"", c.chars(n).replace('"', "\"\""));
                }
                2 => out += if c.u8() == 1 { "TRUE" } else { "FALSE" },
                4 => {
                    out += err_text(c.u8());
                    c.take(3);
                }
                _ => return None,
            }
        }
    }
    Some(out + "}")
}

// ───────────────────────── writing

/// What a place in a formula takes: a reference, one value, or a whole list of values.
#[derive(Clone, Copy, PartialEq)]
pub enum Want {
    Ref,
    Value,
    Array,
}

impl Want {
    fn bits(self) -> u8 {
        match self {
            Want::Ref => 0x20,
            Want::Value => 0x40,
            Want::Array => 0x60,
        }
    }
}

/// What the arguments of a function take: R, V or A each, the last one for all that follow
/// (those behind a bracket take turns).
fn takes(name: &str) -> &'static str {
    match name {
        "IF" | "LOOKUP" | "MATCH" => "VRR",
        "CHOOSE" | "SUBTOTAL" | "NPV" | "CELL" => "VR",
        "INDEX" | "OFFSET" | "COUNTIF" | "LARGE" | "SMALL" | "PERCENTILE" | "QUARTILE" | "PERCENTRANK" | "TRIMMEAN" | "ZTEST" | "IRR" | "MIRR" => "RV",
        "VLOOKUP" | "HLOOKUP" => "VRRV",
        "SUMIF" | "AVERAGEIF" => "RVR",
        "SUMIFS" | "AVERAGEIFS" => "R(RV",
        "COUNTIFS" => "(RV",
        "RANK" => "VRV",
        "FORECAST" => "VAA",
        "TTEST" | "PROB" => "AAV",
        "SUMPRODUCT" | "MMULT" | "MDETERM" | "MINVERSE" | "TRANSPOSE" | "CORREL" | "COVAR" | "PEARSON" | "RSQ" | "SLOPE" | "INTERCEPT" | "STEYX" | "CHITEST" | "FTEST" | "SUMX2MY2"
        | "SUMX2PY2" | "SUMXMY2" | "MODE" => "A",
        "SUM" | "AVERAGE" | "COUNT" | "COUNTA" | "MIN" | "MAX" | "PRODUCT" | "STDEV" | "STDEVP" | "VAR" | "VARP" | "MEDIAN" | "AND" | "OR" | "ROW" | "COLUMN" | "ROWS" | "COLUMNS" | "AREAS"
        | "AVEDEV" | "DEVSQ" | "SUMSQ" | "GEOMEAN" | "HARMEAN" | "SKEW" | "KURT" | "COUNTBLANK" | "ISREF" | "PHONETIC" | "MINA" | "MAXA" | "AVERAGEA" | "STDEVA" | "STDEVPA" | "VARA" | "VARPA"
        | "N" | "T" | "DCOUNT" | "DCOUNTA" | "DSUM" | "DAVERAGE" | "DMIN" | "DMAX" | "DSTDEV" | "DSTDEVP" | "DVAR" | "DVARP" | "DPRODUCT" | "DGET" | "LINEST" | "LOGEST" | "TREND" | "GROWTH"
        | "FREQUENCY" | "GETPIVOTDATA" => "R",
        // (The functions that were an add-in once take ranges.)
        _ if func_named(name).is_some_and(|f| (384..480).contains(&f.0)) => "R",
        _ if func_named(name).is_some() => "V",
        _ => "R",
    }
}

fn arg_want(spec: &str, i: usize) -> Want {
    let b = spec.as_bytes();
    let kind = match spec.find('(') {
        Some(p) if i >= p => b[p + 1 + (i - p) % (b.len() - p - 1)],
        _ => b[i.min(b.len() - 1)],
    };
    match kind {
        b'V' => Want::Value,
        b'A' => Want::Array,
        _ => Want::Ref,
    }
}

/// Where a formula stands.
#[derive(Clone, Copy)]
pub struct Where {
    /// Its sheet.
    pub sheet: u32,
    /// Relative places are counted from this cell (rules, checks of entries).
    base: Option<(u32, u32)>,
    /// References without a sheet name this one (defined names).
    named: bool,
    /// Conditional formats know neither tables nor ranges put together.
    simple: bool,
}

impl Where {
    pub fn cell(sheet: u32) -> Where {
        Where { sheet, base: None, named: false, simple: false }
    }
    pub fn rule(sheet: u32, base: (u32, u32)) -> Where {
        Where { sheet, base: Some(base), named: false, simple: true }
    }
    /// A check of entries.
    pub fn check(sheet: u32, base: (u32, u32)) -> Where {
        Where { sheet, base: Some(base), named: false, simple: false }
    }
    pub fn name(sheet: u32) -> Where {
        Where { sheet, base: None, named: true, simple: false }
    }
}

struct Enc<'a> {
    book: &'a mut Book,
    at: Where,
    out: Vec<u8>,
    extra: Vec<u8>,
}

fn same(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b) || a.to_lowercase() == b.to_lowercase()
}

impl Book {
    fn xti(&mut self, x: Extern) -> u16 {
        let i = self.externs.iter().position(|e| *e == x).unwrap_or_else(|| {
            self.externs.push(x);
            self.externs.len() - 1
        });
        i as u16
    }

    fn sheet_at(&self, name: &str) -> Option<i32> {
        self.sheets.iter().position(|s| same(s, name)).map(|i| i as i32)
    }

    fn source(&self, s: Source) -> Option<u32> {
        self.sources.iter().position(|x| *x == s).map(|i| i as u32)
    }

    /// The reference list entry of a sheet (or a span of sheets, or a sheet of a linked workbook).
    fn lead(&mut self, name: &str) -> Option<u16> {
        let (book, link, rest) = match name.strip_prefix('[').and_then(|n| n.split_once(']')) {
            Some((n, rest)) => {
                let n: usize = n.parse().ok()?;
                (self.source(Source::Link(n))?, Some(n), rest)
            }
            None => (self.source(Source::Own)?, None, name),
        };
        let at = |t: &str| match link {
            Some(n) => self.links.get(n - 1)?.sheets.iter().position(|s| same(s, t)).map(|i| i as i32),
            None => self.sheet_at(t),
        };
        let (first, last) = match at(rest) {
            Some(i) => (i, i),
            None => {
                let (a, b) = rest.split_once(':')?;
                (at(a)?, at(b)?)
            }
        };
        Some(self.xti(Extern { book, first: first.min(last), last: first.max(last) }))
    }

    /// The number of a name that only formulas use (made when it is new).
    fn helper(&mut self, name: &str) -> u32 {
        let i = self.names.iter().position(|n| n.scope.is_none() && same(&n.name, name)).unwrap_or_else(|| {
            self.names.push(DefName { name: name.to_string(), scope: None });
            self.names.len() - 1
        });
        i as u32 + 1
    }

    /// The tokens of a formula text as a package holds it; None: this format has no form for it.
    pub fn tokens(&mut self, text: &str, at: Where, want: Want) -> Option<Tokens> {
        let plain = text.replace("_xlpm.", "").replace("_xleta.", "").replace("_xlfn._xlws.", "").replace("_xlfn.", "");
        let e = crate::io::xlsx::file_names(&formula::parse(plain.trim().trim_start_matches('=')).ok()?);
        let (externs, names) = (self.externs.len(), self.names.len());
        let mut enc = Enc { book: self, at, out: Vec::new(), extra: Vec::new() };
        let ok = enc.expr(&e, want).is_some() && !enc.out.is_empty() && enc.out.len() < 16_385;
        let t = Tokens { rgce: enc.out, rgcb: enc.extra };
        if !ok {
            self.externs.truncate(externs);
            self.names.truncate(names);
            return None;
        }
        Some(t)
    }
}

impl Enc<'_> {
    fn u16(&mut self, v: u16) {
        self.out.extend(v.to_le_bytes());
    }
    fn u32(&mut self, v: u32) {
        self.out.extend(v.to_le_bytes());
    }

    fn column(&self, c: &CRef, last: bool, moved: bool) -> Option<u16> {
        let col = match c.col {
            Some(v) if v < COLS => v,
            Some(_) => return None,
            None if last => COLS - 1,
            None => 0,
        };
        let rel = c.col.is_some() && !c.col_abs;
        let col = match self.at.base.filter(|_| moved && rel) {
            Some(b) => (col + COLS - b.1) & (COLS - 1),
            None => col,
        };
        Some(col as u16 | if rel { 0x4000 } else { 0 } | if c.row.is_some() && !c.row_abs { 0x8000 } else { 0 })
    }
    fn row(&self, c: &CRef, last: bool, moved: bool) -> Option<u32> {
        let row = match c.row {
            Some(v) if v < ROWS => v,
            Some(_) => return None,
            None if last => ROWS - 1,
            None => 0,
        };
        Some(match self.at.base.filter(|_| moved && c.row.is_some() && !c.row_abs) {
            Some(b) => (row + ROWS - b.0) & (ROWS - 1),
            None => row,
        })
    }

    fn reference(&mut self, r: &RefExpr, want: Want) -> Option<()> {
        if r.invalid {
            self.out.extend([0x1C, 0x17]);
            return Some(());
        }
        let ixti = match &r.sheet {
            Some(name) => Some(self.book.lead(name)?),
            None if self.at.named => {
                let name = self.book.sheets.get(self.at.sheet as usize)?.clone();
                Some(self.book.lead(&name)?)
            }
            None => None,
        };
        if self.at.simple && ixti.is_some() {
            return None;
        }
        let a = r.a;
        let area = r.b.is_some() || a.row.is_none() || a.col.is_none();
        let b = r.b.unwrap_or(a);
        let rel = |c: &CRef| (c.row.is_some() && !c.row_abs) || (c.col.is_some() && !c.col_abs);
        // (Rules count relative places from their first cell.)
        let moved = self.at.base.is_some() && ixti.is_none() && (rel(&a) || rel(&b));
        let kind = match (ixti.is_some(), area, moved) {
            (true, false, _) => 0x1A,
            (true, true, _) => 0x1B,
            (_, false, false) => 0x04,
            (_, true, false) => 0x05,
            (_, false, true) => 0x0C,
            (_, true, true) => 0x0D,
        };
        self.out.push(kind | want.bits());
        if let Some(x) = ixti {
            self.u16(x);
        }
        self.u32(self.row(&a, false, moved)?);
        if area {
            self.u32(self.row(&b, true, moved)?);
        }
        self.u16(self.column(&a, false, moved)?);
        if area {
            self.u16(self.column(&b, true, moved)?);
        }
        Some(())
    }

    fn table(&mut self, t: &TableRef, want: Want) -> Option<()> {
        if self.at.simple {
            return None;
        }
        let name = t.table.as_deref().or(t.resolved.as_deref())?;
        let info = self.book.tables.iter().find(|x| same(&x.name, name))?;
        let col = |n: &String| info.columns.iter().position(|c| same(c, n)).map(|i| i as u16);
        let (cols, c1, c2) = match (&t.col1, &t.col2) {
            (None, _) => (0, 0, 0),
            (Some(a), None) => (1, col(a)?, col(a)?),
            (Some(a), Some(b)) => (2, col(a)?, col(b)?),
        };
        let (id, sheet) = (info.id, info.sheet as i32);
        let rows: u16 = match t.area {
            TableArea::Data => 0x00,
            TableArea::All => 0x01,
            TableArea::Headers => 0x02,
            TableArea::HeadersData => 0x06,
            TableArea::Totals => 0x08,
            TableArea::DataTotals => 0x0C,
            TableArea::ThisRow => 0x10,
        };
        let book = self.book.source(Source::Own)?;
        let ixti = self.book.xti(Extern { book, first: sheet, last: sheet });
        let kind: u16 = match want {
            Want::Ref => 1,
            Want::Value => 2,
            Want::Array => 3,
        };
        self.out.extend([0x18, 0x19]);
        self.u16(ixti);
        self.u16(cols | rows << 2 | kind << 10);
        self.u32(id);
        self.u16(c1);
        self.u16(c2);
        Some(())
    }

    fn join(&mut self, op: &BinOp, a: &Expr, b: &Expr) -> Option<()> {
        for x in [a, b] {
            match x {
                Expr::Bin(o @ (BinOp::Range | BinOp::Union | BinOp::Isect), a, b) => self.join(o, a, b)?,
                Expr::Ref(_) | Expr::Name(_) | Expr::Func(..) | Expr::Paren(_) | Expr::Table(_) | Expr::Spill(_) => self.expr(x, Want::Ref)?,
                _ => return None,
            }
        }
        self.out.push(match op {
            BinOp::Range => 0x11,
            BinOp::Union => 0x10,
            _ => 0x0F,
        });
        Some(())
    }

    fn name_token(&mut self, i: u32, want: Want) {
        self.out.push(0x03 | want.bits());
        self.u32(i);
    }

    /// A function that has no number: its name goes first, then the arguments.
    fn named_call(&mut self, name: &str, args: &[Expr], want: Want) -> Option<()> {
        if args.len() > 253 || self.at.simple && name == "_xlfn.LAMBDA" {
            return None;
        }
        let i = self.book.helper(name);
        self.name_token(i, Want::Ref);
        for a in args {
            self.expr(a, if want == Want::Array { Want::Array } else { Want::Ref })?;
        }
        self.out.push(0x02 | if want == Want::Array { 0x60 } else { 0x40 });
        self.out.push(args.len() as u8 + 1);
        self.u16(255);
        Some(())
    }

    fn expr(&mut self, e: &Expr, want: Want) -> Option<()> {
        // What stands beside an operator is a value, or a list of them.
        let inner = if want == Want::Array { Want::Array } else { Want::Value };
        match e {
            Expr::Num(n) => {
                if n.fract() == 0.0 && *n >= 0.0 && *n <= 65535.0 {
                    self.out.push(0x1E);
                    self.u16(*n as u16);
                } else {
                    self.out.push(0x1F);
                    self.out.extend(n.to_le_bytes());
                }
            }
            Expr::Str(s) => {
                let u: Vec<u16> = s.encode_utf16().collect();
                if u.len() > 255 {
                    return None;
                }
                self.out.push(0x17);
                self.u16(u.len() as u16);
                self.out.extend(u.iter().flat_map(|x| x.to_le_bytes()));
            }
            Expr::Bool(b) => self.out.extend([0x1D, *b as u8]),
            Expr::Err(k) => self.out.extend([0x1C, err_code(*k)]),
            Expr::Ref(r) => self.reference(r, want)?,
            Expr::Table(t) => self.table(t, want)?,
            Expr::Missing => self.out.push(0x16),
            Expr::Paren(x) => {
                self.expr(x, want)?;
                self.out.push(0x15);
            }
            Expr::Neg(x) | Expr::Plus(x) | Expr::Percent(x) => {
                self.expr(x, inner)?;
                self.out.push(match e {
                    Expr::Neg(_) => 0x13,
                    Expr::Plus(_) => 0x12,
                    _ => 0x14,
                });
            }
            // (Where one value is wanted, a range is the one cell of it in the same row or column.)
            Expr::At(x) if want == Want::Value && matches!(**x, Expr::Ref(_) | Expr::Name(_) | Expr::Table(_)) => self.expr(x, want)?,
            Expr::At(x) => self.named_call("_xlfn.SINGLE", std::slice::from_ref(&**x), want)?,
            Expr::Spill(r) => self.named_call("_xlfn.ANCHORARRAY", &[Expr::Ref(r.clone())], want)?,
            Expr::Bin(op @ (BinOp::Range | BinOp::Union | BinOp::Isect), a, b) => {
                if self.at.simple {
                    return None;
                }
                let outer = std::mem::take(&mut self.out);
                let ok = self.join(op, a, b);
                let part = std::mem::replace(&mut self.out, outer);
                ok?;
                self.out.push(0x09 | want.bits());
                self.u16(u16::try_from(part.len()).ok()?);
                self.out.extend(part);
            }
            Expr::Bin(op, a, b) => {
                self.expr(a, inner)?;
                self.expr(b, inner)?;
                self.out.push(match op {
                    BinOp::Add => 0x03,
                    BinOp::Sub => 0x04,
                    BinOp::Mul => 0x05,
                    BinOp::Div => 0x06,
                    BinOp::Pow => 0x07,
                    BinOp::Concat => 0x08,
                    BinOp::Lt => 0x09,
                    BinOp::Le => 0x0A,
                    BinOp::Eq => 0x0B,
                    BinOp::Ge => 0x0C,
                    BinOp::Gt => 0x0D,
                    BinOp::Ne => 0x0E,
                    BinOp::Range | BinOp::Union | BinOp::Isect => return None,
                });
            }
            Expr::Func(name, args) => self.call(name, args, want)?,
            Expr::Name(n) => self.name(n, want)?,
            Expr::Array(rows) => self.list(rows)?,
            Expr::Call(..) => return None,
        }
        Some(())
    }

    fn call(&mut self, name: &str, args: &[Expr], want: Want) -> Option<()> {
        let Some((number, count)) = func_named(name) else {
            let up = name.to_ascii_uppercase();
            let full = match up.strip_prefix("_XLFN.") {
                Some(r) => match r.strip_prefix("_XLWS.") {
                    Some(r) => format!("_xlfn._xlws.{r}"),
                    None => format!("_xlfn.{r}"),
                },
                None => name.to_string(),
            };
            return self.named_call(&full, args, want);
        };
        if args.len() > 255 || count >= 0 && args.len() != count as usize {
            return None;
        }
        let spec = takes(name);
        for (i, a) in args.iter().enumerate() {
            let w = match arg_want(spec, i) {
                Want::Value if want == Want::Array => Want::Array,
                w => w,
            };
            self.expr(a, w)?;
        }
        // Only these give references.
        let refs = matches!(name, "IF" | "CHOOSE" | "INDEX" | "OFFSET" | "INDIRECT");
        let bits = if want == Want::Ref && !refs { 0x40 } else { want.bits() };
        if count >= 0 {
            self.out.push(0x01 | bits);
        } else {
            self.out.extend([0x02 | bits, args.len() as u8]);
        }
        self.u16(number);
        Some(())
    }

    fn list(&mut self, rows: &[Vec<Expr>]) -> Option<()> {
        let cols = rows.first().map_or(0, Vec::len);
        if self.at.simple || cols == 0 || rows.iter().any(|r| r.len() != cols) {
            return None;
        }
        let mut x = Body::new().u32(rows.len() as u32).u32(cols as u32);
        for v in rows.iter().flatten() {
            let (v, sign) = match v {
                Expr::Neg(v) => (&**v, -1.0),
                Expr::Plus(v) => (&**v, 1.0),
                v => (v, 1.0),
            };
            x = match v {
                Expr::Num(n) => x.u8(0).f64(n * sign),
                Expr::Str(s) => {
                    let u: Vec<u16> = s.encode_utf16().collect();
                    if u.len() > 255 {
                        return None;
                    }
                    x.u8(1).u16(u.len() as u16).bytes(&u.iter().flat_map(|c| c.to_le_bytes()).collect::<Vec<_>>())
                }
                Expr::Bool(b) => x.u8(2).u8(*b as u8),
                Expr::Err(k) => x.u8(4).u8(err_code(*k)).u8(0).u16(0),
                _ => return None,
            };
        }
        self.extra.extend(x.0);
        self.out.push(0x60);
        self.out.extend([0; 14]);
        Some(())
    }

    fn name(&mut self, n: &str, want: Want) -> Option<()> {
        // A name of a linked workbook.
        let far = n.strip_prefix('[').and_then(|r| r.split_once(']')).and_then(|(i, r)| Some((i.parse::<usize>().ok()?, r.strip_prefix('!')?)));
        if let Some((i, rest)) = far {
            let at = self.book.links.get(i.checked_sub(1)?)?.names.iter().position(|x| same(x, rest))?;
            let book = self.book.source(Source::Link(i))?;
            // (-2: the book itself, no sheet of it.)
            let ixti = self.book.xti(Extern { book, first: -2, last: -2 });
            self.out.push(0x19 | want.bits());
            self.u16(ixti);
            self.u32(at as u32 + 1);
            return Some(());
        }
        let (scope, plain) = match formula::split_name(n) {
            Some((s, p)) => (Some(self.book.sheet_at(&s)? as u32), p),
            None => (None, n),
        };
        let find = |scope: Option<u32>| self.book.names.iter().position(|d| d.scope == scope && same(&d.name, plain)).map(|i| i as u32 + 1);
        let known = match scope {
            Some(s) => Some(find(Some(s))?),
            None => find(Some(self.at.sheet)).or_else(|| find(None)),
        };
        // The variables of LET and LAMBDA, functions used as values and unknown names get a number of their own.
        let i = known.unwrap_or_else(|| self.book.helper(plain));
        self.name_token(i, want);
        Some(())
    }
}
