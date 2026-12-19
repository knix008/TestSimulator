//! The operators, with the language's rules for types and Null.

use super::error::{RtError, Run};
use super::value::{round_even, Value};
use crate::lang::ast::{BinOp, UnOp};
use rust_decimal::Decimal;
use std::cmp::Ordering;
use std::rc::Rc;

/// The type an arithmetic result has, from weakest to strongest.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Rank {
    Byte,
    Int,
    Long,
    LongLong,
    Single,
    Double,
    Currency,
    Decimal,
    Date,
}

fn rank(v: &Value) -> Run<Rank> {
    Ok(match v {
        Value::Byte(_) => Rank::Byte,
        Value::Empty | Value::Bool(_) | Value::Int(_) => Rank::Int,
        Value::Long(_) => Rank::Long,
        Value::LongLong(_) => Rank::LongLong,
        Value::Single(_) => Rank::Single,
        Value::Double(_) | Value::Str(_) => Rank::Double,
        Value::Currency(_) => Rank::Currency,
        Value::Decimal(_) => Rank::Decimal,
        Value::Date(_) => Rank::Date,
        Value::Missing => return Err(RtError::new(448)),
        Value::Object(None) => return Err(RtError::new(91)),
        _ => return Err(RtError::new(13)),
    })
}

fn double(x: f64) -> Run<Value> {
    if x.is_finite() {
        Ok(Value::Double(x))
    } else {
        Err(RtError::new(6))
    }
}

/// A whole-number result in its type; a Variant grows into the next type instead of overflowing.
fn whole(n: i64, rank: Rank, variant: bool) -> Run<Value> {
    match rank {
        Rank::Byte => match u8::try_from(n) {
            Ok(b) => Ok(Value::Byte(b)),
            Err(_) if variant => whole(n, Rank::Int, true),
            Err(_) => Err(RtError::new(6)),
        },
        Rank::Int => match i16::try_from(n) {
            Ok(b) => Ok(Value::Int(b)),
            Err(_) if variant => whole(n, Rank::Long, true),
            Err(_) => Err(RtError::new(6)),
        },
        Rank::Long => match i32::try_from(n) {
            Ok(b) => Ok(Value::Long(b)),
            Err(_) if variant => Ok(Value::Double(n as f64)),
            Err(_) => Err(RtError::new(6)),
        },
        _ => Ok(Value::LongLong(n)),
    }
}

/// `variant`: an operand's type is only known now, so whole numbers may grow.
pub fn binary(op: BinOp, a: &Value, b: &Value, variant: bool, text_compare: bool) -> Run<Value> {
    match op {
        BinOp::Concat => {
            if matches!((a, b), (Value::Null, Value::Null)) {
                return Ok(Value::Null);
            }
            let part = |v: &Value| if matches!(v, Value::Null) { Ok(Rc::from("")) } else { v.to_text() };
            let (x, y) = (part(a)?, part(b)?);
            let mut s = String::with_capacity(x.len() + y.len());
            s.push_str(&x);
            s.push_str(&y);
            Ok(Value::Str(Rc::from(s)))
        }
        BinOp::And | BinOp::Or | BinOp::Xor | BinOp::Eqv | BinOp::Imp => logic(op, a, b),
        BinOp::Eq | BinOp::Ne | BinOp::Lt | BinOp::Gt | BinOp::Le | BinOp::Ge => {
            if matches!(a, Value::Null) || matches!(b, Value::Null) {
                return Ok(Value::Null);
            }
            let o = compare(a, b, text_compare, variant)?;
            Ok(Value::Bool(match op {
                BinOp::Eq => o == Ordering::Equal,
                BinOp::Ne => o != Ordering::Equal,
                BinOp::Lt => o == Ordering::Less,
                BinOp::Gt => o == Ordering::Greater,
                BinOp::Le => o != Ordering::Greater,
                _ => o != Ordering::Less,
            }))
        }
        BinOp::Like => {
            if matches!(a, Value::Null) || matches!(b, Value::Null) {
                return Ok(Value::Null);
            }
            let (s, p) = (a.to_text()?, b.to_text()?);
            Ok(Value::Bool(like(&s, &p, text_compare)?))
        }
        BinOp::Is => match (a, b) {
            (Value::Object(x), Value::Object(y)) => Ok(Value::Bool(match (x, y) {
                (None, None) => true,
                (Some(x), Some(y)) => x.same(y),
                _ => false,
            })),
            _ => Err(RtError::new(424)),
        },
        _ => arithmetic(op, a, b, variant),
    }
}

fn arithmetic(op: BinOp, a: &Value, b: &Value, variant: bool) -> Run<Value> {
    if matches!(a, Value::Null) || matches!(b, Value::Null) {
        return Ok(Value::Null);
    }
    if op == BinOp::Add {
        if let (Value::Str(x), Value::Str(y)) = (a, b) {
            return Ok(Value::str(&format!("{x}{y}")));
        }
        if let (Value::Str(x), Value::Empty) | (Value::Empty, Value::Str(x)) = (a, b) {
            return Ok(Value::Str(x.clone()));
        }
    }
    let (ra, rb) = (rank(a)?, rank(b)?);
    let top = ra.max(rb);
    match op {
        BinOp::Pow => {
            let (x, y) = (a.to_f64()?, b.to_f64()?);
            if x == 0.0 && y < 0.0 || x < 0.0 && y.fract() != 0.0 {
                return Err(RtError::new(5));
            }
            return double(x.powf(y));
        }
        BinOp::IntDiv | BinOp::Mod => {
            let (x, y) = (a.to_whole(i64::MIN, i64::MAX)?, b.to_whole(i64::MIN, i64::MAX)?);
            if y == 0 {
                return Err(RtError::new(11));
            }
            let r = if op == BinOp::Mod { x.wrapping_rem(y) } else { x.wrapping_div(y) };
            let kind = if top > Rank::LongLong { Rank::Long } else { top };
            return whole(r, kind, true);
        }
        BinOp::Div if top != Rank::Decimal => {
            let (x, y) = (a.to_f64()?, b.to_f64()?);
            if y == 0.0 {
                return Err(RtError::new(if x == 0.0 { 6 } else { 11 }));
            }
            if ra.max(rb) == Rank::Single {
                return double(x / y).map(|_| Value::Single((x / y) as f32));
            }
            return double(x / y);
        }
        _ => {}
    }
    if top <= Rank::LongLong {
        let (x, y) = (a.to_whole(i64::MIN, i64::MAX)?, b.to_whole(i64::MIN, i64::MAX)?);
        let r = match op {
            BinOp::Add => x.checked_add(y),
            BinOp::Sub => x.checked_sub(y),
            _ => x.checked_mul(y),
        };
        return match r {
            Some(n) => whole(n, top, variant),
            None => Err(RtError::new(6)),
        };
    }
    // Text with money or dates counts as a Double.
    match top {
        Rank::Decimal => {
            let (x, y) = (a.to_decimal()?, b.to_decimal()?);
            let r: Option<Decimal> = match op {
                BinOp::Add => x.checked_add(y),
                BinOp::Sub => x.checked_sub(y),
                BinOp::Mul => x.checked_mul(y),
                _ => {
                    if y.is_zero() {
                        return Err(RtError::new(11));
                    }
                    x.checked_div(y)
                }
            };
            r.map(Value::Decimal).ok_or_else(|| RtError::new(6))
        }
        Rank::Currency => {
            if op == BinOp::Mul {
                let (x, y) = (a.to_f64()?, b.to_f64()?);
                if ra.max(rb) == Rank::Currency && ra.min(rb) == Rank::Double {
                    return double(x * y);
                }
                let r = round_even(x * y * 10000.0);
                return if r.abs() > 9.2e18 { Err(RtError::new(6)) } else { Ok(Value::Currency(r as i64)) };
            }
            let (x, y) = (a.to_currency()?, b.to_currency()?);
            let r = if op == BinOp::Add { x.checked_add(y) } else { x.checked_sub(y) };
            r.map(Value::Currency).ok_or_else(|| RtError::new(6))
        }
        Rank::Date => {
            let (x, y) = (a.to_f64()?, b.to_f64()?);
            Ok(match op {
                BinOp::Add => Value::Date(x + y),
                BinOp::Sub if ra == Rank::Date && rb == Rank::Date => Value::Double(x - y),
                BinOp::Sub => Value::Date(x - y),
                _ => return double(x * y),
            })
        }
        _ => {
            let (x, y) = (a.to_f64()?, b.to_f64()?);
            let r = match op {
                BinOp::Add => x + y,
                BinOp::Sub => x - y,
                _ => x * y,
            };
            if top == Rank::Single && ra.min(rb) != Rank::Long {
                let s = r as f32;
                return if s.is_finite() { Ok(Value::Single(s)) } else { Err(RtError::new(6)) };
            }
            double(r)
        }
    }
}

fn logic(op: BinOp, a: &Value, b: &Value) -> Run<Value> {
    // Null And False is False, Null Or True is True.
    if matches!(a, Value::Null) || matches!(b, Value::Null) {
        let other = if matches!(a, Value::Null) { b } else { a };
        if matches!(other, Value::Null) {
            return Ok(Value::Null);
        }
        let n = other.to_whole(i64::MIN, i64::MAX)?;
        return Ok(match op {
            BinOp::And if n == 0 => other.clone(),
            BinOp::Or if n == -1 => other.clone(),
            BinOp::Imp if matches!(a, Value::Null) && n != 0 || n == 0 && matches!(b, Value::Null) => Value::Bool(true),
            _ => Value::Null,
        });
    }
    let f = |x: i64, y: i64| match op {
        BinOp::And => x & y,
        BinOp::Or => x | y,
        BinOp::Xor => x ^ y,
        BinOp::Eqv => !(x ^ y),
        _ => !x | y,
    };
    if let (Value::Bool(x), Value::Bool(y)) = (a, b) {
        return Ok(Value::Bool(f(-(*x as i64), -(*y as i64)) != 0));
    }
    let whole_of = |v: &Value| match v {
        // "True" And …
        Value::Str(_) => v.to_bool().map(|b| -(b as i64)).or_else(|_| v.to_whole(i64::MIN, i64::MAX)),
        _ => v.to_whole(i64::MIN, i64::MAX),
    };
    let r = f(whole_of(a)?, whole_of(b)?);
    let kind = rank(a)?.max(rank(b)?);
    whole(r, if kind > Rank::LongLong { Rank::Long } else { kind }, true)
}

pub fn unary(op: UnOp, v: &Value, variant: bool) -> Run<Value> {
    if matches!(v, Value::Null) {
        return Ok(Value::Null);
    }
    match op {
        UnOp::Plus => Ok(v.clone()),
        UnOp::Not => match v {
            Value::Bool(b) => Ok(Value::Bool(!b)),
            Value::Str(_) => Ok(match v.to_bool() {
                Ok(b) => Value::Bool(!b),
                Err(e) => return Err(e),
            }),
            _ => {
                let n = v.to_whole(i64::MIN, i64::MAX)?;
                if let Value::Byte(b) = v {
                    return Ok(Value::Byte(!b));
                }
                whole(!n, rank(v)?.min(Rank::LongLong), true)
            }
        },
        UnOp::Neg => match v {
            Value::Currency(c) => Ok(Value::Currency(-c)),
            Value::Decimal(d) => Ok(Value::Decimal(-d)),
            Value::Date(d) => Ok(Value::Date(-d)),
            Value::Single(x) => Ok(Value::Single(-x)),
            Value::Byte(n) => Ok(Value::Int(-(*n as i16))),
            Value::Empty | Value::Bool(_) | Value::Int(_) | Value::Long(_) | Value::LongLong(_) => {
                let n = v.to_whole(i64::MIN, i64::MAX)?;
                whole(n.checked_neg().ok_or_else(|| RtError::new(6))?, rank(v)?, variant)
            }
            _ => double(-v.to_f64()?),
        },
    }
}

pub fn compare_text(a: &str, b: &str, text: bool) -> Ordering {
    if text {
        a.to_lowercase().cmp(&b.to_lowercase())
    } else {
        a.cmp(b)
    }
}

/// `variant`: both sides are Variants, so a number is less than any text; otherwise text is
/// converted to a number.
pub fn compare(a: &Value, b: &Value, text: bool, variant: bool) -> Run<Ordering> {
    Ok(match (a, b) {
        (Value::Error(x), Value::Error(y)) => x.cmp(y),
        (Value::Error(_), _) | (_, Value::Error(_)) => return Err(RtError::new(13)),
        (Value::Str(x), Value::Str(y)) => compare_text(x, y, text),
        (Value::Str(x), Value::Empty) => compare_text(x, "", text),
        (Value::Empty, Value::Str(y)) => compare_text("", y, text),
        (Value::Str(_), _) if variant && b.is_numeric() => Ordering::Greater,
        (_, Value::Str(_)) if variant && a.is_numeric() => Ordering::Less,
        // A date and a date's text.
        (Value::Date(x), Value::Str(_)) => x.partial_cmp(&b.to_date()?).unwrap_or(Ordering::Equal),
        (Value::Str(_), Value::Date(y)) => a.to_date()?.partial_cmp(y).unwrap_or(Ordering::Equal),
        (Value::Bool(x), Value::Str(_)) => (-(*x as i32)).cmp(&-(b.to_bool()? as i32)),
        (Value::Str(_), Value::Bool(y)) => (-(a.to_bool()? as i32)).cmp(&-(*y as i32)),
        (Value::Decimal(_), _) | (_, Value::Decimal(_)) => a.to_decimal()?.cmp(&b.to_decimal()?),
        (Value::Single(x), Value::Single(y)) => x.partial_cmp(y).unwrap_or(Ordering::Equal),
        _ => {
            let (x, y) = (a.to_f64()?, b.to_f64()?);
            x.partial_cmp(&y).unwrap_or(Ordering::Equal)
        }
    })
}

/// The pattern match of `Like`: `?` a character, `*` any, `#` a digit, `[a-z]`, `[!a-z]`.
pub fn like(s: &str, pattern: &str, text: bool) -> Run<bool> {
    let fold = |x: &str| -> Vec<char> { if text { x.to_lowercase().chars().collect() } else { x.chars().collect() } };
    let (s, p) = (fold(s), fold(pattern));
    enum Part {
        One,
        Any,
        Digit,
        Char(char),
        Set(bool, Vec<(char, char)>),
    }
    let mut parts = Vec::new();
    let mut i = 0;
    while i < p.len() {
        parts.push(match p[i] {
            '?' => Part::One,
            '*' => Part::Any,
            '#' => Part::Digit,
            '[' => {
                let end = (i + 1..p.len()).find(|&k| p[k] == ']').ok_or_else(|| RtError::with(93, "Invalid pattern string"))?;
                let mut set = &p[i + 1..end];
                let not = set.first() == Some(&'!') && set.len() > 1;
                if not {
                    set = &set[1..];
                }
                let mut list = Vec::new();
                let mut k = 0;
                while k < set.len() {
                    if k + 2 < set.len() && set[k + 1] == '-' {
                        list.push((set[k], set[k + 2]));
                        k += 3;
                    } else {
                        list.push((set[k], set[k]));
                        k += 1;
                    }
                }
                i = end;
                if list.is_empty() {
                    i += 1;
                    continue;
                }
                Part::Set(not, list)
            }
            c => Part::Char(c),
        });
        i += 1;
    }
    let hit = |part: &Part, c: char| match part {
        Part::One => true,
        Part::Digit => c.is_ascii_digit(),
        Part::Char(x) => *x == c,
        Part::Set(not, list) => list.iter().any(|(a, b)| *a <= c && c <= *b) != *not,
        Part::Any => false,
    };
    // Greedy with one way back: the last star.
    let (mut at, mut k) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while at < s.len() {
        if k < parts.len() && matches!(parts[k], Part::Any) {
            star = Some((k, at));
            k += 1;
        } else if k < parts.len() && hit(&parts[k], s[at]) {
            at += 1;
            k += 1;
        } else if let Some((sk, sa)) = star {
            star = Some((sk, sa + 1));
            k = sk + 1;
            at = sa + 1;
        } else {
            return Ok(false);
        }
    }
    Ok(parts[k..].iter().all(|p| matches!(p, Part::Any)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bin(op: BinOp, a: Value, b: Value) -> Value {
        binary(op, &a, &b, true, false).unwrap()
    }

    #[test]
    fn arithmetic_types() {
        assert!(matches!(bin(BinOp::Add, Value::Int(1), Value::Int(2)), Value::Int(3)));
        assert!(matches!(bin(BinOp::Mul, Value::Int(300), Value::Int(300)), Value::Long(90000)));
        assert_eq!(binary(BinOp::Mul, &Value::Int(300), &Value::Int(300), false, false).unwrap_err().number, 6);
        assert!(matches!(bin(BinOp::Div, Value::Int(6), Value::Int(3)), Value::Double(x) if x == 2.0));
        assert!(matches!(bin(BinOp::IntDiv, Value::Double(7.5), Value::Int(2)), Value::Long(4)));
        assert!(matches!(bin(BinOp::Mod, Value::Int(-7), Value::Int(3)), Value::Int(-1)));
        assert!(matches!(bin(BinOp::Add, Value::str("2"), Value::Int(3)), Value::Double(x) if x == 5.0));
        assert_eq!(&*bin(BinOp::Add, Value::str("2"), Value::str("3")).to_text().unwrap(), "23");
        assert!(matches!(bin(BinOp::Sub, Value::Date(10.0), Value::Date(3.0)), Value::Double(x) if x == 7.0));
        assert!(matches!(bin(BinOp::Add, Value::Null, Value::Int(3)), Value::Null));
        assert_eq!(binary(BinOp::Div, &Value::Int(1), &Value::Int(0), false, false).unwrap_err().number, 11);
        assert!(matches!(bin(BinOp::Mul, Value::Currency(12500), Value::Int(3)), Value::Currency(37500)));
        assert!(matches!(bin(BinOp::And, Value::Int(6), Value::Int(3)), Value::Int(2)));
        assert!(matches!(bin(BinOp::And, Value::Null, Value::Bool(false)), Value::Bool(false)));
    }

    #[test]
    fn comparing() {
        let c = |a: Value, b: Value, v: bool| compare(&a, &b, false, v).unwrap();
        assert_eq!(c(Value::Int(10), Value::str("9"), true), Ordering::Less);
        assert_eq!(c(Value::Int(10), Value::str("9"), false), Ordering::Greater);
        assert_eq!(c(Value::Empty, Value::str(""), false), Ordering::Equal);
        assert_eq!(c(Value::Empty, Value::Int(0), false), Ordering::Equal);
        assert!(compare(&Value::Int(1), &Value::str("x"), false, false).is_err());
        for (s, p, yes) in [("aBBBa", "a*a", true), ("F", "[A-Z]", true), ("F", "[!A-Z]", false), ("a2a", "a#a", true), ("BAT123khg", "B?T*", true), ("CAT123khg", "B?T*", false), ("a-b", "a[-]b", true), ("", "*", true), ("ab", "a", false), ("x*y", "x[*]y", true)] {
            assert_eq!(like(s, p, false).unwrap(), yes, "{s} {p}");
        }
        assert!(like("ABC", "a*", true).unwrap());
    }
}
