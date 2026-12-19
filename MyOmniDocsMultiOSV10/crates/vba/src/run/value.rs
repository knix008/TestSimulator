//! Values: the language's types, arrays, records and objects, and their conversions.

use super::dates;
use super::error::{RtError, Run};
use super::objects::Obj;
use rust_decimal::prelude::{FromPrimitive, ToPrimitive};
use rust_decimal::Decimal;
use std::cell::RefCell;
use std::rc::Rc;

#[derive(Clone, Default)]
pub enum Value {
    #[default]
    Empty,
    Null,
    /// An optional Variant argument that was left out.
    Missing,
    Bool(bool),
    Byte(u8),
    Int(i16),
    Long(i32),
    LongLong(i64),
    Single(f32),
    Double(f64),
    /// Ten-thousandths.
    Currency(i64),
    Decimal(Decimal),
    Date(f64),
    Str(Rc<str>),
    /// CVErr's value.
    Error(i32),
    Array(Rc<Array>),
    Record(Rc<Record>),
    /// None = Nothing.
    Object(Option<Obj>),
}

#[derive(Clone)]
pub struct Array {
    pub ty: Ty,
    /// (low, high) of each dimension; none: not dimensioned yet.
    pub dims: Vec<(i32, i32)>,
    /// The first index varies fastest.
    pub data: Vec<Value>,
    /// Declared with bounds: it cannot be dimensioned again.
    pub fixed: bool,
}

#[derive(Clone)]
pub struct Record {
    pub def: Rc<RecordDef>,
    pub fields: Vec<Value>,
}

pub struct RecordDef {
    pub name: String,
    /// Lower-case field names with their types.
    pub fields: Vec<(String, Ty)>,
}

/// A variable's type.
#[derive(Clone)]
pub enum Ty {
    Variant,
    Bool,
    Byte,
    Int,
    Long,
    LongLong,
    Single,
    Double,
    Currency,
    Date,
    Str,
    FixedStr(u32),
    /// An object; the class it was declared with, lower case ("" or "object": any).
    Object(Rc<str>),
    Record(Rc<RecordDef>),
    /// An array of these; its first bounds when it was declared with some.
    Array(Rc<Ty>, Rc<[(i32, i32)]>),
}

impl Ty {
    pub fn is_variant(&self) -> bool {
        matches!(self, Ty::Variant)
    }

    /// What a variable of the type holds at first.
    pub fn initial(&self) -> Value {
        match self {
            Ty::Variant => Value::Empty,
            Ty::Bool => Value::Bool(false),
            Ty::Byte => Value::Byte(0),
            Ty::Int => Value::Int(0),
            Ty::Long => Value::Long(0),
            Ty::LongLong => Value::LongLong(0),
            Ty::Single => Value::Single(0.0),
            Ty::Double => Value::Double(0.0),
            Ty::Currency => Value::Currency(0),
            Ty::Date => Value::Date(0.0),
            Ty::Str => Value::str(""),
            Ty::FixedStr(n) => Value::str(&"\0".repeat(*n as usize)),
            Ty::Object(_) => Value::Object(None),
            Ty::Record(def) => Value::Record(Rc::new(Record { def: def.clone(), fields: def.fields.iter().map(|(_, t)| t.initial()).collect() })),
            Ty::Array(item, dims) => Value::Array(Rc::new(Array::new((**item).clone(), dims.to_vec(), !dims.is_empty()))),
        }
    }

    pub fn name(&self) -> String {
        match self {
            Ty::Variant => "Variant".into(),
            Ty::Bool => "Boolean".into(),
            Ty::Byte => "Byte".into(),
            Ty::Int => "Integer".into(),
            Ty::Long => "Long".into(),
            Ty::LongLong => "LongLong".into(),
            Ty::Single => "Single".into(),
            Ty::Double => "Double".into(),
            Ty::Currency => "Currency".into(),
            Ty::Date => "Date".into(),
            Ty::Str | Ty::FixedStr(_) => "String".into(),
            Ty::Object(_) => "Object".into(),
            Ty::Record(d) => d.name.clone(),
            Ty::Array(t, _) => format!("{}()", t.name()),
        }
    }
}

/// The largest array that is made (elements).
pub const MAX_ELEMENTS: usize = 20_000_000;

impl Array {
    pub fn new(ty: Ty, dims: Vec<(i32, i32)>, fixed: bool) -> Array {
        let n = if dims.is_empty() { 0 } else { dims.iter().map(|(a, b)| (*b as i64 - *a as i64 + 1).max(0) as usize).product::<usize>().min(MAX_ELEMENTS) };
        let first = ty.initial();
        Array { data: vec![first; n], ty, dims, fixed }
    }
    /// A one-dimensional Variant array from 0.
    pub fn list(data: Vec<Value>) -> Array {
        Array { ty: Ty::Variant, dims: vec![(0, data.len() as i32 - 1)], data, fixed: false }
    }
    pub fn strings(data: Vec<String>) -> Array {
        Array { ty: Ty::Str, dims: vec![(0, data.len() as i32 - 1)], data: data.iter().map(|s| Value::str(s)).collect(), fixed: false }
    }
    /// A two-dimensional Variant array from 1 (what a range of cells gives), from its rows.
    pub fn grid(rows: usize, cols: usize, mut at: impl FnMut(usize, usize) -> Value) -> Array {
        let mut data = Vec::with_capacity(rows * cols);
        for c in 0..cols {
            for r in 0..rows {
                data.push(at(r, c));
            }
        }
        Array { ty: Ty::Variant, dims: vec![(1, rows as i32), (1, cols as i32)], data, fixed: false }
    }
    pub fn position(&self, index: &[i32]) -> Run<usize> {
        if index.len() != self.dims.len() || self.dims.is_empty() {
            return Err(RtError::new(9));
        }
        let mut at = 0usize;
        let mut step = 1usize;
        for (i, (low, high)) in index.iter().zip(&self.dims) {
            if i < low || i > high {
                return Err(RtError::new(9));
            }
            at += (*i as i64 - *low as i64) as usize * step;
            step *= (*high as i64 - *low as i64 + 1) as usize;
        }
        Ok(at)
    }
    /// Rows × columns for writing to a table: a list is one row.
    pub fn shape(&self) -> (usize, usize) {
        let n = |i: usize| self.dims.get(i).map_or(1, |(a, b)| (*b as i64 - *a as i64 + 1).max(0) as usize);
        match self.dims.len() {
            0 => (0, 0),
            1 => (1, n(0)),
            _ => (n(0), n(1)),
        }
    }
    /// The item at a 0-based row and column of `shape`.
    pub fn at(&self, r: usize, c: usize) -> Option<&Value> {
        let (rows, cols) = self.shape();
        if r >= rows || c >= cols {
            return None;
        }
        self.data.get(if self.dims.len() == 1 { c } else { c * rows + r })
    }
}

/// A variable: its type and what it holds.
pub struct Var {
    pub ty: Ty,
    pub val: RefCell<Value>,
}
pub type Slot = Rc<Var>;

impl Var {
    pub fn new(ty: Ty) -> Slot {
        let v = ty.initial();
        Rc::new(Var { ty, val: RefCell::new(v) })
    }
    pub fn with(ty: Ty, v: Value) -> Slot {
        Rc::new(Var { ty, val: RefCell::new(v) })
    }
    pub fn get(&self) -> Value {
        self.val.borrow().clone()
    }
}

/// Rounds halves to the even neighbour, as conversions to whole numbers do.
pub fn round_even(x: f64) -> f64 {
    let r = x.round();
    if (x - x.trunc()).abs() == 0.5 {
        2.0 * (x / 2.0).round()
    } else {
        r
    }
}

/// A Double as text: up to 15 significant digits, with an exponent for very large and small ones.
pub fn double_text(x: f64, digits: usize) -> String {
    if x == 0.0 {
        return "0".into();
    }
    if x.is_nan() {
        return "-1.#IND".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "1.#INF" } else { "-1.#INF" }.into();
    }
    let sci = format!("{:.*e}", digits - 1, x);
    let (mantissa, exp) = sci.split_once('e').unwrap_or((&sci, "0"));
    let exp: i32 = exp.parse().unwrap_or(0);
    let trimmed = if mantissa.contains('.') { mantissa.trim_end_matches('0').trim_end_matches('.') } else { mantissa };
    if exp >= digits as i32 || exp < -4 {
        return format!("{trimmed}E{}{:02}", if exp < 0 { '-' } else { '+' }, exp.abs());
    }
    let significant = trimmed.chars().filter(|c| c.is_ascii_digit()).count() as i32;
    let decimals = (significant - 1 - exp).max(0) as usize;
    let mut s = format!("{:.*}", decimals, sci.parse::<f64>().unwrap_or(x));
    if s == "-0" {
        s = "0".into();
    }
    s
}

pub fn currency_text(c: i64) -> String {
    let sign = if c < 0 { "-" } else { "" };
    let a = c.unsigned_abs();
    let frac = format!("{:04}", a % 10000);
    let frac = frac.trim_end_matches('0');
    if frac.is_empty() {
        format!("{sign}{}", a / 10000)
    } else {
        format!("{sign}{}.{frac}", a / 10000)
    }
}

/// Text as a number: signs, thousands separators, a currency sign, a percent sign, &H numbers.
pub fn parse_number(text: &str) -> Option<f64> {
    let t = text.trim();
    if t.is_empty() {
        return None;
    }
    let up = t.to_ascii_uppercase();
    if let Some(h) = up.strip_prefix("&H") {
        let raw = u32::from_str_radix(h.trim_end_matches('&'), 16).ok()?;
        return Some(if raw <= 0xFFFF && !h.ends_with('&') { raw as u16 as i16 as f64 } else { raw as i32 as f64 });
    }
    if let Some(o) = up.strip_prefix("&O") {
        return Some(u32::from_str_radix(o, 8).ok()? as f64);
    }
    let (t, paren) = match t.strip_prefix('(').and_then(|x| x.strip_suffix(')')) {
        Some(x) => (x, true),
        None => (t, false),
    };
    let mut neg = paren;
    let mut body = t.trim();
    let mut signed = false;
    loop {
        if let Some(r) = body.strip_prefix('-') {
            if signed {
                return None;
            }
            neg = !neg;
            signed = true;
            body = r.trim_start();
        } else if let Some(r) = body.strip_prefix('+') {
            if signed {
                return None;
            }
            signed = true;
            body = r.trim_start();
        } else if let Some(r) = body.strip_prefix(['₩', '$', '€', '£', '¥', '￦']) {
            body = r.trim_start();
        } else {
            break;
        }
    }
    if let Some(r) = body.strip_suffix('-').filter(|_| !signed) {
        neg = !neg;
        body = r;
    }
    let plain: String = body.chars().filter(|c| *c != ',').collect();
    let plain = plain.trim().replace(['d', 'D'], "e");
    if plain.is_empty() || !plain.starts_with(|c: char| c.is_ascii_digit() || c == '.') || plain == "." || plain.chars().any(|c| !(c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-'))) {
        return None;
    }
    let n: f64 = plain.parse().ok()?;
    Some(if neg { -n } else { n })
}

impl Value {
    pub fn str(s: &str) -> Value {
        Value::Str(Rc::from(s))
    }
    pub fn obj(o: Obj) -> Value {
        Value::Object(Some(o))
    }
    /// A whole number as the smallest of Integer and Long that holds it.
    pub fn int(n: i64) -> Value {
        match i32::try_from(n) {
            Ok(n) => Value::Long(n),
            Err(_) => Value::LongLong(n),
        }
    }
    pub fn is_numeric(&self) -> bool {
        matches!(self, Value::Bool(_) | Value::Byte(_) | Value::Int(_) | Value::Long(_) | Value::LongLong(_) | Value::Single(_) | Value::Double(_) | Value::Currency(_) | Value::Decimal(_))
    }
    pub fn is_object(&self) -> bool {
        matches!(self, Value::Object(_))
    }

    /// VarType's number.
    pub fn var_type(&self) -> i32 {
        match self {
            Value::Empty => 0,
            Value::Null => 1,
            Value::Int(_) => 2,
            Value::Long(_) => 3,
            Value::Single(_) => 4,
            Value::Double(_) => 5,
            Value::Currency(_) => 6,
            Value::Date(_) => 7,
            Value::Str(_) => 8,
            Value::Object(_) => 9,
            Value::Error(_) | Value::Missing => 10,
            Value::Bool(_) => 11,
            Value::Decimal(_) => 14,
            Value::Byte(_) => 17,
            Value::LongLong(_) => 20,
            Value::Record(_) => 36,
            Value::Array(a) => 8192 + if a.ty.is_variant() { 12 } else { a.ty.initial().var_type() },
        }
    }

    pub fn type_name(&self) -> String {
        match self {
            Value::Empty => "Empty".into(),
            Value::Null => "Null".into(),
            Value::Missing | Value::Error(_) => "Error".into(),
            Value::Bool(_) => "Boolean".into(),
            Value::Byte(_) => "Byte".into(),
            Value::Int(_) => "Integer".into(),
            Value::Long(_) => "Long".into(),
            Value::LongLong(_) => "LongLong".into(),
            Value::Single(_) => "Single".into(),
            Value::Double(_) => "Double".into(),
            Value::Currency(_) => "Currency".into(),
            Value::Decimal(_) => "Decimal".into(),
            Value::Date(_) => "Date".into(),
            Value::Str(_) => "String".into(),
            Value::Array(a) => format!("{}()", a.ty.name()),
            Value::Record(r) => r.def.name.clone(),
            Value::Object(None) => "Nothing".into(),
            Value::Object(Some(o)) => o.type_name(),
        }
    }

    /// The error a value cannot be used for: an object without a value, Null, anything else.
    fn mismatch(&self) -> RtError {
        match self {
            Value::Null => RtError::new(94),
            Value::Object(None) => RtError::new(91),
            Value::Object(Some(_)) => RtError::new(438),
            Value::Missing => RtError::new(448),
            _ => RtError::new(13),
        }
    }

    pub fn to_f64(&self) -> Run<f64> {
        Ok(match self {
            Value::Empty => 0.0,
            Value::Bool(b) => -(*b as i32 as f64),
            Value::Byte(n) => *n as f64,
            Value::Int(n) => *n as f64,
            Value::Long(n) => *n as f64,
            Value::LongLong(n) => *n as f64,
            Value::Single(n) => *n as f64,
            Value::Double(n) | Value::Date(n) => *n,
            Value::Currency(n) => *n as f64 / 10000.0,
            Value::Decimal(d) => d.to_f64().unwrap_or(0.0),
            Value::Str(s) => parse_number(s).ok_or_else(|| RtError::new(13))?,
            other => return Err(other.mismatch()),
        })
    }

    /// A whole number, halves rounded to even; error 6 outside `low..=high`.
    pub fn to_whole(&self, low: i64, high: i64) -> Run<i64> {
        let n = match self {
            Value::Byte(n) => *n as i64,
            Value::Int(n) => *n as i64,
            Value::Long(n) => *n as i64,
            Value::LongLong(n) => *n,
            other => {
                let x = round_even(other.to_f64()?);
                if !(-9.3e18..=9.3e18).contains(&x) {
                    return Err(RtError::new(6));
                }
                x as i64
            }
        };
        if n < low || n > high {
            return Err(RtError::new(6));
        }
        Ok(n)
    }
    pub fn to_i32(&self) -> Run<i32> {
        Ok(self.to_whole(i32::MIN as i64, i32::MAX as i64)? as i32)
    }

    pub fn to_bool(&self) -> Run<bool> {
        match self {
            Value::Bool(b) => Ok(*b),
            Value::Str(s) => match s.trim().to_ascii_lowercase().as_str() {
                "true" => Ok(true),
                "false" => Ok(false),
                _ => Ok(self.to_f64()? != 0.0),
            },
            _ => Ok(self.to_f64()? != 0.0),
        }
    }

    pub fn to_date(&self) -> Run<f64> {
        match self {
            Value::Str(s) => dates::parse(s, dates::this_year(), &super::lang()).or_else(|| parse_number(s)).ok_or_else(|| RtError::new(13)),
            _ => self.to_f64(),
        }
        .and_then(|d| if (-657434.0..2958466.0).contains(&d) { Ok(d) } else { Err(RtError::new(6)) })
    }

    pub fn to_text(&self) -> Run<Rc<str>> {
        Ok(match self {
            Value::Str(s) => s.clone(),
            Value::Empty => Rc::from(""),
            Value::Bool(b) => Rc::from(if *b { "True" } else { "False" }),
            Value::Byte(n) => Rc::from(n.to_string()),
            Value::Int(n) => Rc::from(n.to_string()),
            Value::Long(n) => Rc::from(n.to_string()),
            Value::LongLong(n) => Rc::from(n.to_string()),
            Value::Single(n) => Rc::from(double_text(*n as f64, 7)),
            Value::Double(n) => Rc::from(double_text(*n, 15)),
            Value::Currency(n) => Rc::from(currency_text(*n)),
            Value::Decimal(d) => Rc::from(d.normalize().to_string()),
            Value::Date(d) => Rc::from(dates::general(*d, &super::lang())),
            Value::Error(n) => Rc::from(format!("Error {n}")),
            Value::Array(a) if matches!(a.ty, Ty::Byte) => {
                let bytes: Vec<u8> = a.data.iter().map(|v| if let Value::Byte(b) = v { *b } else { 0 }).collect();
                let units: Vec<u16> = bytes.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
                Rc::from(String::from_utf16_lossy(&units))
            }
            other => return Err(other.mismatch()),
        })
    }

    pub fn to_decimal(&self) -> Run<Decimal> {
        Ok(match self {
            Value::Decimal(d) => *d,
            Value::Currency(c) => Decimal::new(*c, 4),
            Value::Byte(n) => Decimal::from(*n),
            Value::Int(n) => Decimal::from(*n),
            Value::Long(n) => Decimal::from(*n),
            Value::LongLong(n) => Decimal::from(*n),
            Value::Str(s) => match s.trim().replace(',', "").parse::<Decimal>() {
                Ok(d) => d,
                Err(_) => Decimal::from_f64(self.to_f64()?).ok_or_else(|| RtError::new(6))?,
            },
            _ => double_text(self.to_f64()?, 15).parse::<Decimal>().ok().or_else(|| Decimal::from_f64(self.to_f64().unwrap_or(0.0))).ok_or_else(|| RtError::new(6))?,
        })
    }

    pub fn to_currency(&self) -> Run<i64> {
        if let Value::Currency(c) = self {
            return Ok(*c);
        }
        let x = round_even(self.to_f64()? * 10000.0);
        if x.abs() > 9.2e18 {
            return Err(RtError::new(6));
        }
        Ok(x as i64)
    }

    /// The value stored in a variable of type `ty`.
    pub fn coerce(self, ty: &Ty) -> Run<Value> {
        Ok(match (ty, self) {
            (Ty::Variant, Value::Missing) => Value::Missing,
            (Ty::Variant, v) => v,
            (Ty::Bool, v @ Value::Bool(_)) | (Ty::Int, v @ Value::Int(_)) | (Ty::Long, v @ Value::Long(_)) | (Ty::Double, v @ Value::Double(_)) | (Ty::Str, v @ Value::Str(_)) | (Ty::Date, v @ Value::Date(_)) => v,
            (Ty::Bool, v) => Value::Bool(v.to_bool()?),
            (Ty::Byte, v) => Value::Byte(v.to_whole(0, 255)? as u8),
            (Ty::Int, v) => Value::Int(v.to_whole(i16::MIN as i64, i16::MAX as i64)? as i16),
            (Ty::Long, v) => Value::Long(v.to_i32()?),
            (Ty::LongLong, v) => Value::LongLong(v.to_whole(i64::MIN, i64::MAX)?),
            (Ty::Single, v) => {
                let x = v.to_f64()? as f32;
                if x.is_infinite() {
                    return Err(RtError::new(6));
                }
                Value::Single(x)
            }
            (Ty::Double, v) => Value::Double(v.to_f64()?),
            (Ty::Currency, v) => Value::Currency(v.to_currency()?),
            (Ty::Date, v) => Value::Date(v.to_date()?),
            (Ty::Str, v) => Value::Str(v.to_text()?),
            (Ty::FixedStr(n), v) => {
                let t = v.to_text()?;
                let mut s: String = t.chars().take(*n as usize).collect();
                let have = s.chars().count();
                s.extend(std::iter::repeat_n(' ', *n as usize - have));
                Value::str(&s)
            }
            (Ty::Object(_), v @ Value::Object(_)) => v,
            (Ty::Object(_), Value::Empty) => return Err(RtError::new(91)),
            (Ty::Object(_), _) => return Err(RtError::new(424)),
            (Ty::Record(def), Value::Record(r)) if Rc::ptr_eq(def, &r.def) => Value::Record(r),
            (Ty::Record(_), _) => return Err(RtError::new(13)),
            (Ty::Array(item, _), Value::Array(a)) => {
                if item.is_variant() || std::mem::discriminant(&**item) == std::mem::discriminant(&a.ty) {
                    Value::Array(a)
                } else {
                    return Err(RtError::new(13));
                }
            }
            // A text becomes the bytes of its characters.
            (Ty::Array(item, _), Value::Str(s)) if matches!(**item, Ty::Byte) => {
                let data: Vec<Value> = s.encode_utf16().flat_map(u16::to_le_bytes).map(Value::Byte).collect();
                Value::Array(Rc::new(Array { ty: Ty::Byte, dims: vec![(0, data.len() as i32 - 1)], data, fixed: false }))
            }
            (Ty::Array(..), _) => return Err(RtError::new(13)),
        })
    }
}

impl std::fmt::Debug for Value {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Value::Str(s) => write!(f, "{s:?}"),
            Value::Array(a) => f.debug_list().entries(a.data.iter().take(50)).finish(),
            v => match v.to_text() {
                Ok(t) => write!(f, "{}({t})", v.type_name()),
                Err(_) => write!(f, "{}", v.type_name()),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_as_text() {
        for (x, t) in [(0.1 + 0.2, "0.3"), (1e15, "1E+15"), (123456789012345.0, "123456789012345"), (1.0 / 3.0, "0.333333333333333"), (-2.5, "-2.5"), (1e-5, "1E-05"), (0.0001, "0.0001"), (1.5e-10, "1.5E-10"), (100.0, "100"), (1e300, "1E+300")] {
            assert_eq!(double_text(x, 15), t);
        }
        assert_eq!(double_text(0.1f32 as f64, 7), "0.1");
        assert_eq!(currency_text(-123400), "-12.34");
        assert_eq!(currency_text(20000), "2");
    }

    #[test]
    fn conversions() {
        assert_eq!(Value::Double(2.5).to_i32().unwrap(), 2);
        assert_eq!(Value::Double(3.5).to_i32().unwrap(), 4);
        assert_eq!(Value::Double(-0.5).to_i32().unwrap(), 0);
        assert_eq!(Value::str(" 1,234.5 ").to_f64().unwrap(), 1234.5);
        assert_eq!(Value::str("&HFF").to_f64().unwrap(), 255.0);
        assert_eq!(Value::Bool(true).to_f64().unwrap(), -1.0);
        assert_eq!(Value::str("abc").to_f64().unwrap_err().number, 13);
        assert_eq!(Value::Long(40000).coerce(&Ty::Int).unwrap_err().number, 6);
        assert!(Value::Null.to_text().is_err());
        assert_eq!(&*Value::str("ab").coerce(&Ty::FixedStr(4)).unwrap().to_text().unwrap(), "ab  ");
        assert_eq!(parse_number("₩1,200"), Some(1200.0));
        assert_eq!(parse_number("1-"), Some(-1.0));
        assert_eq!(parse_number("12a"), None);
    }
}
