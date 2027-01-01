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
    /// The version to write whatever the document was: print files name an older one.
    pub exact: Option<(u8, u8)>,
    /// The file identifier to write (the first `/ID` string); a digest of the document when `None`.
    pub file_id: Option<Vec<u8>>,
    /// What the last edit has to say (taken out by `pdf.edit` and put into its reply).
    pub notes: Vec<serde_json::Value>,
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

    /// Object numbers reachable from the catalog and the info dictionary.
    pub fn live(&self) -> BTreeSet<u32> {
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
        live
    }

    /// A stable file identifier: a digest of the catalog, the info dictionary and the object count.
    pub fn doc_id(&self) -> Vec<u8> {
        if let Some(id) = &self.file_id {
            return id.clone();
        }
        let live = self.live();
        let mut probe = Vec::new();
        for id in [Some(self.root), self.info].into_iter().flatten() {
            if let Some(o) = self.objs.get(&id) {
                write_obj(&mut probe, o, &live, false);
            }
        }
        let _ = write!(probe, "{}", live.len());
        crate::crypto::sha256(&probe)[..16].to_vec()
    }

    /// Serialize the document (only objects reachable from the catalog and info dictionary).
    pub fn write(&self) -> Vec<u8> {
        self.write_with(None, false)
    }

    /// Serialize the document, encrypted when `enc` is given; `compact` packs the objects into
    /// compressed object streams with a cross-reference stream.
    pub fn write_with(&self, enc: Option<&crate::encrypt::Encryptor>, compact: bool) -> Vec<u8> {
        let mut live = self.live();
        let id = enc.map(|e| e.id.clone()).unwrap_or_else(|| self.doc_id());
        // The encryption dictionary is written as one more object, never encrypted itself.
        let enc_obj = enc.map(|e| {
            let n = live.iter().next_back().copied().unwrap_or(0).max(self.next) + 1;
            live.insert(n);
            (n, Obj::Dict(e.dict.clone()))
        });
        let get = |n: u32| -> Obj {
            if let Some((en, d)) = &enc_obj {
                if *en == n {
                    return d.clone();
                }
            }
            let o = self.objs.get(&n).cloned().unwrap_or(Obj::Null);
            match enc {
                Some(e) => e.encrypt_obj(n, &o),
                None => o,
            }
        };
        // Object numbers are kept so ids (annotations, pages) stay stable across save and reopen.
        let max = live.iter().next_back().copied().unwrap_or(0);
        let mut out = Vec::with_capacity(4096);
        let (maj, min) = self.exact.unwrap_or(self.version.max((1, 7)));
        let _ = write!(out, "%PDF-{maj}.{min}\n%");
        out.extend_from_slice(&[0xe2, 0xe3, 0xcf, 0xd3, b'\n']);
        let mut trailer = format!("/Root {} 0 R", self.root);
        if let Some(i) = self.info.filter(|i| live.contains(i)) {
            trailer += &format!(" /Info {i} 0 R");
        }
        if let Some((n, _)) = &enc_obj {
            trailer += &format!(" /Encrypt {n} 0 R");
        }
        let hex: String = id.iter().map(|b| format!("{b:02X}")).collect();
        trailer += &format!(" /ID [<{hex}> <{hex}>]");
        if compact && enc.is_none() {
            return self.write_compact(out, &live, max, &trailer);
        }
        let mut offsets = vec![None; max as usize + 1];
        for &n in &live {
            offsets[n as usize] = Some(out.len());
            let _ = writeln!(out, "{n} 0 obj");
            write_obj(&mut out, &get(n), &live, true);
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
        let _ = write!(out, "trailer\n<< /Size {} {trailer} >>\nstartxref\n{xref}\n%%EOF\n", max + 1);
        out
    }

    /// Object streams (up to 100 objects each) and a compressed cross-reference stream.
    fn write_compact(&self, mut out: Vec<u8>, live: &BTreeSet<u32>, max: u32, trailer: &str) -> Vec<u8> {
        // Entry per object: (type, field2, field3).
        let mut entries: Vec<(u8, u64, u64)> = vec![(0, 0, 0); max as usize + 3];
        entries[0] = (0, 0, 65535);
        let mut packed: Vec<u32> = Vec::new();
        for &n in live {
            match self.objs.get(&n) {
                Some(Obj::Stream(_)) => {
                    entries[n as usize] = (1, out.len() as u64, 0);
                    let _ = writeln!(out, "{n} 0 obj");
                    write_obj(&mut out, &self.objs[&n], live, true);
                    out.extend_from_slice(b"\nendobj\n");
                }
                _ => packed.push(n),
            }
        }
        let mut next = max + 1;
        for chunk in packed.chunks(100) {
            let sn = next;
            next += 1;
            let mut head = String::new();
            let mut body = Vec::new();
            for (i, &n) in chunk.iter().enumerate() {
                head += &format!("{n} {} ", body.len());
                write_obj(&mut body, self.objs.get(&n).unwrap_or(&Obj::Null), live, false);
                body.push(b'\n');
                entries[n as usize] = (2, sn as u64, i as u64);
            }
            let mut data = head.into_bytes();
            let first = data.len();
            data.extend_from_slice(&body);
            if entries.len() <= sn as usize {
                entries.resize(sn as usize + 1, (0, 0, 0));
            }
            entries[sn as usize] = (1, out.len() as u64, 0);
            let s = flate_stream(
                Dict::new().with("Type", name("ObjStm")).with("N", chunk.len()).with("First", first),
                &data,
            );
            let _ = writeln!(out, "{sn} 0 obj");
            write_obj(&mut out, &Obj::Stream(s), live, true);
            out.extend_from_slice(b"\nendobj\n");
        }
        let xn = next;
        if entries.len() <= xn as usize {
            entries.resize(xn as usize + 1, (0, 0, 0));
        }
        entries.truncate(xn as usize + 1);
        let xref = out.len();
        entries[xn as usize] = (1, xref as u64, 0);
        let mut data = Vec::new();
        for (t, a, b) in &entries {
            data.push(*t);
            data.extend_from_slice(&(*a as u32).to_be_bytes());
            data.extend_from_slice(&(*b as u16).to_be_bytes());
        }
        let _ = write!(
            out,
            "{xn} 0 obj\n<</Type /XRef /Size {} /W [1 4 2] {trailer} /Filter /FlateDecode /Length {}>>\nstream\n",
            xn + 1,
            deflate(&data).len()
        );
        out.extend_from_slice(&deflate(&data));
        let _ = write!(out, "\nendstream\nendobj\nstartxref\n{xref}\n%%EOF\n");
        out
    }

    /// An incremental update: `prev` (the bytes `prev_model` was read from or written as) followed by the
    /// objects that changed or are new, a cross-reference section and a trailer pointing back.
    pub fn write_update(&self, prev: &[u8], prev_model: &Model) -> Vec<u8> {
        let live = self.live();
        let mut out = prev.to_vec();
        if !out.ends_with(b"\n") {
            out.push(b'\n');
        }
        let mut written: Vec<(u32, usize)> = Vec::new();
        for &n in &live {
            let cur = self.objs.get(&n).unwrap_or(&Obj::Null);
            // The page tree node is the model's own (the file has another one, perhaps nested), so it is
            // written every time, with the catalog that names it.
            if n != self.pages_root && n != self.root && prev_model.objs.get(&n).is_some_and(|p| same(p, cur)) {
                continue;
            }
            written.push((n, out.len()));
            let _ = writeln!(out, "{n} 0 obj");
            write_obj(&mut out, cur, &live, true);
            out.extend_from_slice(b"\nendobj\n");
        }
        let xref = out.len();
        out.extend_from_slice(b"xref\n0 1\n0000000000 65535 f \n");
        let mut i = 0;
        while i < written.len() {
            let mut j = i;
            while j + 1 < written.len() && written[j + 1].0 == written[j].0 + 1 {
                j += 1;
            }
            let _ = writeln!(out, "{} {}", written[i].0, j - i + 1);
            for (_, off) in &written[i..=j] {
                let _ = writeln!(out, "{:010} 00000 n ", off);
            }
            i = j + 1;
        }
        let max = live.iter().next_back().copied().unwrap_or(0).max(prev_model.objs.keys().copied().max().unwrap_or(0));
        let size = (max + 1).max(prev_size(prev));
        let _ = write!(out, "trailer\n<< /Size {size} /Root {} 0 R", self.root);
        if let Some(i) = self.info.filter(|i| live.contains(i)) {
            let _ = write!(out, " /Info {i} 0 R");
        }
        if let Some(p) = last_startxref(prev) {
            let _ = write!(out, " /Prev {p}");
        }
        let hex: String = self.doc_id().iter().map(|b| format!("{b:02X}")).collect();
        let _ = write!(out, " /ID [<{hex}> <{hex}>] >>\nstartxref\n{xref}\n%%EOF\n");
        out
    }
}

/// Equal objects; shared stream data compares by pointer first.
fn same(a: &Obj, b: &Obj) -> bool {
    match (a, b) {
        (Obj::Stream(x), Obj::Stream(y)) => x.dict == y.dict && (Arc::ptr_eq(&x.data, &y.data) || x.data == y.data),
        _ => a == b,
    }
}

/// The offset after the last `startxref` of a file.
pub fn last_startxref(data: &[u8]) -> Option<usize> {
    let pos = data.windows(9).rposition(|w| w == b"startxref")?;
    let rest = &data[pos + 9..data.len().min(pos + 40)];
    let s: String = rest.iter().skip_while(|c| c.is_ascii_whitespace()).take_while(|c| c.is_ascii_digit()).map(|&c| c as char).collect();
    s.parse().ok()
}

/// The largest `/Size` named by a trailer or cross-reference stream of the file.
fn prev_size(data: &[u8]) -> u32 {
    let mut best = 0;
    let mut i = 0;
    while let Some(p) = data[i..].windows(5).position(|w| w == b"/Size") {
        let at = i + p + 5;
        let s: String = data[at..data.len().min(at + 16)]
            .iter()
            .skip_while(|c| c.is_ascii_whitespace())
            .take_while(|c| c.is_ascii_digit())
            .map(|&c| c as char)
            .collect();
        if let Ok(v) = s.parse::<u32>() {
            best = best.max(v);
        }
        i = at;
    }
    best
}

/// Write one object with its references as written (to compare objects).
pub fn write_keyed(out: &mut Vec<u8>, o: &Obj, live: &BTreeSet<u32>) {
    write_obj(out, o, live, true);
}

/// Write one object without references being resolved (content streams, appearance text).
pub fn write_direct(out: &mut Vec<u8>, o: &Obj) {
    write_obj(out, o, &BTreeSet::new(), false);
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
    // Four places suit coordinates; a scale such as 0.119869 keeps eight digits that count, or what it
    // scales would move on the page.
    let places = (7 - v.abs().log10().floor() as i32).clamp(4, 14) as usize;
    let s = format!("{v:.places$}");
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
