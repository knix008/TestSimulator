//! Reading objects straight from bytes, without a cross-reference table: form data files, and files so
//! damaged that the regular reader gives up.

use crate::obj::{name, Dict, Model, Obj, Stream};
use std::collections::HashMap;
use std::sync::Arc;

fn white(b: u8) -> bool {
    matches!(b, 0 | 9 | 10 | 12 | 13 | 32)
}

fn delim(b: u8) -> bool {
    matches!(b, b'(' | b')' | b'<' | b'>' | b'[' | b']' | b'{' | b'}' | b'/' | b'%')
}

struct Reader<'a> {
    d: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    fn skip(&mut self) {
        while let Some(&b) = self.d.get(self.at) {
            if white(b) {
                self.at += 1;
            } else if b == b'%' {
                while self.d.get(self.at).is_some_and(|b| !matches!(b, b'\n' | b'\r')) {
                    self.at += 1;
                }
            } else {
                break;
            }
        }
    }
    fn word(&mut self) -> &'a [u8] {
        let s = self.at;
        while self.d.get(self.at).is_some_and(|&b| !white(b) && !delim(b)) {
            self.at += 1;
        }
        &self.d[s..self.at]
    }
    fn int(&mut self) -> Option<i64> {
        self.skip();
        std::str::from_utf8(self.word()).ok()?.parse().ok()
    }
    /// `n g` followed by `R`: the number of the object referred to.
    fn reference(&mut self) -> Option<u32> {
        let s = self.at;
        let r = (|| {
            let n = u32::try_from(self.int()?).ok()?;
            let g = self.int()?;
            self.skip();
            (self.word() == b"R" && (0..65536).contains(&g)).then_some(n)
        })();
        if r.is_none() {
            self.at = s;
        }
        r
    }
    fn string(&mut self) -> Option<Obj> {
        self.at += 1;
        let (mut open, mut out) = (1, Vec::new());
        while let Some(&c) = self.d.get(self.at) {
            self.at += 1;
            match c {
                b'\\' => {
                    let e = *self.d.get(self.at)?;
                    self.at += 1;
                    match e {
                        b'n' => out.push(b'\n'),
                        b'r' => out.push(b'\r'),
                        b't' => out.push(b'\t'),
                        b'b' => out.push(8),
                        b'f' => out.push(12),
                        b'\r' => {
                            if self.d.get(self.at) == Some(&b'\n') {
                                self.at += 1;
                            }
                        }
                        b'\n' => {}
                        b'0'..=b'7' => {
                            let mut v = u32::from(e - b'0');
                            for _ in 0..2 {
                                match self.d.get(self.at) {
                                    Some(&o @ b'0'..=b'7') => v = v * 8 + u32::from(o - b'0'),
                                    _ => break,
                                }
                                self.at += 1;
                            }
                            out.push(v as u8);
                        }
                        o => out.push(o),
                    }
                }
                b'(' => {
                    open += 1;
                    out.push(c);
                }
                b')' => {
                    open -= 1;
                    if open == 0 {
                        return Some(Obj::Str(out));
                    }
                    out.push(c);
                }
                c => out.push(c),
            }
        }
        None
    }
    fn obj(&mut self, depth: u32) -> Option<Obj> {
        if depth > 80 {
            return None;
        }
        self.skip();
        let b = *self.d.get(self.at)?;
        match b {
            b'/' => {
                self.at += 1;
                let w = self.word();
                let mut out = Vec::with_capacity(w.len());
                let mut i = 0;
                while i < w.len() {
                    let hex = (w[i] == b'#').then(|| w.get(i + 1..i + 3).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok())).flatten();
                    out.push(hex.unwrap_or(w[i]));
                    i += if hex.is_some() { 3 } else { 1 };
                }
                Some(Obj::Name(out))
            }
            b'(' => self.string(),
            b'<' if self.d.get(self.at + 1) == Some(&b'<') => {
                self.at += 2;
                let mut d = Dict::new();
                loop {
                    self.skip();
                    match self.d.get(self.at)? {
                        b'>' => {
                            self.at += 2;
                            break;
                        }
                        b'/' => {
                            let Some(Obj::Name(k)) = self.obj(depth + 1) else { return None };
                            let v = self.obj(depth + 1)?;
                            d.0.push((k, v));
                        }
                        _ => return None,
                    }
                }
                Some(Obj::Dict(d))
            }
            b'<' => {
                self.at += 1;
                let mut h = Vec::new();
                loop {
                    let c = *self.d.get(self.at)?;
                    self.at += 1;
                    if c == b'>' {
                        break;
                    }
                    if let Some(v) = (c as char).to_digit(16) {
                        h.push(v as u8);
                    }
                }
                if h.len() % 2 == 1 {
                    h.push(0);
                }
                Some(Obj::Str(h.chunks(2).map(|p| p[0] << 4 | p[1]).collect()))
            }
            b'[' => {
                self.at += 1;
                let mut a = Vec::new();
                loop {
                    self.skip();
                    if *self.d.get(self.at)? == b']' {
                        self.at += 1;
                        return Some(Obj::Array(a));
                    }
                    a.push(self.obj(depth + 1)?);
                }
            }
            b'0'..=b'9' => {
                if let Some(r) = self.reference() {
                    return Some(Obj::Ref(r));
                }
                self.number()
            }
            b'+' | b'-' | b'.' => self.number(),
            _ => match self.word() {
                b"true" => Some(Obj::Bool(true)),
                b"false" => Some(Obj::Bool(false)),
                b"null" => Some(Obj::Null),
                _ => None,
            },
        }
    }
    fn number(&mut self) -> Option<Obj> {
        let s = std::str::from_utf8(self.word()).ok()?;
        match s.parse::<i64>() {
            Ok(i) => Some(Obj::Int(i)),
            Err(_) => s.parse::<f64>().ok().filter(|f| f.is_finite()).map(Obj::Real),
        }
    }
}

fn find(d: &[u8], from: usize, what: &[u8]) -> Option<usize> {
    d.get(from..)?.windows(what.len()).position(|w| w == what).map(|p| p + from)
}

/// Every object written out in `data` (the last of a number wins), and the trailer's entries.
pub fn scan(data: &[u8]) -> (HashMap<u32, Obj>, Dict) {
    let mut objs = HashMap::new();
    let mut trailer = Dict::new();
    let mut r = Reader { d: data, at: 0 };
    while r.at < data.len() {
        let start = r.at;
        if data[start..].starts_with(b"trailer") {
            r.at += 7;
            if let Some(Obj::Dict(d)) = r.obj(0) {
                for (k, v) in d.0 {
                    trailer.0.retain(|x| x.0 != k);
                    trailer.0.push((k, v));
                }
            }
            r.at = r.at.max(start + 7);
            continue;
        }
        let digit = |i: usize| data.get(i).is_some_and(|b| b.is_ascii_digit());
        let head = if digit(start) && (start == 0 || !digit(start - 1)) {
            let n = r.int().and_then(|n| u32::try_from(n).ok());
            let g = r.int();
            r.skip();
            n.filter(|_| g.is_some() && data[r.at.min(data.len())..].starts_with(b"obj"))
        } else {
            None
        };
        let Some(n) = head else {
            r.at = start + 1;
            continue;
        };
        r.at += 3;
        let after = r.at;
        let Some(o) = r.obj(0) else {
            r.at = after;
            continue;
        };
        r.skip();
        let o = match o {
            Obj::Dict(mut dict) if data[r.at.min(data.len())..].starts_with(b"stream") => {
                let mut s = r.at + 6;
                if data.get(s) == Some(&b'\r') {
                    s += 1;
                }
                if data.get(s) == Some(&b'\n') {
                    s += 1;
                }
                let told = dict
                    .get("Length")
                    .and_then(|l| l.as_f64())
                    .map(|l| s.saturating_add(l.max(0.0) as usize))
                    .filter(|&e| e < data.len() && data[e..(e + 12).min(data.len())].windows(9).any(|w| w == b"endstream"));
                let end = told.or_else(|| find(data, s, b"endstream")).unwrap_or(data.len());
                let mut cut = end;
                if told.is_none() && cut > s && data[cut - 1] == b'\n' {
                    cut -= 1;
                    if cut > s && data[cut - 1] == b'\r' {
                        cut -= 1;
                    }
                }
                dict.remove("Length");
                r.at = end;
                Obj::Stream(Stream { dict, data: Arc::new(data.get(s..cut).unwrap_or_default().to_vec()) })
            }
            o => o,
        };
        objs.insert(n, o);
    }
    (objs, trailer)
}

/// The objects of such a file as a model, and the trailer.
pub fn model(data: &[u8]) -> (Model, Dict) {
    model_with(data, &|_, o| o)
}

/// As [`model`], every object changed by `f` first (unlocked).
pub fn model_with(data: &[u8], f: &dyn Fn(u32, Obj) -> Obj) -> (Model, Dict) {
    let (objs, mut trailer) = scan(data);
    let mut objs: HashMap<u32, Obj> = objs.into_iter().map(|(n, o)| (n, f(n, o))).collect();
    // Objects packed in streams.
    let mut packed: Vec<(u32, Obj)> = Vec::new();
    for o in objs.values() {
        let Obj::Stream(s) = o else { continue };
        if s.dict.is_type("Type", "XRef") {
            for k in ["Root", "Info", "Encrypt"] {
                if let (Some(v), false) = (s.dict.get(k), trailer.contains(k)) {
                    trailer.set(k, v.clone());
                }
            }
        }
        if !s.dict.is_type("Type", "ObjStm") {
            continue;
        }
        let Some(d) = crate::cstream::decoded(o) else { continue };
        let first = s.dict.get("First").and_then(|f| f.as_f64()).unwrap_or(0.0) as usize;
        let count = s.dict.get("N").and_then(|f| f.as_f64()).unwrap_or(0.0) as usize;
        let mut head = Reader { d: &d, at: 0 };
        for _ in 0..count.min(100_000) {
            let (Some(n), Some(off)) = (head.int(), head.int()) else { break };
            let mut r = Reader { d: &d, at: first.saturating_add(off.max(0) as usize).min(d.len()) };
            if let (Ok(n), Some(o)) = (u32::try_from(n), r.obj(0)) {
                packed.push((n, o));
            }
        }
    }
    for (n, o) in packed {
        objs.entry(n).or_insert(o);
    }
    let next = objs.keys().max().copied().unwrap_or(0).min(u32::MAX - 1_000_000) + 1;
    (Model { objs, next, version: (1, 7), ..Model::default() }, trailer)
}

/// A file whose structure cannot be read, put together again from the objects found in it.
pub fn recover(data: &[u8]) -> Option<Vec<u8>> {
    let (mut m, trailer) = model(data);
    if trailer.contains("Encrypt") {
        return None;
    }
    let named = trailer.get("Root").and_then(|r| r.as_ref_id()).filter(|&r| m.dict(r).is_some_and(|d| d.contains("Pages")));
    let root = named.or_else(|| m.objs.iter().filter(|(_, o)| o.as_dict().is_some_and(|d| d.is_type("Type", "Catalog"))).map(|(n, _)| *n).max());
    let tree_ok = root.and_then(|r| m.dict(r)).and_then(|d| d.get("Pages")).and_then(|p| m.rdict(p)).is_some_and(|p| p.contains("Kids"));
    let mut pages: Vec<u32> = m.objs.iter().filter(|(_, o)| o.as_dict().is_some_and(|d| d.is_type("Type", "Page"))).map(|(n, _)| *n).collect();
    if pages.is_empty() && !tree_ok {
        return None;
    }
    m.root = match root {
        Some(r) => r,
        None => m.add(Dict::new().with("Type", name("Catalog"))),
    };
    if !tree_ok {
        pages.sort_unstable();
        m.pages = pages;
        m.pages_root = m.add(Dict::new().with("Type", name("Pages")));
        let (root, tree) = (m.root, m.pages_root);
        m.dict_mut(root)?.set("Pages", Obj::Ref(tree));
        m.sync_pages();
    }
    m.info = trailer.get("Info").and_then(|r| r.as_ref_id()).filter(|&i| m.dict(i).is_some());
    Some(m.write())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn objects_from_bytes() {
        let d = b"%FDF-1.2\n1 0 obj <</A (x\\(1 0 obj\\)\\101) /B [1 -2.5 3 0 R /N#20a true] /C <41 4>>>\nendobj\n2 0 obj<</Length 3>>stream\nabc\nendstream endobj trailer<</Root 1 0 R>>";
        let (o, t) = scan(d);
        assert_eq!(t.get("Root"), Some(&Obj::Ref(1)));
        let a = o[&1].as_dict().unwrap();
        assert_eq!(a.get("A"), Some(&Obj::Str(b"x(1 0 obj)A".to_vec())));
        assert_eq!(a.get("B").unwrap().as_array().unwrap().len(), 5);
        assert_eq!(a.get("C"), Some(&Obj::Str(vec![0x41, 0x40])));
        assert!(matches!(&o[&2], Obj::Stream(s) if s.data.as_slice() == b"abc"));
    }
}
