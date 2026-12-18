//! A small mutable PDF object model and its serializer.

use std::collections::{BTreeSet, HashMap};
use std::io::Write as _;
use std::sync::Arc;

#[derive(Clone, Debug, PartialEq)]
pub enum Obj {
    Null,
    Bool(bool),
    Int(i64),
    Real(f64),
    Name(Vec<u8>),
    Str(Vec<u8>),
    Array(Vec<Obj>),
    Dict(Dict),
    Stream(Stream),
    Ref(u32),
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Dict(pub Vec<(Vec<u8>, Obj)>);

#[derive(Clone, Debug, PartialEq)]
pub struct Stream {
    pub dict: Dict,
    /// Data as stored, encoded by the dictionary's `/Filter`; shared so model clones stay cheap.
    pub data: Arc<Vec<u8>>,
}

impl Dict {
    pub fn new() -> Self {
        Dict(Vec::new())
    }
    pub fn get(&self, key: &str) -> Option<&Obj> {
        self.0.iter().find(|(k, _)| k == key.as_bytes()).map(|(_, v)| v)
    }
    pub fn get_mut(&mut self, key: &str) -> Option<&mut Obj> {
        self.0.iter_mut().find(|(k, _)| k == key.as_bytes()).map(|(_, v)| v)
    }
    pub fn set(&mut self, key: &str, v: impl Into<Obj>) {
        let v = v.into();
        match self.get_mut(key) {
            Some(slot) => *slot = v,
            None => self.0.push((key.as_bytes().to_vec(), v)),
        }
    }
    pub fn with(mut self, key: &str, v: impl Into<Obj>) -> Self {
        self.set(key, v);
        self
    }
    pub fn remove(&mut self, key: &str) -> Option<Obj> {
        let i = self.0.iter().position(|(k, _)| k == key.as_bytes())?;
        Some(self.0.remove(i).1)
    }
    pub fn contains(&self, key: &str) -> bool {
        self.get(key).is_some()
    }
    pub fn name(&self, key: &str) -> Option<&[u8]> {
        match self.get(key) {
            Some(Obj::Name(n)) => Some(n),
            _ => None,
        }
    }
    pub fn is_type(&self, key: &str, name: &str) -> bool {
        self.name(key) == Some(name.as_bytes())
    }
}

impl From<Dict> for Obj {
    fn from(d: Dict) -> Self {
        Obj::Dict(d)
    }
}
impl From<Stream> for Obj {
    fn from(s: Stream) -> Self {
        Obj::Stream(s)
    }
}
impl From<i64> for Obj {
    fn from(v: i64) -> Self {
        Obj::Int(v)
    }
}
impl From<i32> for Obj {
    fn from(v: i32) -> Self {
        Obj::Int(v as i64)
    }
}
impl From<usize> for Obj {
    fn from(v: usize) -> Self {
        Obj::Int(v as i64)
    }
}
impl From<f64> for Obj {
    fn from(v: f64) -> Self {
        Obj::Real(v)
    }
}
impl From<bool> for Obj {
    fn from(v: bool) -> Self {
        Obj::Bool(v)
    }
}
impl From<Vec<Obj>> for Obj {
    fn from(v: Vec<Obj>) -> Self {
        Obj::Array(v)
    }
}

/// A name object.
pub fn name(s: &str) -> Obj {
    Obj::Name(s.as_bytes().to_vec())
}

/// An array of reals.
pub fn nums(v: &[f64]) -> Obj {
    Obj::Array(v.iter().map(|&x| Obj::Real(x)).collect())
}

/// Encode a text string: PDFDocEncoding-compatible ASCII stays as is, anything else is UTF-16BE.
pub fn text(s: &str) -> Obj {
    if s.bytes().all(|b| (0x20..0x7f).contains(&b) || b == b'\n' || b == b'\r' || b == b'\t') {
        Obj::Str(s.as_bytes().to_vec())
    } else {
        let mut v = vec![0xfe, 0xff];
        for u in s.encode_utf16() {
            v.extend_from_slice(&u.to_be_bytes());
        }
        Obj::Str(v)
    }
}

/// Decode a PDF text string (UTF-16BE/LE with BOM, UTF-8 with BOM, or PDFDocEncoding).
pub fn decode_text(b: &[u8]) -> String {
    if b.len() >= 2 && b[0] == 0xfe && b[1] == 0xff {
        let u: Vec<u16> = b[2..].chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
        String::from_utf16_lossy(&u)
    } else if b.len() >= 2 && b[0] == 0xff && b[1] == 0xfe {
        let u: Vec<u16> = b[2..].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        String::from_utf16_lossy(&u)
    } else if b.len() >= 3 && b[..3] == [0xef, 0xbb, 0xbf] {
        String::from_utf8_lossy(&b[3..]).into_owned()
    } else {
        b.iter().map(|&c| pdfdoc_char(c)).collect()
    }
}

fn pdfdoc_char(c: u8) -> char {
    const HIGH: [u16; 32] = [
        0x2022, 0x2020, 0x2021, 0x2026, 0x2014, 0x2013, 0x0192, 0x2044, 0x2039, 0x203a, 0x2212, 0x2030, 0x201e,
        0x201c, 0x201d, 0x2018, 0x2019, 0x201a, 0x2122, 0xfb01, 0xfb02, 0x0141, 0x0152, 0x0160, 0x0178, 0x017d,
        0x0131, 0x0142, 0x0153, 0x0161, 0x017e, 0xfffd,
    ];
    match c {
        0x80..=0x9f => char::from_u32(HIGH[(c - 0x80) as usize] as u32).unwrap_or('\u{fffd}'),
        _ => c as char,
    }
}

impl Obj {
    pub fn as_dict(&self) -> Option<&Dict> {
        match self {
            Obj::Dict(d) => Some(d),
            Obj::Stream(s) => Some(&s.dict),
            _ => None,
        }
    }
    pub fn as_dict_mut(&mut self) -> Option<&mut Dict> {
        match self {
            Obj::Dict(d) => Some(d),
            Obj::Stream(s) => Some(&mut s.dict),
            _ => None,
        }
    }
    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Obj::Int(i) => Some(*i as f64),
            Obj::Real(r) => Some(*r),
            _ => None,
        }
    }
    pub fn as_array(&self) -> Option<&Vec<Obj>> {
        match self {
            Obj::Array(a) => Some(a),
            _ => None,
        }
    }
    pub fn as_ref_id(&self) -> Option<u32> {
        match self {
            Obj::Ref(r) => Some(*r),
            _ => None,
        }
    }
    pub fn as_str_bytes(&self) -> Option<&[u8]> {
        match self {
            Obj::Str(s) => Some(s),
            _ => None,
        }
    }
}

/// A whole document: objects by number, plus the trailer's catalog and info dictionary.
#[derive(Clone, Debug, Default)]
pub struct Model {
    pub objs: HashMap<u32, Obj>,
    pub next: u32,
    pub root: u32,
    pub info: Option<u32>,
    /// The page tree root (flat: every page is a direct kid).
    pub pages_root: u32,
    /// Page objects in order.
    pub pages: Vec<u32>,
    pub version: (u8, u8),
}

impl Model {
    pub fn add(&mut self, o: impl Into<Obj>) -> u32 {
        let id = self.alloc();
        self.objs.insert(id, o.into());
        id
    }
    pub fn alloc(&mut self) -> u32 {
        self.next = self.next.max(1);
        while self.objs.contains_key(&self.next) {
            self.next += 1;
        }
        let id = self.next;
        self.next += 1;
        self.objs.insert(id, Obj::Null);
        id
    }
    pub fn get(&self, id: u32) -> Option<&Obj> {
        self.objs.get(&id)
    }
    pub fn dict(&self, id: u32) -> Option<&Dict> {
        self.objs.get(&id).and_then(|o| o.as_dict())
    }
    pub fn dict_mut(&mut self, id: u32) -> Option<&mut Dict> {
        self.objs.get_mut(&id).and_then(|o| o.as_dict_mut())
    }
    /// Follow a reference (up to a few levels).
    pub fn resolve<'a>(&'a self, mut o: &'a Obj) -> &'a Obj {
        for _ in 0..8 {
            match o {
                Obj::Ref(id) => match self.objs.get(id) {
                    Some(t) => o = t,
                    None => return &Obj::Null,
                },
                _ => return o,
            }
        }
        o
    }
    pub fn rdict<'a>(&'a self, o: &'a Obj) -> Option<&'a Dict> {
        self.resolve(o).as_dict()
    }
    pub fn rnum(&self, o: Option<&Obj>) -> Option<f64> {
        o.and_then(|o| self.resolve(o).as_f64())
    }
    pub fn rarray<'a>(&'a self, o: Option<&'a Obj>) -> Option<&'a Vec<Obj>> {
        o.and_then(|o| self.resolve(o).as_array())
    }
    pub fn rect(&self, o: Option<&Obj>) -> Option<[f64; 4]> {
        let a = self.rarray(o)?;
        if a.len() < 4 {
            return None;
        }
        let v: Vec<f64> = a.iter().take(4).map(|x| self.resolve(x).as_f64().unwrap_or(0.0)).collect();
        Some([v[0].min(v[2]), v[1].min(v[3]), v[0].max(v[2]), v[1].max(v[3])])
    }
    pub fn catalog(&self) -> Option<&Dict> {
        self.dict(self.root)
    }

    /// Write the page tree's kids and counts from `self.pages`.
    pub fn sync_pages(&mut self) {
        let kids: Vec<Obj> = self.pages.iter().map(|&p| Obj::Ref(p)).collect();
        let n = self.pages.len();
        let root = self.pages_root;
        if let Some(d) = self.dict_mut(root) {
            d.set("Kids", Obj::Array(kids));
            d.set("Count", n);
        }
        for p in self.pages.clone() {
            if let Some(d) = self.dict_mut(p) {
                d.set("Parent", Obj::Ref(root));
            }
        }
    }

    /// Serialize the document (only objects reachable from the catalog and info dictionary).
    pub fn write(&self) -> Vec<u8> {
        let mut live = BTreeSet::new();
        let mut stack = vec![self.root];
        if let Some(i) = self.info {
            stack.push(i);
        }
        while let Some(id) = stack.pop() {
            if !live.insert(id) {
                continue;
            }
            if let Some(o) = self.objs.get(&id) {
                collect_refs(o, &mut stack);
            }
        }
        // Object numbers are kept so ids (annotations, pages) stay stable across save and reopen.
        let max = live.iter().next_back().copied().unwrap_or(0);
        let mut out = Vec::with_capacity(4096);
        let (maj, min) = self.version.max((1, 7));
        let _ = write!(out, "%PDF-{maj}.{min}\n%");
        out.extend_from_slice(&[0xe2, 0xe3, 0xcf, 0xd3, b'\n']);
        let mut offsets = vec![None; max as usize + 1];
        for &id in &live {
            offsets[id as usize] = Some(out.len());
            let _ = writeln!(out, "{id} 0 obj");
            match self.objs.get(&id) {
                Some(o) => write_obj(&mut out, o, &live, true),
                None => out.extend_from_slice(b"null"),
            }
            out.extend_from_slice(b"\nendobj\n");
        }
        let xref = out.len();
        let _ = write!(out, "xref\n0 {}\n0000000000 65535 f \n", max + 1);
        for off in &offsets[1..] {
            match off {
                Some(o) => {
                    let _ = writeln!(out, "{:010} 00000 n ", o);
                }
                None => out.extend_from_slice(b"0000000000 65535 f \n"),
            }
        }
        let _ = write!(out, "trailer\n<< /Size {} /Root {} 0 R", max + 1, self.root);
        if let Some(i) = self.info.filter(|i| live.contains(i)) {
            let _ = write!(out, " /Info {i} 0 R");
        }
        let _ = write!(out, " >>\nstartxref\n{xref}\n%%EOF\n");
        out
    }
}

pub fn collect_refs(o: &Obj, out: &mut Vec<u32>) {
    match o {
        Obj::Ref(r) => out.push(*r),
        Obj::Array(a) => a.iter().for_each(|x| collect_refs(x, out)),
        Obj::Dict(d) => d.0.iter().for_each(|(_, x)| collect_refs(x, out)),
        Obj::Stream(s) => s.dict.0.iter().for_each(|(_, x)| collect_refs(x, out)),
        _ => {}
    }
}

/// Format a number compactly.
pub fn fmt_num(v: f64) -> String {
    if !v.is_finite() {
        return "0".into();
    }
    if v.fract() == 0.0 && v.abs() < 1e15 {
        return format!("{}", v as i64);
    }
    let s = format!("{:.4}", v);
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" { "0".into() } else { s.to_string() }
}

fn write_name(out: &mut Vec<u8>, n: &[u8]) {
    out.push(b'/');
    for &c in n {
        if c <= b' ' || c >= 0x7f || b"()<>[]{}/%#".contains(&c) {
            let _ = write!(out, "#{:02X}", c);
        } else {
            out.push(c);
        }
    }
}

fn write_str(out: &mut Vec<u8>, s: &[u8]) {
    let binary = s.iter().filter(|&&c| !(0x20..0x7f).contains(&c)).count();
    if binary > s.len() / 4 {
        out.push(b'<');
        for c in s {
            let _ = write!(out, "{:02X}", c);
        }
        out.push(b'>');
    } else {
        out.push(b'(');
        for &c in s {
            match c {
                b'(' | b')' | b'\\' => {
                    out.push(b'\\');
                    out.push(c);
                }
                b'\n' => out.extend_from_slice(b"\\n"),
                b'\r' => out.extend_from_slice(b"\\r"),
                0x20..=0x7e => out.push(c),
                _ => {
                    let _ = write!(out, "\\{:03o}", c);
                }
            }
        }
        out.push(b')');
    }
}

fn write_dict(out: &mut Vec<u8>, d: &Dict, live: &BTreeSet<u32>, skip_length: bool) {
    out.extend_from_slice(b"<<");
    for (k, v) in &d.0 {
        if skip_length && k == b"Length" {
            continue;
        }
        write_name(out, k);
        out.push(b' ');
        write_obj(out, v, live, false);
        out.push(b' ');
    }
    out.extend_from_slice(b">>");
}

fn write_obj(out: &mut Vec<u8>, o: &Obj, live: &BTreeSet<u32>, top: bool) {
    match o {
        Obj::Null => out.extend_from_slice(b"null"),
        Obj::Bool(b) => out.extend_from_slice(if *b { b"true" } else { b"false" }),
        Obj::Int(i) => {
            let _ = write!(out, "{i}");
        }
        Obj::Real(r) => out.extend_from_slice(fmt_num(*r).as_bytes()),
        Obj::Name(n) => write_name(out, n),
        Obj::Str(s) => write_str(out, s),
        Obj::Array(a) => {
            out.push(b'[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(b' ');
                }
                write_obj(out, x, live, false);
            }
            out.push(b']');
        }
        Obj::Dict(d) => write_dict(out, d, live, false),
        Obj::Stream(s) => {
            if top {
                let mut d = s.dict.clone();
                d.set("Length", s.data.len());
                write_dict(out, &d, live, false);
                out.extend_from_slice(b"\nstream\n");
                out.extend_from_slice(&s.data);
                out.extend_from_slice(b"\nendstream");
            } else {
                // Streams must be indirect; a direct one cannot be written, so it degrades to its dictionary.
                write_dict(out, &s.dict, live, true);
            }
        }
        Obj::Ref(r) => {
            if live.contains(r) {
                let _ = write!(out, "{r} 0 R");
            } else {
                out.extend_from_slice(b"null");
            }
        }
    }
}

/// Flate-compress data (zlib wrapper, as `/FlateDecode` expects).
pub fn deflate(data: &[u8]) -> Vec<u8> {
    let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    let _ = e.write_all(data);
    e.finish().unwrap_or_default()
}

/// A compressed stream object.
pub fn flate_stream(dict: Dict, data: &[u8]) -> Stream {
    let mut dict = dict;
    dict.set("Filter", name("FlateDecode"));
    Stream { dict, data: Arc::new(deflate(data)) }
}
