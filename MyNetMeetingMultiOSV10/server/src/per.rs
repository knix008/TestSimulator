//! ASN.1 aligned PER (X.691), driven by a table of types: what H.323 speaks (H.225.0 call signalling
//! and the H.245 messages it carries). The table (h323.json) is the ITU-T H.225.0 and H.245 ASN.1,
//! cut down to what PER needs: for each type its kind, its constraints, its components and which of
//! them are optional or extension additions.
//!
//! A value is JSON: a SEQUENCE is an object of the components present, a CHOICE an object with one
//! key (the alternative), SEQUENCE OF an array, INTEGER a number, ENUMERATED and character strings a
//! string, BOOLEAN a bool, NULL null, OCTET STRING and open types hex, BIT STRING "0101…", OBJECT
//! IDENTIFIER "0.0.8.2250.0.4". An extension the table does not know is skipped when reading.

use serde_json::{Map, Value};
use std::collections::HashMap;
use std::sync::OnceLock;

#[derive(Debug, Clone, Copy, Default)]
struct Size {
    lo: u64,
    hi: Option<u64>,
    ext: bool,
}

#[derive(Debug)]
enum Node {
    Seq { root: Vec<(String, Node, bool)>, ext: Option<Vec<(String, Node)>> },
    Choice { root: Vec<(String, Node)>, ext: Option<Vec<(String, Node)>> },
    SeqOf { item: Box<Node>, size: Size },
    Int { lo: Option<i64>, hi: Option<i64>, ext: bool },
    Enum { root: Vec<String>, ext: Option<Vec<String>> },
    Bool,
    Null,
    Oid,
    /// An open type, REAL, or a string without a known size per character: a length and octets.
    Raw,
    Oct(Size),
    Bits(Size),
    /// A string of known-multiplier characters: its permitted alphabet (sorted codes).
    Str { size: Size, alphabet: Vec<u32> },
    /// GeneralString and the like: a length and octets (UTF-8 here).
    Text,
    Ref(String),
}

pub struct Schema {
    types: HashMap<String, Node>,
}

fn size_of(j: &Value) -> Size {
    Size { lo: j["lo"].as_u64().unwrap_or(0), hi: j["hi"].as_u64(), ext: j["x"].as_u64() == Some(1) }
}

fn node(j: &Value) -> Node {
    if let Some(r) = j["r"].as_str() {
        return Node::Ref(r.to_string());
    }
    let named = |list: &Value| -> Vec<(String, Node)> { list.as_array().map(|a| a.iter().map(|p| (p[0].as_str().unwrap_or("").to_string(), node(&p[1]))).collect()).unwrap_or_default() };
    match j["k"].as_str().unwrap_or("") {
        "seq" => Node::Seq {
            root: j["f"].as_array().map(|a| a.iter().map(|p| (p[0].as_str().unwrap_or("").to_string(), node(&p[1]), p[2].as_u64() == Some(1))).collect()).unwrap_or_default(),
            ext: j.get("x").map(named),
        },
        "choice" => Node::Choice { root: named(&j["a"]), ext: j.get("x").map(named) },
        "seqof" => Node::SeqOf { item: Box::new(node(&j["e"])), size: size_of(j) },
        "int" => Node::Int { lo: j["lo"].as_i64(), hi: j["hi"].as_i64(), ext: j["x"].as_u64() == Some(1) },
        "enum" => {
            let names = |v: &Value| v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect::<Vec<_>>()).unwrap_or_default();
            Node::Enum { root: names(&j["r"]), ext: j.get("x").map(names) }
        }
        "bool" => Node::Bool,
        "null" => Node::Null,
        "oid" => Node::Oid,
        "oct" => Node::Oct(size_of(j)),
        "bits" => Node::Bits(size_of(j)),
        "str" => {
            let alphabet: Vec<u32> = match (j["al"].as_str(), j["s"].as_str().unwrap_or("")) {
                (Some(al), _) => {
                    let mut v: Vec<u32> = al.chars().map(u32::from).collect();
                    v.sort_unstable();
                    v.dedup();
                    v
                }
                (None, "ia5") => (0..128).collect(),
                (None, "bmp") => (0..65536).collect(),
                (None, "num") => " 0123456789".chars().map(u32::from).collect(),
                (None, "vis") => (32..127).collect(),
                (None, "print") => {
                    let mut v: Vec<u32> = " '()+,-./:=?".chars().chain('0'..='9').chain('A'..='Z').chain('a'..='z').map(u32::from).collect();
                    v.sort_unstable();
                    v
                }
                _ => return Node::Text,
            };
            Node::Str { size: size_of(j), alphabet }
        }
        _ => Node::Raw,
    }
}

/// The H.225.0 / H.245 table.
pub fn schema() -> &'static Schema {
    static S: OnceLock<Schema> = OnceLock::new();
    S.get_or_init(|| {
        let all: Map<String, Value> = serde_json::from_str(include_str!("h323.json")).expect("h323.json");
        Schema { types: all.iter().map(|(k, v)| (k.clone(), node(v))).collect() }
    })
}

// ───────── bits

#[derive(Default)]
pub struct Writer {
    pub buf: Vec<u8>,
    bits: usize,
}

impl Writer {
    fn bit(&mut self, b: bool) {
        if self.bits.is_multiple_of(8) {
            self.buf.push(0);
        }
        if b {
            let last = self.buf.len() - 1;
            self.buf[last] |= 0x80 >> (self.bits % 8);
        }
        self.bits += 1;
    }
    fn bits(&mut self, v: u64, n: u32) {
        for i in (0..n).rev() {
            self.bit((v >> i) & 1 == 1);
        }
    }
    fn align(&mut self) {
        self.bits = self.buf.len() * 8;
    }
    fn octets(&mut self, b: &[u8]) {
        if self.bits.is_multiple_of(8) {
            self.buf.extend_from_slice(b);
            self.bits += b.len() * 8;
        } else {
            for x in b {
                self.bits(u64::from(*x), 8);
            }
        }
    }
}

pub struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

type R<T> = Result<T, String>;

impl<'a> Reader<'a> {
    pub fn new(data: &'a [u8]) -> Reader<'a> {
        Reader { data, pos: 0 }
    }
    fn bit(&mut self) -> R<bool> {
        let byte = self.data.get(self.pos / 8).ok_or("per.short")?;
        let b = byte & (0x80 >> (self.pos % 8)) != 0;
        self.pos += 1;
        Ok(b)
    }
    fn bits(&mut self, n: u32) -> R<u64> {
        if n > 64 {
            return Err("per.tooLong".into());
        }
        let mut v = 0u64;
        for _ in 0..n {
            v = (v << 1) | u64::from(self.bit()?);
        }
        Ok(v)
    }
    fn align(&mut self) {
        self.pos = self.pos.div_ceil(8) * 8;
    }
    fn octets(&mut self, n: usize) -> R<Vec<u8>> {
        if self.pos.is_multiple_of(8) {
            let start = self.pos / 8;
            let out = self.data.get(start..start + n).ok_or("per.short")?.to_vec();
            self.pos += n * 8;
            Ok(out)
        } else {
            (0..n).map(|_| self.bits(8).map(|b| b as u8)).collect()
        }
    }
}

/// Bits for 0..range-1.
fn bits_for(range: u64) -> u32 {
    if range <= 1 {
        0
    } else {
        64 - (range - 1).leading_zeros()
    }
}

fn octets_for(v: u64) -> usize {
    (((64 - v.leading_zeros()) as usize).div_ceil(8)).max(1)
}

fn put_constrained(w: &mut Writer, v: u64, range: u64) {
    if range <= 1 {
    } else if range <= 255 {
        w.bits(v, bits_for(range));
    } else if range == 256 {
        w.align();
        w.bits(v, 8);
    } else if range <= 65536 {
        w.align();
        w.bits(v, 16);
    } else {
        let n = octets_for(v);
        w.bits(n as u64 - 1, bits_for(octets_for(range - 1) as u64));
        w.align();
        w.bits(v, 8 * n as u32);
    }
}

fn get_constrained(r: &mut Reader, range: u64) -> R<u64> {
    if range <= 1 {
        Ok(0)
    } else if range <= 255 {
        r.bits(bits_for(range))
    } else if range == 256 {
        r.align();
        r.bits(8)
    } else if range <= 65536 {
        r.align();
        r.bits(16)
    } else {
        let n = r.bits(bits_for(octets_for(range - 1) as u64))? + 1;
        r.align();
        r.bits(8 * n as u32)
    }
}

fn put_unconstrained_len(w: &mut Writer, n: usize) -> R<()> {
    w.align();
    if n < 128 {
        w.bits(n as u64, 8);
    } else if n < 16384 {
        w.bits(0x8000 | n as u64, 16);
    } else {
        return Err("per.fragmented".into());
    }
    Ok(())
}

fn get_unconstrained_len(r: &mut Reader) -> R<usize> {
    r.align();
    let first = r.bits(8)?;
    if first & 0x80 == 0 {
        Ok(first as usize)
    } else if first & 0x40 == 0 {
        Ok((((first & 0x3f) << 8) | r.bits(8)?) as usize)
    } else {
        Err("per.fragmented".into())
    }
}

/// A length under a size constraint (after its extension bit, if any).
fn put_len(w: &mut Writer, n: usize, s: Size) -> R<()> {
    let n64 = n as u64;
    let inside = n64 >= s.lo && s.hi.is_none_or(|h| n64 <= h);
    if s.ext {
        w.bit(!inside);
    } else if !inside {
        return Err("per.size".into());
    }
    match s.hi {
        Some(hi) if inside && hi < 65536 => {
            if hi != s.lo {
                put_constrained(w, n64 - s.lo, hi - s.lo + 1);
            }
            Ok(())
        }
        _ => put_unconstrained_len(w, n),
    }
}

fn get_len(r: &mut Reader, s: Size) -> R<(usize, bool)> {
    let outside = s.ext && r.bit()?;
    match s.hi {
        Some(hi) if !outside && hi < 65536 => {
            let n = if hi == s.lo { s.lo } else { s.lo + get_constrained(r, hi - s.lo + 1)? };
            Ok((n as usize, true))
        }
        _ => Ok((get_unconstrained_len(r)?, false)),
    }
}

fn put_small_len(w: &mut Writer, n: usize) -> R<()> {
    if (1..=64).contains(&n) {
        w.bit(false);
        w.bits(n as u64 - 1, 6);
        Ok(())
    } else {
        w.bit(true);
        put_unconstrained_len(w, n)
    }
}

fn get_small_len(r: &mut Reader) -> R<usize> {
    if r.bit()? {
        get_unconstrained_len(r)
    } else {
        Ok(r.bits(6)? as usize + 1)
    }
}

fn put_small_number(w: &mut Writer, n: usize) -> R<()> {
    if n < 64 {
        w.bit(false);
        w.bits(n as u64, 6);
        Ok(())
    } else {
        w.bit(true);
        let o = octets_for(n as u64);
        put_unconstrained_len(w, o)?;
        w.bits(n as u64, 8 * o as u32);
        Ok(())
    }
}

fn get_small_number(r: &mut Reader) -> R<usize> {
    if r.bit()? {
        let o = get_unconstrained_len(r)?;
        if o > 4 {
            return Err("per.tooLong".into());
        }
        Ok(r.bits(8 * o as u32)? as usize)
    } else {
        Ok(r.bits(6)? as usize)
    }
}

fn put_open(w: &mut Writer, inner: Writer) -> R<()> {
    let bytes = if inner.buf.is_empty() { vec![0] } else { inner.buf };
    put_unconstrained_len(w, bytes.len())?;
    w.octets(&bytes);
    Ok(())
}

fn get_open(r: &mut Reader) -> R<Vec<u8>> {
    let n = get_unconstrained_len(r)?;
    r.octets(n)
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn unhex(s: &str) -> R<Vec<u8>> {
    if !s.len().is_multiple_of(2) {
        return Err("per.hex".into());
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).map_err(|_| "per.hex".to_string())).collect()
}

fn oid_encode(s: &str) -> R<Vec<u8>> {
    let arcs: Vec<u64> = s.split('.').map(|x| x.parse::<u64>().map_err(|_| "per.oid".to_string())).collect::<R<_>>()?;
    if arcs.len() < 2 {
        return Err("per.oid".into());
    }
    let mut out = Vec::new();
    let mut put = |mut v: u64| {
        let mut tmp = vec![(v & 0x7f) as u8];
        v >>= 7;
        while v > 0 {
            tmp.push(0x80 | (v & 0x7f) as u8);
            v >>= 7;
        }
        tmp.reverse();
        out.extend(tmp);
    };
    put(arcs[0] * 40 + arcs[1]);
    for a in &arcs[2..] {
        put(*a);
    }
    Ok(out)
}

fn oid_decode(b: &[u8]) -> String {
    let mut arcs = Vec::new();
    let mut v = 0u64;
    for x in b {
        v = (v << 7) | u64::from(x & 0x7f);
        if x & 0x80 == 0 {
            if arcs.is_empty() {
                let first = (v / 40).min(2);
                arcs.push(first);
                arcs.push(v - first * 40);
            } else {
                arcs.push(v);
            }
            v = 0;
        }
    }
    arcs.iter().map(u64::to_string).collect::<Vec<_>>().join(".")
}

/// Bits per character in the aligned variant, and whether characters go as their index.
fn char_bits(alphabet: &[u32]) -> (u32, bool) {
    let b = bits_for(alphabet.len() as u64);
    let b2 = [0u32, 1, 2, 4, 8, 16, 32].into_iter().find(|x| *x >= b).unwrap_or(32);
    let max = alphabet.last().copied().unwrap_or(0);
    (b2, u64::from(max) > (1u64 << b2) - 1)
}

impl Schema {
    fn get(&self, name: &str) -> R<&Node> {
        self.types.get(name).ok_or_else(|| format!("per.unknownType {name}"))
    }

    /// Encodes `v` as the named type ("H323-MESSAGES.H323_UserInformation").
    pub fn encode(&self, ty: &str, v: &Value) -> R<Vec<u8>> {
        let mut w = Writer::default();
        self.put(&mut w, self.get(ty)?, v, 0)?;
        if w.buf.is_empty() {
            w.buf.push(0);
        }
        Ok(w.buf)
    }

    pub fn decode(&self, ty: &str, b: &[u8]) -> R<Value> {
        let mut r = Reader::new(b);
        self.take(&mut r, self.get(ty)?, 0)
    }

    fn put(&self, w: &mut Writer, n: &Node, v: &Value, depth: u32) -> R<()> {
        if depth > 80 {
            return Err("per.deep".into());
        }
        match n {
            Node::Ref(name) => self.put(w, self.get(name)?, v, depth + 1),
            Node::Seq { root, ext } => {
                let o = v.as_object().ok_or("per.notObject")?;
                let adds: Vec<bool> = ext.as_ref().map(|e| e.iter().map(|(k, _)| o.contains_key(k)).collect()).unwrap_or_default();
                if ext.is_some() {
                    w.bit(adds.iter().any(|x| *x));
                }
                for (k, _, opt) in root {
                    if *opt {
                        w.bit(o.contains_key(k));
                    }
                }
                for (k, t, opt) in root {
                    match o.get(k) {
                        Some(x) => self.put(w, t, x, depth + 1).map_err(|e| format!("{k}: {e}"))?,
                        None if *opt => {}
                        None => return Err(format!("per.missing {k}")),
                    }
                }
                if adds.iter().any(|x| *x) {
                    let e = ext.as_ref().unwrap();
                    put_small_len(w, e.len())?;
                    for p in &adds {
                        w.bit(*p);
                    }
                    for (k, t) in e {
                        if let Some(x) = o.get(k) {
                            let mut inner = Writer::default();
                            self.put(&mut inner, t, x, depth + 1).map_err(|e| format!("{k}: {e}"))?;
                            put_open(w, inner)?;
                        }
                    }
                }
                Ok(())
            }
            Node::Choice { root, ext } => {
                let o = v.as_object().filter(|o| o.len() == 1).ok_or("per.notChoice")?;
                let (k, x) = o.iter().next().unwrap();
                if let Some(i) = root.iter().position(|(n, _)| n == k) {
                    if ext.is_some() {
                        w.bit(false);
                    }
                    put_constrained(w, i as u64, root.len() as u64);
                    return self.put(w, &root[i].1, x, depth + 1).map_err(|e| format!("{k}: {e}"));
                }
                let e = ext.as_ref().ok_or_else(|| format!("per.noAlternative {k}"))?;
                let i = e.iter().position(|(n, _)| n == k).ok_or_else(|| format!("per.noAlternative {k}"))?;
                w.bit(true);
                put_small_number(w, i)?;
                let mut inner = Writer::default();
                self.put(&mut inner, &e[i].1, x, depth + 1).map_err(|e| format!("{k}: {e}"))?;
                put_open(w, inner)
            }
            Node::SeqOf { item, size } => {
                let a = v.as_array().ok_or("per.notArray")?;
                put_len(w, a.len(), *size)?;
                for x in a {
                    self.put(w, item, x, depth + 1)?;
                }
                Ok(())
            }
            Node::Int { lo, hi, ext } => {
                let x = v.as_i64().ok_or("per.notInteger")?;
                let inside = lo.is_none_or(|l| x >= l) && hi.is_none_or(|h| x <= h);
                if *ext {
                    w.bit(!inside);
                } else if !inside {
                    return Err(format!("per.range {x}"));
                }
                match (lo, hi) {
                    (Some(l), Some(h)) if inside => {
                        put_constrained(w, (x - l) as u64, (h - l) as u64 + 1);
                        Ok(())
                    }
                    (Some(l), _) if inside => {
                        let u = (x - l) as u64;
                        let n = octets_for(u);
                        put_unconstrained_len(w, n)?;
                        w.bits(u, 8 * n as u32);
                        Ok(())
                    }
                    _ => {
                        let mut n = 1;
                        while n < 8 && !(-(1i64 << (8 * n - 1))..(1i64 << (8 * n - 1))).contains(&x) {
                            n += 1;
                        }
                        put_unconstrained_len(w, n)?;
                        w.bits((x as u64) & if n == 8 { u64::MAX } else { (1u64 << (8 * n)) - 1 }, 8 * n as u32);
                        Ok(())
                    }
                }
            }
            Node::Enum { root, ext } => {
                let s = v.as_str().ok_or("per.notEnum")?;
                if let Some(i) = root.iter().position(|x| x == s) {
                    if ext.is_some() {
                        w.bit(false);
                    }
                    put_constrained(w, i as u64, root.len() as u64);
                    return Ok(());
                }
                let i = ext.as_ref().and_then(|e| e.iter().position(|x| x == s)).ok_or_else(|| format!("per.enum {s}"))?;
                w.bit(true);
                put_small_number(w, i)
            }
            Node::Bool => {
                w.bit(v.as_bool().ok_or("per.notBool")?);
                Ok(())
            }
            Node::Null => Ok(()),
            Node::Oid => {
                let b = oid_encode(v.as_str().ok_or("per.notOid")?)?;
                put_unconstrained_len(w, b.len())?;
                w.octets(&b);
                Ok(())
            }
            Node::Raw => {
                let b = unhex(v.as_str().ok_or("per.notHex")?)?;
                put_unconstrained_len(w, b.len())?;
                w.octets(&b);
                Ok(())
            }
            Node::Text => {
                let b = v.as_str().ok_or("per.notString")?.as_bytes();
                put_unconstrained_len(w, b.len())?;
                w.octets(b);
                Ok(())
            }
            Node::Oct(s) => {
                let b = unhex(v.as_str().ok_or("per.notHex")?)?;
                let fixed = s.hi == Some(s.lo) && !s.ext;
                if fixed && s.lo < 65536 {
                    if b.len() as u64 != s.lo {
                        return Err("per.size".into());
                    }
                    if s.lo > 2 {
                        w.align();
                    }
                    w.octets(&b);
                    return Ok(());
                }
                put_len(w, b.len(), *s)?;
                if !b.is_empty() {
                    w.align();
                }
                w.octets(&b);
                Ok(())
            }
            Node::Bits(s) => {
                let bits: Vec<bool> = v.as_str().ok_or("per.notBits")?.chars().map(|c| c == '1').collect();
                let fixed = s.hi == Some(s.lo) && !s.ext;
                if fixed && s.lo < 65536 {
                    if bits.len() as u64 != s.lo {
                        return Err("per.size".into());
                    }
                    if s.lo > 16 {
                        w.align();
                    }
                } else {
                    put_len(w, bits.len(), *s)?;
                    if !bits.is_empty() {
                        w.align();
                    }
                }
                for b in bits {
                    w.bit(b);
                }
                Ok(())
            }
            Node::Str { size, alphabet } => {
                let chars: Vec<u32> = v.as_str().ok_or("per.notString")?.chars().map(u32::from).collect();
                let (b, index) = char_bits(alphabet);
                let fixed = size.hi == Some(size.lo) && !size.ext;
                let ub_bits = size.hi.map(|h| h * u64::from(b));
                if fixed && size.lo < 65536 {
                    if chars.len() as u64 != size.lo {
                        return Err("per.size".into());
                    }
                    if ub_bits.is_some_and(|x| x > 16) {
                        w.align();
                    }
                } else {
                    put_len(w, chars.len(), *size)?;
                    if !chars.is_empty() && ub_bits.is_none_or(|x| x > 16) {
                        w.align();
                    }
                }
                for c in chars {
                    let code = if index { alphabet.binary_search(&c).map_err(|_| format!("per.char {c}"))? as u64 } else {
                        if alphabet.binary_search(&c).is_err() {
                            return Err(format!("per.char {c}"));
                        }
                        u64::from(c)
                    };
                    w.bits(code, b);
                }
                Ok(())
            }
        }
    }

    fn take(&self, r: &mut Reader, n: &Node, depth: u32) -> R<Value> {
        if depth > 80 {
            return Err("per.deep".into());
        }
        match n {
            Node::Ref(name) => self.take(r, self.get(name)?, depth + 1),
            Node::Seq { root, ext } => {
                let extended = ext.is_some() && r.bit()?;
                let mut present = Vec::new();
                for (_, _, opt) in root {
                    present.push(!*opt || r.bit()?);
                }
                let mut o = Map::new();
                for ((k, t, _), p) in root.iter().zip(present) {
                    if p {
                        o.insert(k.clone(), self.take(r, t, depth + 1).map_err(|e| format!("{k}: {e}"))?);
                    }
                }
                if extended {
                    let count = get_small_len(r)?;
                    let mut bitmap = Vec::with_capacity(count);
                    for _ in 0..count {
                        bitmap.push(r.bit()?);
                    }
                    let e = ext.as_ref().unwrap();
                    for (i, p) in bitmap.into_iter().enumerate() {
                        if !p {
                            continue;
                        }
                        let bytes = get_open(r)?;
                        if let Some((k, t)) = e.get(i) {
                            let mut sub = Reader::new(&bytes);
                            o.insert(k.clone(), self.take(&mut sub, t, depth + 1).map_err(|e| format!("{k}: {e}"))?);
                        }
                    }
                }
                Ok(Value::Object(o))
            }
            Node::Choice { root, ext } => {
                let extended = ext.is_some() && r.bit()?;
                let mut o = Map::new();
                if !extended {
                    let i = get_constrained(r, root.len() as u64)? as usize;
                    let (k, t) = root.get(i).ok_or("per.badChoice")?;
                    o.insert(k.clone(), self.take(r, t, depth + 1).map_err(|e| format!("{k}: {e}"))?);
                } else {
                    let i = get_small_number(r)?;
                    let bytes = get_open(r)?;
                    match ext.as_ref().unwrap().get(i) {
                        Some((k, t)) => {
                            let mut sub = Reader::new(&bytes);
                            o.insert(k.clone(), self.take(&mut sub, t, depth + 1).map_err(|e| format!("{k}: {e}"))?);
                        }
                        None => {
                            o.insert("?".into(), Value::from(i));
                        }
                    }
                }
                Ok(Value::Object(o))
            }
            Node::SeqOf { item, size } => {
                let (count, _) = get_len(r, *size)?;
                if count > 10_000 {
                    return Err("per.tooMany".into());
                }
                let mut a = Vec::with_capacity(count.min(64));
                for _ in 0..count {
                    a.push(self.take(r, item, depth + 1)?);
                }
                Ok(Value::Array(a))
            }
            Node::Int { lo, hi, ext } => {
                let outside = *ext && r.bit()?;
                match (lo, hi) {
                    (Some(l), Some(h)) if !outside => Ok(Value::from(l + get_constrained(r, (h - l) as u64 + 1)? as i64)),
                    (Some(l), _) if !outside => {
                        let n = get_unconstrained_len(r)?;
                        if n == 0 || n > 8 {
                            return Err("per.int".into());
                        }
                        Ok(Value::from(l + r.bits(8 * n as u32)? as i64))
                    }
                    _ => {
                        let n = get_unconstrained_len(r)?;
                        if n == 0 || n > 8 {
                            return Err("per.int".into());
                        }
                        let raw = r.bits(8 * n as u32)?;
                        let shift = 64 - 8 * n as u32;
                        Ok(Value::from(((raw << shift) as i64) >> shift))
                    }
                }
            }
            Node::Enum { root, ext } => {
                if ext.is_some() && r.bit()? {
                    let i = get_small_number(r)?;
                    return Ok(Value::from(ext.as_ref().unwrap().get(i).cloned().unwrap_or_else(|| "?".into())));
                }
                let i = get_constrained(r, root.len() as u64)? as usize;
                Ok(Value::from(root.get(i).cloned().ok_or("per.badEnum")?))
            }
            Node::Bool => Ok(Value::Bool(r.bit()?)),
            Node::Null => Ok(Value::Null),
            Node::Oid => {
                let n = get_unconstrained_len(r)?;
                Ok(Value::from(oid_decode(&r.octets(n)?)))
            }
            Node::Raw => Ok(Value::from(hex(&get_open(r)?))),
            Node::Text => {
                let n = get_unconstrained_len(r)?;
                Ok(Value::from(String::from_utf8_lossy(&r.octets(n)?).into_owned()))
            }
            Node::Oct(s) => {
                let fixed = s.hi == Some(s.lo) && !s.ext;
                if fixed && s.lo < 65536 {
                    if s.lo > 2 {
                        r.align();
                    }
                    return Ok(Value::from(hex(&r.octets(s.lo as usize)?)));
                }
                let (n, _) = get_len(r, *s)?;
                if n > 0 {
                    r.align();
                }
                Ok(Value::from(hex(&r.octets(n)?)))
            }
            Node::Bits(s) => {
                let fixed = s.hi == Some(s.lo) && !s.ext;
                let n = if fixed && s.lo < 65536 {
                    if s.lo > 16 {
                        r.align();
                    }
                    s.lo as usize
                } else {
                    let (n, _) = get_len(r, *s)?;
                    if n > 0 {
                        r.align();
                    }
                    n
                };
                let mut out = String::with_capacity(n);
                for _ in 0..n {
                    out.push(if r.bit()? { '1' } else { '0' });
                }
                Ok(Value::from(out))
            }
            Node::Str { size, alphabet } => {
                let (b, index) = char_bits(alphabet);
                let fixed = size.hi == Some(size.lo) && !size.ext;
                let ub_bits = size.hi.map(|h| h * u64::from(b));
                let n = if fixed && size.lo < 65536 {
                    if ub_bits.is_some_and(|x| x > 16) {
                        r.align();
                    }
                    size.lo as usize
                } else {
                    let (n, _) = get_len(r, *size)?;
                    if n > 0 && ub_bits.is_none_or(|x| x > 16) {
                        r.align();
                    }
                    n
                };
                let mut out = String::with_capacity(n);
                for _ in 0..n {
                    let code = r.bits(b)?;
                    let c = if index { *alphabet.get(code as usize).ok_or("per.char")? } else { code as u32 };
                    out.push(char::from_u32(c).unwrap_or('\u{fffd}'));
                }
                Ok(Value::from(out))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn whole_numbers_lengths_and_alignment() {
        // Bit fields for small ranges, octets for 256 and 64K, a length of octets above.
        let mut w = Writer::default();
        put_constrained(&mut w, 5, 8); // 101
        put_constrained(&mut w, 200, 256); // aligned 0xc8
        put_constrained(&mut w, 0x1234, 65536); // aligned 0x1234
        put_constrained(&mut w, 0x01_0000, 1 << 32); // length 3-1 in 2 bits, aligned 01 00 00
        assert_eq!(w.buf, vec![0xa0, 0xc8, 0x12, 0x34, 0x80, 0x01, 0x00, 0x00]);
        let mut r = Reader::new(&w.buf);
        assert_eq!(get_constrained(&mut r, 8).unwrap(), 5);
        assert_eq!(get_constrained(&mut r, 256).unwrap(), 200);
        assert_eq!(get_constrained(&mut r, 65536).unwrap(), 0x1234);
        assert_eq!(get_constrained(&mut r, 1 << 32).unwrap(), 0x01_0000);
        assert_eq!(oid_encode("0.0.8.2250.0.4").unwrap(), vec![0x00, 0x08, 0x91, 0x4a, 0x00, 0x04]);
        assert_eq!(oid_decode(&[0x00, 0x08, 0x91, 0x4a, 0x00, 0x04]), "0.0.8.2250.0.4");
    }

    #[test]
    fn aliases_and_addresses() {
        let s = schema();
        // dialledDigits: 13 permitted characters → 4 bits each, as their index; h323-ID: 16 bits each.
        let digits = json!({ "dialledDigits": "1234#" });
        let b = s.encode("H323-MESSAGES.AliasAddress", &digits).unwrap();
        // choice bit 0 + index 0 (1 bit) + length 5-1 in 7 bits, aligned, then 5 × 4 bits (# = index 0, '1' = 4).
        assert_eq!(b, vec![0x02, 0x00, 0x45, 0x67, 0x00]);
        assert_eq!(s.decode("H323-MESSAGES.AliasAddress", &b).unwrap(), digits);
        for v in [json!({ "h323-ID": "Room 4 — 회의실" }), json!({ "url-ID": "h323:room@example.org" }), json!({ "transportID": { "ipAddress": { "ip": "c0a80105", "port": 1720 } } })] {
            let b = s.encode("H323-MESSAGES.AliasAddress", &v).unwrap();
            assert_eq!(s.decode("H323-MESSAGES.AliasAddress", &b).unwrap(), v);
        }
        let t = json!({ "ipAddress": { "ip": "7f000001", "port": 1720 } });
        assert_eq!(s.encode("H323-MESSAGES.TransportAddress", &t).unwrap(), vec![0x00, 0x7f, 0x00, 0x00, 0x01, 0x06, 0xb8]);
        assert!(s.encode("H323-MESSAGES.TransportAddress", &json!({ "ipAddress": { "ip": "7f00" , "port": 1 } })).is_err(), "four octets");
        assert!(s.decode("H323-MESSAGES.H323_UserInformation", &[0xff, 0xff]).is_err());
    }
}
