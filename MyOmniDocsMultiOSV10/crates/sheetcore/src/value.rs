//! Cell values and error codes.

use serde_json::{json, Value as Json};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ErrKind {
    Null,
    Div0,
    Value,
    Ref,
    Name,
    Num,
    NA,
    Spill,
    Calc,
    Circ,
}

impl ErrKind {
    pub fn text(self) -> &'static str {
        match self {
            ErrKind::Null => "#NULL!",
            ErrKind::Div0 => "#DIV/0!",
            ErrKind::Value => "#VALUE!",
            ErrKind::Ref => "#REF!",
            ErrKind::Name => "#NAME?",
            ErrKind::Num => "#NUM!",
            ErrKind::NA => "#N/A",
            ErrKind::Spill => "#SPILL!",
            ErrKind::Calc => "#CALC!",
            ErrKind::Circ => "#CIRC!",
        }
    }

    pub fn parse(text: &str) -> Option<ErrKind> {
        Some(match text.to_ascii_uppercase().as_str() {
            "#NULL!" => ErrKind::Null,
            "#DIV/0!" => ErrKind::Div0,
            "#VALUE!" => ErrKind::Value,
            "#REF!" => ErrKind::Ref,
            "#NAME?" => ErrKind::Name,
            "#NUM!" => ErrKind::Num,
            "#N/A" => ErrKind::NA,
            "#SPILL!" => ErrKind::Spill,
            "#CALC!" => ErrKind::Calc,
            "#CIRC!" => ErrKind::Circ,
            _ => return None,
        })
    }

    /// ERROR.TYPE number.
    pub fn code(self) -> f64 {
        match self {
            ErrKind::Null => 1.0,
            ErrKind::Div0 => 2.0,
            ErrKind::Value => 3.0,
            ErrKind::Ref => 4.0,
            ErrKind::Name => 5.0,
            ErrKind::Num => 6.0,
            ErrKind::NA => 7.0,
            ErrKind::Spill => 9.0,
            ErrKind::Calc => 14.0,
            ErrKind::Circ => 8.0,
        }
    }

    pub const ALL: [ErrKind; 10] = [
        ErrKind::Null,
        ErrKind::Div0,
        ErrKind::Value,
        ErrKind::Ref,
        ErrKind::Name,
        ErrKind::Num,
        ErrKind::NA,
        ErrKind::Spill,
        ErrKind::Calc,
        ErrKind::Circ,
    ];
}

/// A stored cell value.
#[derive(Debug, Clone, PartialEq, Default)]
pub enum Value {
    #[default]
    Empty,
    Num(f64),
    Str(String),
    Bool(bool),
    Err(ErrKind),
}

impl Value {
    pub fn kind(&self) -> &'static str {
        match self {
            Value::Empty => "z",
            Value::Num(_) => "n",
            Value::Str(_) => "s",
            Value::Bool(_) => "b",
            Value::Err(_) => "e",
        }
    }

    pub fn to_json(&self) -> Json {
        match self {
            Value::Empty => Json::Null,
            Value::Num(n) => num_json(*n),
            Value::Str(s) => Json::String(s.clone()),
            Value::Bool(b) => Json::Bool(*b),
            Value::Err(e) => json!({ "e": e.text() }),
        }
    }

    pub fn from_json(v: &Json) -> Value {
        match v {
            Json::Null => Value::Empty,
            Json::Bool(b) => Value::Bool(*b),
            Json::Number(n) => Value::Num(n.as_f64().unwrap_or(0.0)),
            Json::String(s) => Value::Str(s.clone()),
            Json::Object(o) => match o.get("e").and_then(|e| e.as_str()).and_then(ErrKind::parse) {
                Some(e) => Value::Err(e),
                None => Value::Empty,
            },
            Json::Array(_) => Value::Empty,
        }
    }

    pub fn is_empty(&self) -> bool {
        matches!(self, Value::Empty)
    }

    pub fn as_num(&self) -> Option<f64> {
        match self {
            Value::Num(n) => Some(*n),
            _ => None,
        }
    }

    /// Plain text (no number format): what TEXT-less concatenation gives.
    pub fn plain_text(&self) -> String {
        match self {
            Value::Empty => String::new(),
            Value::Num(n) => num_text(*n),
            Value::Str(s) => s.clone(),
            Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
            Value::Err(e) => e.text().into(),
        }
    }
}

/// A number as JSON (whole numbers without ".0").
pub fn num_json(n: f64) -> Json {
    if !n.is_finite() {
        return Json::Null;
    }
    if n.fract() == 0.0 && n.abs() < 9.0e15 {
        Json::from(n as i64)
    } else {
        serde_json::Number::from_f64(n).map(Json::Number).unwrap_or(Json::Null)
    }
}

/// Rounds to 15 significant digits, the precision spreadsheets keep.
pub fn round15(n: f64) -> f64 {
    if n == 0.0 || !n.is_finite() {
        return n;
    }
    let s = format!("{:.14e}", n);
    s.parse().unwrap_or(n)
}

/// A number as text the way concatenation shows it: up to 15 significant digits.
pub fn num_text(n: f64) -> String {
    if !n.is_finite() {
        return "#NUM!".into();
    }
    if n == 0.0 {
        return "0".into();
    }
    let r = round15(n);
    let a = r.abs();
    if !(1e-19..1e21).contains(&a) {
        let s = format!("{:e}", r);
        // 1.5e25 -> 1.5E+25
        let (m, e) = s.split_once('e').unwrap_or((&s, "0"));
        let e: i32 = e.parse().unwrap_or(0);
        return format!("{}E{}{:02}", m, if e < 0 { '-' } else { '+' }, e.abs());
    }
    if r.fract() == 0.0 && a < 1e16 {
        return format!("{}", r as i64);
    }
    let s = format!("{}", r);
    s
}
