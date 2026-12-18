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
            Value::Str(s) => display_text(s).into_owned(),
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

// ── IMAGE(): a picture held in a text value.
// The text starts with a private-use mark, then the fields joined by U+001F:
// source, alternative text, sizing (0 fit, 1 fill, 2 original, 3 custom), height, width.

/// The first character of a picture value.
pub const IMAGE_MARK: char = '\u{F8FF}';

/// A picture value's parts.
#[derive(Debug, Clone, PartialEq)]
pub struct ImageParts {
    pub src: String,
    pub alt: String,
    pub sizing: u8,
    pub height: Option<f64>,
    pub width: Option<f64>,
}

/// Builds the text of a picture value.
pub fn image_value(src: &str, alt: &str, sizing: u8, height: Option<f64>, width: Option<f64>) -> String {
    let n = |v: Option<f64>| v.map(num_text).unwrap_or_default();
    format!("{IMAGE_MARK}{src}\u{1f}{alt}\u{1f}{sizing}\u{1f}{}\u{1f}{}", n(height), n(width))
}

/// Reads a picture value; None for ordinary text.
pub fn image_parts(s: &str) -> Option<ImageParts> {
    let body = s.strip_prefix(IMAGE_MARK)?;
    let f: Vec<&str> = body.split('\u{1f}').collect();
    if f.len() != 5 {
        return None;
    }
    Some(ImageParts {
        src: f[0].to_string(),
        alt: f[1].to_string(),
        sizing: f[2].parse().unwrap_or(0),
        height: f[3].parse().ok(),
        width: f[4].parse().ok(),
    })
}

/// The text to show or save for a value's text: a picture value gives its alternative text.
pub fn display_text(s: &str) -> std::borrow::Cow<'_, str> {
    match image_parts(s) {
        Some(p) => std::borrow::Cow::Owned(p.alt),
        None => std::borrow::Cow::Borrowed(s),
    }
}
