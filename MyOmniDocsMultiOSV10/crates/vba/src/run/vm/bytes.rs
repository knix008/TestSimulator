//! Files opened For Binary or Random: bytes at a position, and variables as their bytes (Get, Put).

use super::*;
use crate::project::{decode, encode};
use crate::run::code_page;
use crate::run::value::Record;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;

/// The largest file a macro may write.
const MOST: usize = 500_000_000;

pub struct ByteFile {
    path: String,
    pub data: Vec<u8>,
    /// The byte the next Get or Put begins at, from 0.
    at: usize,
    /// The length of a record; 0: a file of bytes.
    pub record: usize,
    pub write: bool,
    changed: bool,
    /// The last reading came to the end.
    pub end: bool,
}

impl ByteFile {
    pub fn new(path: String, record: usize, write: bool) -> ByteFile {
        ByteFile { path, data: Vec::new(), at: 0, record, write, changed: false, end: true }
    }

    /// The page's answer: the bytes, or nothing for a file that is not there.
    pub fn filled(mut self: Box<Self>, a: &Json) -> Run<Box<ByteFile>> {
        match a["data"].as_str() {
            Some(d) => self.data = STANDARD.decode(d).map_err(|_| RtError::new(75))?,
            None if self.write => self.changed = true,
            None => return Err(RtError::new(53)),
        }
        self.end = self.data.is_empty();
        Ok(self)
    }

    pub fn save(self) -> Option<Json> {
        self.changed.then(|| json!({ "kind": "save", "path": self.path, "data": STANDARD.encode(&self.data) }))
    }

    fn seek(&mut self, n: usize) -> Run<()> {
        self.at = (n - 1).checked_mul(self.record.max(1)).filter(|a| *a < MOST).ok_or_else(|| RtError::new(63))?;
        Ok(())
    }
    /// What Seek gives: the next byte or record, from 1.
    fn next(&self) -> usize {
        self.at.div_ceil(self.record.max(1)) + 1
    }

    pub fn put(&mut self, bytes: &[u8]) -> Run<()> {
        if !self.write {
            return Err(RtError::new(54));
        }
        if self.record > 0 && bytes.len() > self.record {
            return Err(RtError::new(59));
        }
        let end = self.at + bytes.len().max(self.record);
        if end > MOST {
            return Err(RtError::new(7));
        }
        if self.data.len() < end {
            self.data.resize(end, 0);
        }
        self.data[self.at..self.at + bytes.len()].copy_from_slice(bytes);
        self.at = end;
        self.changed = true;
        Ok(())
    }

    /// `Input(n, #f)`.
    pub fn text(&mut self, count: usize) -> Run<String> {
        if self.at >= self.data.len() && count > 0 {
            return Err(RtError::new(62));
        }
        let end = self.at.saturating_add(count).min(self.data.len());
        let t = decode(&self.data[self.at.min(end)..end], code_page());
        self.at = end;
        self.end = end >= self.data.len();
        Ok(t)
    }
    /// `Line Input #f`.
    pub fn line(&mut self) -> Run<String> {
        let rest = self.data.get(self.at..).filter(|r| !r.is_empty()).ok_or_else(|| RtError::new(62))?;
        let end = rest.iter().position(|b| matches!(b, b'\r' | b'\n')).unwrap_or(rest.len());
        let t = decode(&rest[..end], code_page());
        self.at += end + 1 + (rest.get(end) == Some(&b'\r') && rest.get(end + 1) == Some(&b'\n')) as usize;
        self.end = self.at >= self.data.len();
        Ok(t)
    }
}

/// A value's bytes. `inside`: in a record, a Variant or a record file, where texts and arrays tell their length.
fn bytes_of(v: &Value, ty: &Ty, inside: bool, out: &mut Vec<u8>) -> Run<()> {
    if out.len() > MOST {
        return Err(RtError::new(7));
    }
    if ty.is_variant() && !matches!(v, Value::Array(_)) {
        out.extend((v.var_type() as i16).to_le_bytes());
    }
    match v {
        Value::Empty | Value::Null => {}
        Value::Bool(b) => out.extend((-(*b as i16)).to_le_bytes()),
        Value::Byte(b) => out.push(*b),
        Value::Int(n) => out.extend(n.to_le_bytes()),
        Value::Long(n) => out.extend(n.to_le_bytes()),
        Value::LongLong(n) | Value::Currency(n) => out.extend(n.to_le_bytes()),
        Value::Single(n) => out.extend(n.to_le_bytes()),
        Value::Double(n) | Value::Date(n) => out.extend(n.to_le_bytes()),
        Value::Str(s) => {
            let mut b = encode(s, code_page());
            match ty {
                Ty::FixedStr(n) => b.resize(*n as usize, b' '),
                _ if inside || ty.is_variant() => out.extend(u16::try_from(b.len()).map_err(|_| RtError::new(59))?.to_le_bytes()),
                _ => {}
            }
            out.extend(b);
        }
        Value::Array(a) => {
            if inside && !a.fixed {
                out.extend((a.dims.len() as u16).to_le_bytes());
                for (low, high) in &a.dims {
                    out.extend((high - low + 1).to_le_bytes());
                    out.extend(low.to_le_bytes());
                }
            }
            for x in &a.data {
                bytes_of(x, &a.ty, inside, out)?;
            }
        }
        Value::Record(r) => {
            for (x, (_, t)) in r.fields.iter().zip(&r.def.fields) {
                bytes_of(x, t, true, out)?;
            }
        }
        Value::Missing | Value::Decimal(_) | Value::Error(_) | Value::Object(_) => return Err(RtError::new(13)),
    }
    Ok(())
}

/// The bytes a Get still has.
struct Rest<'a> {
    data: &'a [u8],
    at: usize,
    short: bool,
}
impl Rest<'_> {
    fn take(&mut self, n: usize) -> Option<&[u8]> {
        let Some(end) = self.at.checked_add(n).filter(|e| *e <= self.data.len()) else {
            self.short = true;
            self.at = self.data.len();
            return None;
        };
        let part = &self.data[self.at..end];
        self.at = end;
        Some(part)
    }
    fn number<const N: usize>(&mut self) -> [u8; N] {
        self.take(N).and_then(|b| b.try_into().ok()).unwrap_or([0; N])
    }
}

/// Fills a variable of a type; `old` is what it holds.
fn value_of(old: &Value, ty: &Ty, inside: bool, r: &mut Rest) -> Run<Value> {
    let kind = |n: i16| {
        Some(match n {
            2 => Ty::Int,
            3 => Ty::Long,
            4 => Ty::Single,
            5 => Ty::Double,
            6 => Ty::Currency,
            7 => Ty::Date,
            8 => Ty::Str,
            11 => Ty::Bool,
            17 => Ty::Byte,
            20 => Ty::LongLong,
            _ => return None,
        })
    };
    Ok(match ty {
        Ty::Byte => Value::Byte(r.number::<1>()[0]),
        Ty::Bool => Value::Bool(i16::from_le_bytes(r.number()) != 0),
        Ty::Int => Value::Int(i16::from_le_bytes(r.number())),
        Ty::Long => Value::Long(i32::from_le_bytes(r.number())),
        Ty::LongLong => Value::LongLong(i64::from_le_bytes(r.number())),
        Ty::Currency => Value::Currency(i64::from_le_bytes(r.number())),
        Ty::Single => Value::Single(f32::from_le_bytes(r.number())),
        Ty::Double => Value::Double(f64::from_le_bytes(r.number())),
        Ty::Date => Value::Date(f64::from_le_bytes(r.number())),
        Ty::FixedStr(n) => {
            let n = *n as usize;
            match r.take(n) {
                Some(b) => {
                    // (A letter of two bytes makes the text shorter: it is filled up again.)
                    let t = decode(b, code_page());
                    let have = t.chars().count();
                    Value::str(&(t + &" ".repeat(n.saturating_sub(have))))
                }
                None => ty.initial(),
            }
        }
        Ty::Str => {
            let mut n = if inside { u16::from_le_bytes(r.number()) as usize } else { encode(&old.to_text()?, code_page()).len() };
            if r.at + n > r.data.len() {
                // What is left.
                r.short = true;
                n = r.data.len() - r.at;
            }
            let t = r.take(n).map(|b| decode(b, code_page())).unwrap_or_default();
            Value::str(&t)
        }
        Ty::Variant => match old {
            Value::Array(a) => value_of(old, &Ty::Array(Rc::new(a.ty.clone()), Rc::from(a.dims.clone())), inside, r)?,
            _ => match i16::from_le_bytes(r.number()) {
                _ if r.short => Value::Empty,
                0 => Value::Empty,
                1 => Value::Null,
                n => value_of(&Value::Empty, &kind(n).ok_or_else(|| RtError::new(458))?, true, r)?,
            },
        },
        Ty::Array(item, _) => {
            let Value::Array(a) = old else { return Err(RtError::new(13)) };
            let mut a = (**a).clone();
            if inside && !a.fixed {
                let n = u16::from_le_bytes(r.number()) as usize;
                if n > 60 {
                    return Err(RtError::new(59));
                }
                let mut dims = Vec::with_capacity(n);
                for _ in 0..n {
                    let (count, low) = (i32::from_le_bytes(r.number()), i32::from_le_bytes(r.number()));
                    dims.push((low, low.saturating_add(count.max(0) - 1)));
                }
                if dims.iter().map(|(a, b)| (*b as i64 - *a as i64 + 1) as f64).product::<f64>() > MAX_ELEMENTS as f64 {
                    return Err(RtError::new(7));
                }
                a = Array::new((**item).clone(), dims, false);
            }
            for x in a.data.iter_mut() {
                *x = value_of(x, item, inside, r)?;
            }
            Value::Array(Rc::new(a))
        }
        Ty::Record(def) => {
            let Value::Record(old) = old else { return Err(RtError::new(13)) };
            let fields = old.fields.iter().zip(&def.fields).map(|(x, (_, t))| value_of(x, t, true, r)).collect::<Run<Vec<_>>>()?;
            Value::Record(Rc::new(Record { def: def.clone(), fields }))
        }
        Ty::Object(_) => return Err(RtError::new(13)),
    })
}

impl Machine {
    /// `Get #n, at, var` and `Put #n, at, var`.
    pub(super) fn file_bytes(&mut self, put: bool, n: i32, at: Option<usize>, var: Item) -> Run<()> {
        let f = match self.files.get_mut(&n) {
            Some(FileState::Bytes(f)) => f,
            Some(_) => return Err(RtError::new(54)),
            None => return Err(RtError::new(52)),
        };
        if let Some(at) = at {
            f.seek(at)?;
        }
        let inside = f.record > 0;
        if put {
            let mut out = Vec::new();
            match &var {
                Item::P(p) => with_mut(p, &mut |v, ty| bytes_of(v, ty, inside, &mut out))?,
                // (A plain value is written as its own type.)
                Item::V(v) => bytes_of(v, &Ty::Str, inside, &mut out)?,
            }
            return f.put(&out);
        }
        let Item::P(p) = &var else { return Err(RtError::new(13)) };
        let mut rest = Rest { data: &f.data, at: f.at.min(f.data.len()), short: false };
        with_mut(p, &mut |v, ty| {
            *v = value_of(v, ty, inside, &mut rest)?;
            Ok(())
        })?;
        let (at, short) = (rest.at, rest.short);
        f.end = short;
        f.at = if inside { f.at + f.record } else { at };
        Ok(())
    }

    /// Seek and Loc as functions, Seek as a statement.
    pub(super) fn file_place(&mut self, what: &str, n: i32, to: Option<&Value>) -> Run<Value> {
        let f = self.files.get_mut(&n).ok_or_else(|| RtError::new(52))?;
        let to = to.map(|v| v.to_whole(1, i64::MAX)).transpose()?.map(|n| n as usize);
        let loc = what == "loc";
        let at = match (f, to) {
            (FileState::Bytes(f), Some(to)) => {
                f.seek(to)?;
                return Ok(Value::Empty);
            }
            (FileState::Read(c, at), Some(to)) => {
                *at = (to - 1).min(c.len());
                return Ok(Value::Empty);
            }
            (FileState::Write(..), Some(_)) => return Err(RtError::new(54)),
            (FileState::Bytes(f), None) => f.next() - loc as usize,
            // Texts: Loc counts in blocks of 128.
            (FileState::Read(_, at), None) => if loc { at.div_ceil(128).max(1) } else { *at + 1 },
            (FileState::Write(_, t), None) => if loc { t.len().div_ceil(128).max(1) } else { t.len() + 1 },
        };
        Ok(Value::int(at as i64))
    }
}
