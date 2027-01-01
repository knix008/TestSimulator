//! Content streams as instructions: parse a page's drawing, follow its text and pictures, change them
//! and write the stream back. Used to edit existing text and to list, replace and remove pictures.

use crate::content::{font_dict, n, rgb_op};
use crate::edit::{add_resource, overlay};
use crate::geom::View;
use crate::obj::{flate_stream, write_direct, Dict, Model, Obj};
use hayro::hayro_interpret::hayro_cmap::{load_embedded, BfString, CMap, CMapName, CidFamily, CodespaceRange, WritingMode};
use std::collections::HashMap;
use std::io::Read as _;

#[derive(Clone, Debug)]
pub struct Inst {
    pub args: Vec<Obj>,
    pub op: String,
    /// The raw bytes of an inline image (`BI … ID … EI`), written back unchanged.
    pub raw: Option<Vec<u8>>,
}

struct Lexer<'a> {
    d: &'a [u8],
    i: usize,
}

fn is_ws(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\n' | b'\r' | b'\x0c' | 0)
}

fn is_delim(c: u8) -> bool {
    matches!(c, b'(' | b')' | b'<' | b'>' | b'[' | b']' | b'{' | b'}' | b'/' | b'%')
}

enum Tok {
    Obj(Obj),
    Op(String),
    ArrOpen,
    ArrClose,
    DictOpen,
    DictClose,
}

impl Lexer<'_> {
    fn skip(&mut self) {
        while self.i < self.d.len() {
            let c = self.d[self.i];
            if is_ws(c) {
                self.i += 1;
            } else if c == b'%' {
                while self.i < self.d.len() && self.d[self.i] != b'\n' && self.d[self.i] != b'\r' {
                    self.i += 1;
                }
            } else {
                break;
            }
        }
    }

    fn next(&mut self) -> Option<Tok> {
        self.skip();
        let d = self.d;
        let c = *d.get(self.i)?;
        match c {
            b'[' => {
                self.i += 1;
                Some(Tok::ArrOpen)
            }
            b']' => {
                self.i += 1;
                Some(Tok::ArrClose)
            }
            b'<' if d.get(self.i + 1) == Some(&b'<') => {
                self.i += 2;
                Some(Tok::DictOpen)
            }
            b'>' if d.get(self.i + 1) == Some(&b'>') => {
                self.i += 2;
                Some(Tok::DictClose)
            }
            b'<' => {
                self.i += 1;
                let mut hex = Vec::new();
                while self.i < d.len() && d[self.i] != b'>' {
                    if d[self.i].is_ascii_hexdigit() {
                        hex.push(d[self.i]);
                    }
                    self.i += 1;
                }
                self.i += 1;
                if hex.len() % 2 == 1 {
                    hex.push(b'0');
                }
                let v = hex.chunks(2).map(|p| u8::from_str_radix(std::str::from_utf8(p).unwrap_or("00"), 16).unwrap_or(0)).collect();
                Some(Tok::Obj(Obj::Str(v)))
            }
            b'(' => {
                self.i += 1;
                let mut out = Vec::new();
                let mut depth = 1;
                while self.i < d.len() {
                    let c = d[self.i];
                    self.i += 1;
                    match c {
                        b'\\' => {
                            let Some(&e) = d.get(self.i) else { break };
                            self.i += 1;
                            match e {
                                b'n' => out.push(b'\n'),
                                b'r' => out.push(b'\r'),
                                b't' => out.push(b'\t'),
                                b'b' => out.push(8),
                                b'f' => out.push(12),
                                b'\r' => {
                                    if d.get(self.i) == Some(&b'\n') {
                                        self.i += 1;
                                    }
                                }
                                b'\n' => {}
                                b'0'..=b'7' => {
                                    let mut v = (e - b'0') as u32;
                                    for _ in 0..2 {
                                        match d.get(self.i) {
                                            Some(&o @ b'0'..=b'7') => {
                                                v = v * 8 + (o - b'0') as u32;
                                                self.i += 1;
                                            }
                                            _ => break,
                                        }
                                    }
                                    out.push(v as u8);
                                }
                                other => out.push(other),
                            }
                        }
                        b'(' => {
                            depth += 1;
                            out.push(c);
                        }
                        b')' => {
                            depth -= 1;
                            if depth == 0 {
                                break;
                            }
                            out.push(c);
                        }
                        _ => out.push(c),
                    }
                }
                Some(Tok::Obj(Obj::Str(out)))
            }
            b'/' => {
                self.i += 1;
                let s = self.i;
                while self.i < d.len() && !is_ws(d[self.i]) && !is_delim(d[self.i]) {
                    self.i += 1;
                }
                let raw = &d[s..self.i];
                let mut nm = Vec::new();
                let mut k = 0;
                while k < raw.len() {
                    if raw[k] == b'#' && k + 2 < raw.len() {
                        if let Ok(v) = u8::from_str_radix(std::str::from_utf8(&raw[k + 1..k + 3]).unwrap_or("x"), 16) {
                            nm.push(v);
                            k += 3;
                            continue;
                        }
                    }
                    nm.push(raw[k]);
                    k += 1;
                }
                Some(Tok::Obj(Obj::Name(nm)))
            }
            _ => {
                let s = self.i;
                while self.i < d.len() && !is_ws(d[self.i]) && !is_delim(d[self.i]) {
                    self.i += 1;
                }
                if self.i == s {
                    // A stray delimiter: skip it.
                    self.i += 1;
                    return self.next();
                }
                let w = std::str::from_utf8(&d[s..self.i]).unwrap_or("");
                if let Ok(i) = w.parse::<i64>() {
                    return Some(Tok::Obj(Obj::Int(i)));
                }
                if w.starts_with(|c: char| c.is_ascii_digit() || c == '-' || c == '+' || c == '.') {
                    if let Ok(f) = w.parse::<f64>() {
                        return Some(Tok::Obj(Obj::Real(f)));
                    }
                }
                match w {
                    "true" => Some(Tok::Obj(Obj::Bool(true))),
                    "false" => Some(Tok::Obj(Obj::Bool(false))),
                    "null" => Some(Tok::Obj(Obj::Null)),
                    _ => Some(Tok::Op(w.to_string())),
                }
            }
        }
    }

    /// An object that starts with `first` (arrays and dictionaries are read to their end).
    fn object(&mut self, first: Tok, depth: u32) -> Option<Obj> {
        match first {
            Tok::Obj(o) => Some(o),
            Tok::ArrOpen if depth < 32 => {
                let mut a = Vec::new();
                loop {
                    match self.next()? {
                        Tok::ArrClose => return Some(Obj::Array(a)),
                        t => a.push(self.object(t, depth + 1)?),
                    }
                }
            }
            Tok::DictOpen if depth < 32 => {
                let mut dct = Dict::new();
                loop {
                    match self.next()? {
                        Tok::DictClose => return Some(Obj::Dict(dct)),
                        Tok::Obj(Obj::Name(k)) => {
                            let t = self.next()?;
                            let v = self.object(t, depth + 1)?;
                            dct.0.push((k, v));
                        }
                        _ => {}
                    }
                }
            }
            Tok::Op(_) | Tok::ArrClose | Tok::DictClose | Tok::ArrOpen | Tok::DictOpen => None,
        }
    }
}

/// Parse a content stream into instructions.
pub fn parse(data: &[u8]) -> Vec<Inst> {
    let mut lx = Lexer { d: data, i: 0 };
    let mut out = Vec::new();
    let mut args = Vec::new();
    while let Some(t) = lx.next() {
        match t {
            Tok::Op(op) if op == "BI" => {
                // Inline image: keep everything up to and including EI as raw bytes.
                let start = lx.i;
                let mut j = start;
                let mut end = data.len();
                while j + 2 < data.len() {
                    if data[j..j + 2] == *b"EI" && is_ws(data[j - 1]) && (j + 2 == data.len() || is_ws(data[j + 2])) {
                        end = j + 2;
                        break;
                    }
                    j += 1;
                }
                let mut raw = b"BI".to_vec();
                raw.extend_from_slice(&data[start..end.min(data.len())]);
                lx.i = end;
                out.push(Inst { args: std::mem::take(&mut args), op: "BI".into(), raw: Some(raw) });
            }
            Tok::Op(op) => out.push(Inst { args: std::mem::take(&mut args), op, raw: None }),
            t => {
                if let Some(o) = lx.object(t, 0) {
                    args.push(o);
                }
            }
        }
    }
    out
}

/// Write instructions back as a content stream.
pub fn serialize(insts: &[Inst]) -> Vec<u8> {
    let mut out = Vec::new();
    for i in insts {
        if let Some(raw) = &i.raw {
            out.extend_from_slice(raw);
            out.push(b'\n');
            continue;
        }
        for a in &i.args {
            write_direct(&mut out, a);
            out.push(b' ');
        }
        out.extend_from_slice(i.op.as_bytes());
        out.push(b'\n');
    }
    out
}

/// A stream's decoded data (see [`crate::filters`]); `None` for picture formats.
pub fn decoded(o: &Obj) -> Option<Vec<u8>> {
    let Obj::Stream(s) = o else { return None };
    crate::filters::decode(&Model::default(), s)
}

pub fn inflate(d: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    match flate2::read::ZlibDecoder::new(d).read_to_end(&mut out) {
        Ok(_) => Some(out),
        Err(_) if !out.is_empty() => Some(out),
        Err(_) => None,
    }
}

/// The page's whole drawing, decoded and joined.
pub fn page_content(m: &Model, page: u32) -> Result<Vec<u8>, String> {
    let c = m.dict(page).and_then(|d| d.get("Contents")).cloned();
    let refs: Vec<Obj> = match c.as_ref().map(|o| m.resolve(o)) {
        Some(Obj::Array(a)) => a.clone(),
        Some(_) => vec![c.clone().unwrap_or(Obj::Null)],
        None => vec![],
    };
    let mut out = Vec::new();
    for r in refs {
        // A part that is missing or cannot be read draws nothing.
        let Obj::Stream(s) = m.resolve(&r) else { continue };
        let d = crate::filters::decode(m, s).ok_or("the page's drawing uses an encoding that cannot be edited")?;
        out.extend_from_slice(&d);
        out.push(b'\n');
    }
    Ok(out)
}

/// Replace the page's drawing with one compressed stream.
pub fn set_page_content(m: &mut Model, page: u32, data: &[u8]) {
    let id = m.add(flate_stream(Dict::new(), data));
    if let Some(d) = m.dict_mut(page) {
        d.set("Contents", Obj::Ref(id));
    }
}

pub type Mat = [f64; 6];

pub fn mul(a: Mat, b: Mat) -> Mat {
    [
        a[0] * b[0] + a[1] * b[2],
        a[0] * b[1] + a[1] * b[3],
        a[2] * b[0] + a[3] * b[2],
        a[2] * b[1] + a[3] * b[3],
        a[4] * b[0] + a[5] * b[2] + b[4],
        a[4] * b[1] + a[5] * b[3] + b[5],
    ]
}

const ID: Mat = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

fn num(o: &Obj) -> f64 {
    o.as_f64().unwrap_or(0.0)
}

fn mat_of(args: &[Obj]) -> Option<Mat> {
    (args.len() >= 6).then(|| [num(&args[0]), num(&args[1]), num(&args[2]), num(&args[3]), num(&args[4]), num(&args[5])])
}

// ───────────────────────── fonts: bytes ↔ text

/// How one font turns codes into text and back.
pub struct FontCodec {
    two_byte: bool,
    /// Codes of other lengths and the numbers of their glyphs (composite fonts with a character map of their own).
    cmap: Option<CMap>,
    /// Glyph numbers → text, for fonts in the standard East Asian collections without a map to Unicode.
    /// Read when a code is asked for that the font's own map does not have.
    cid_uni: std::sync::OnceLock<Option<CMap>>,
    family: Option<CidFamily>,
    pub vertical: bool,
    to_uni: HashMap<u32, String>,
    from_uni: HashMap<char, u32>,
    widths: HashMap<u32, f64>,
    default_w: f64,
}

/// One character code: its value, its length in bytes and the glyph number widths go by.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Code {
    pub code: u32,
    pub len: usize,
    pub cid: u32,
}

pub(crate) fn glyph_char(nm: &str) -> Option<char> {
    const NAMES: &[(&str, char)] = &[
        ("space", ' '), ("exclam", '!'), ("quotedbl", '"'), ("numbersign", '#'), ("dollar", '$'), ("percent", '%'),
        ("ampersand", '&'), ("quotesingle", '\''), ("quoteright", '\u{2019}'), ("quoteleft", '\u{2018}'), ("parenleft", '('),
        ("parenright", ')'), ("asterisk", '*'), ("plus", '+'), ("comma", ','), ("hyphen", '-'), ("minus", '\u{2212}'),
        ("period", '.'), ("slash", '/'), ("zero", '0'), ("one", '1'), ("two", '2'), ("three", '3'), ("four", '4'),
        ("five", '5'), ("six", '6'), ("seven", '7'), ("eight", '8'), ("nine", '9'), ("colon", ':'), ("semicolon", ';'),
        ("less", '<'), ("equal", '='), ("greater", '>'), ("question", '?'), ("at", '@'), ("bracketleft", '['),
        ("backslash", '\\'), ("bracketright", ']'), ("asciicircum", '^'), ("underscore", '_'), ("grave", '`'),
        ("braceleft", '{'), ("bar", '|'), ("braceright", '}'), ("asciitilde", '~'), ("bullet", '\u{2022}'),
        ("endash", '\u{2013}'), ("emdash", '\u{2014}'), ("quotedblleft", '\u{201c}'), ("quotedblright", '\u{201d}'),
        ("fi", '\u{fb01}'), ("fl", '\u{fb02}'), ("ellipsis", '\u{2026}'), ("Euro", '€'), ("copyright", '©'),
        ("registered", '®'), ("degree", '°'), ("nbspace", '\u{a0}'),
        ("Agrave", 'À'), ("Aacute", 'Á'), ("Acircumflex", 'Â'), ("Atilde", 'Ã'), ("Adieresis", 'Ä'), ("Aring", 'Å'), ("AE", 'Æ'), ("Ccedilla", 'Ç'),
        ("Egrave", 'È'), ("Eacute", 'É'), ("Ecircumflex", 'Ê'), ("Edieresis", 'Ë'), ("Igrave", 'Ì'), ("Iacute", 'Í'), ("Icircumflex", 'Î'),
        ("Idieresis", 'Ï'), ("Eth", 'Ð'), ("Ntilde", 'Ñ'), ("Ograve", 'Ò'), ("Oacute", 'Ó'), ("Ocircumflex", 'Ô'), ("Otilde", 'Õ'),
        ("Odieresis", 'Ö'), ("multiply", '×'), ("Oslash", 'Ø'), ("Ugrave", 'Ù'), ("Uacute", 'Ú'), ("Ucircumflex", 'Û'), ("Udieresis", 'Ü'),
        ("Yacute", 'Ý'), ("Thorn", 'Þ'), ("germandbls", 'ß'), ("agrave", 'à'), ("aacute", 'á'), ("acircumflex", 'â'), ("atilde", 'ã'),
        ("adieresis", 'ä'), ("aring", 'å'), ("ae", 'æ'), ("ccedilla", 'ç'), ("egrave", 'è'), ("eacute", 'é'), ("ecircumflex", 'ê'),
        ("edieresis", 'ë'), ("igrave", 'ì'), ("iacute", 'í'), ("icircumflex", 'î'), ("idieresis", 'ï'), ("eth", 'ð'), ("ntilde", 'ñ'),
        ("ograve", 'ò'), ("oacute", 'ó'), ("ocircumflex", 'ô'), ("otilde", 'õ'), ("odieresis", 'ö'), ("divide", '÷'), ("oslash", 'ø'),
        ("ugrave", 'ù'), ("uacute", 'ú'), ("ucircumflex", 'û'), ("udieresis", 'ü'), ("yacute", 'ý'), ("thorn", 'þ'), ("ydieresis", 'ÿ'),
        ("exclamdown", '¡'), ("cent", '¢'), ("sterling", '£'), ("currency", '¤'), ("yen", '¥'), ("brokenbar", '¦'), ("section", '§'),
        ("dieresis", '¨'), ("ordfeminine", 'ª'), ("guillemotleft", '«'), ("logicalnot", '¬'), ("macron", '¯'), ("plusminus", '±'),
        ("twosuperior", '²'), ("threesuperior", '³'), ("acute", '´'), ("mu", 'µ'), ("paragraph", '¶'), ("periodcentered", '·'), ("cedilla", '¸'),
        ("onesuperior", '¹'), ("ordmasculine", 'º'), ("guillemotright", '»'), ("onequarter", '¼'), ("onehalf", '½'), ("threequarters", '¾'),
        ("questiondown", '¿'), ("quotesinglbase", '‚'), ("florin", 'ƒ'), ("quotedblbase", '„'), ("dagger", '†'), ("daggerdbl", '‡'),
        ("circumflex", 'ˆ'), ("perthousand", '‰'), ("Scaron", 'Š'), ("guilsinglleft", '‹'), ("OE", 'Œ'), ("Zcaron", 'Ž'), ("tilde", '˜'),
        ("trademark", '™'), ("scaron", 'š'), ("guilsinglright", '›'), ("oe", 'œ'), ("zcaron", 'ž'), ("Ydieresis", 'Ÿ'), ("fraction", '⁄'),
        ("Lslash", 'Ł'), ("lslash", 'ł'), ("dotlessi", 'ı'), ("breve", '˘'), ("dotaccent", '˙'), ("ring", '˚'), ("hungarumlaut", '˝'),
        ("ogonek", '˛'), ("caron", 'ˇ'),
    ];
    if nm.len() == 1 {
        return nm.chars().next();
    }
    if let Some(h) = nm.strip_prefix("uni").filter(|h| h.len() == 4) {
        return u32::from_str_radix(h, 16).ok().and_then(char::from_u32);
    }
    NAMES.iter().find(|(k, _)| *k == nm).map(|(_, c)| *c)
}

/// Parse the bfchar / bfrange parts of a ToUnicode map.
pub(crate) fn parse_tounicode(data: &[u8]) -> HashMap<u32, String> {
    let mut map = HashMap::new();
    let insts = parse(data);
    let hexnum = |o: &Obj| o.as_str_bytes().map(|b| b.iter().fold(0u32, |a, &x| (a << 8) | x as u32));
    let utf16 = |b: &[u8]| String::from_utf16_lossy(&b.chunks(2).map(|c| u16::from_be_bytes([c[0], *c.get(1).unwrap_or(&0)])).collect::<Vec<_>>());
    for i in &insts {
        match i.op.as_str() {
            "endbfchar" => {
                for p in i.args.chunks(2) {
                    if let (Some(k), Some(Obj::Str(v))) = (hexnum(&p[0]), p.get(1)) {
                        map.insert(k, utf16(v));
                    }
                }
            }
            "endbfrange" => {
                for p in i.args.chunks(3) {
                    if p.len() < 3 {
                        continue;
                    }
                    let (Some(a), Some(b)) = (hexnum(&p[0]), hexnum(&p[1])) else { continue };
                    if b < a || b - a > 65535 {
                        continue;
                    }
                    match &p[2] {
                        Obj::Str(v) => {
                            let mut u: Vec<u16> = v.chunks(2).map(|c| u16::from_be_bytes([c[0], *c.get(1).unwrap_or(&0)])).collect();
                            for code in a..=b {
                                map.insert(code, String::from_utf16_lossy(&u));
                                if let Some(last) = u.last_mut() {
                                    *last = last.wrapping_add(1);
                                }
                            }
                        }
                        Obj::Array(arr) => {
                            for (k, v) in arr.iter().enumerate() {
                                if let Obj::Str(v) = v {
                                    map.insert(a + k as u32, utf16(v));
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    map
}

fn winansi_char(b: u8) -> char {
    const HIGH: [u16; 32] = [
        0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0, 0,
        0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178,
    ];
    match b {
        0x80..=0x9f => char::from_u32(HIGH[(b - 0x80) as usize] as u32).filter(|&c| c != '\0').unwrap_or('?'),
        _ => b as char,
    }
}

impl FontCodec {
    pub fn of(m: &Model, font: &Dict) -> FontCodec {
        let two_byte = font.is_type("Subtype", "Type0");
        let (mut cmap, mut collection, mut vertical) = (None, None, false);
        if two_byte {
            let load = |n: CMapName<'_>| load_embedded(n);
            match font.get("Encoding").map(|o| m.resolve(o)) {
                Some(Obj::Name(n)) if n == b"Identity-H" => {}
                Some(Obj::Name(n)) if n == b"Identity-V" => vertical = true,
                Some(Obj::Name(n)) => cmap = load(CMapName::from_bytes(n)).and_then(|d| CMap::parse(d, load)),
                Some(o @ Obj::Stream(_)) => cmap = decoded(o).and_then(|d| CMap::parse(&d, load)),
                _ => {}
            }
            vertical |= cmap.as_ref().is_some_and(|c| c.metadata().writing_mode == Some(WritingMode::Vertical));
            let info = m.rarray(font.get("DescendantFonts")).and_then(|a| a.first()).and_then(|o| m.rdict(o)).and_then(|d| m.rdict(d.get("CIDSystemInfo")?));
            let part = |k: &str| info.and_then(|i| m.resolve(i.get(k)?).as_str_bytes()).unwrap_or_default();
            collection = Some(CidFamily::from_registry_ordering(part("Registry"), part("Ordering")));
        }
        let mut to_uni = HashMap::new();
        if let Some(tu) = font.get("ToUnicode").map(|o| m.resolve(o)).and_then(decoded) {
            to_uni = parse_tounicode(&tu);
        }
        let mut widths = HashMap::new();
        let mut default_w = if two_byte { 1000.0 } else { 500.0 };
        if two_byte {
            if let Some(desc) = m.rarray(font.get("DescendantFonts")).and_then(|a| a.first()).and_then(|o| m.rdict(o)) {
                default_w = m.rnum(desc.get("DW")).unwrap_or(1000.0);
                if let Some(w) = m.rarray(desc.get("W")) {
                    let mut i = 0;
                    while i + 1 < w.len() {
                        let first = m.resolve(&w[i]).as_f64().unwrap_or(0.0) as u32;
                        match m.resolve(&w[i + 1]) {
                            Obj::Array(list) => {
                                for (k, x) in list.iter().enumerate() {
                                    widths.insert(first + k as u32, m.resolve(x).as_f64().unwrap_or(default_w));
                                }
                                i += 2;
                            }
                            o => {
                                let last = o.as_f64().unwrap_or(0.0) as u32;
                                let wv = w.get(i + 2).map(|x| m.resolve(x).as_f64().unwrap_or(default_w)).unwrap_or(default_w);
                                for c in first..=last.min(first + 65535) {
                                    widths.insert(c, wv);
                                }
                                i += 3;
                            }
                        }
                    }
                }
            }
        } else {
            let first = m.rnum(font.get("FirstChar")).unwrap_or(0.0) as u32;
            if let Some(w) = m.rarray(font.get("Widths")) {
                for (k, x) in w.iter().enumerate() {
                    widths.insert(first + k as u32, m.resolve(x).as_f64().unwrap_or(500.0));
                }
            } else if let Some(b) = font.name("BaseFont") {
                for c in 32u8..127 {
                    if let Some(w) = crate::content::standard_width(b, c) {
                        widths.insert(c as u32, w);
                    }
                }
            }
            if font.is_type("Subtype", "Type3") {
                // Glyphs drawn in a space of their own: widths as if it were the usual thousandth.
                let k = m.rarray(font.get("FontMatrix")).and_then(|a| a.first()).and_then(|o| m.resolve(o).as_f64()).unwrap_or(0.001) * 1000.0;
                widths.values_mut().for_each(|w| *w *= k);
                default_w = 0.0;
            }
            if to_uni.is_empty() {
                // The simple encodings, with a Differences array on top.
                for b in 32u32..=255 {
                    to_uni.insert(b, winansi_char(b as u8).to_string());
                }
                if let Some(enc) = font.get("Encoding").and_then(|o| m.rdict(o)) {
                    if let Some(diffs) = m.rarray(enc.get("Differences")) {
                        let mut code = 0u32;
                        for d in diffs {
                            match m.resolve(d) {
                                Obj::Int(i) => code = *i as u32,
                                Obj::Real(r) => code = *r as u32,
                                Obj::Name(nm) => {
                                    if let Some(c) = glyph_char(&String::from_utf8_lossy(nm)) {
                                        to_uni.insert(code, c.to_string());
                                    }
                                    code += 1;
                                }
                                _ => {}
                            }
                        }
                    }
                }
            }
        }
        let mut from_uni = HashMap::new();
        for (&k, v) in &to_uni {
            let mut cs = v.chars();
            if let (Some(c), None) = (cs.next(), cs.next()) {
                from_uni.entry(c).and_modify(|e: &mut u32| *e = (*e).min(k)).or_insert(k);
            }
        }
        FontCodec { two_byte, cmap, cid_uni: Default::default(), family: collection, vertical, to_uni, from_uni, widths, default_w }
    }

    pub fn codes(&self, b: &[u8]) -> Vec<Code> {
        if !self.two_byte {
            return b.iter().map(|&x| Code { code: x as u32, len: 1, cid: x as u32 }).collect();
        }
        let Some(cm) = &self.cmap else {
            return b.chunks(2).map(|c| { let v = ((c[0] as u32) << 8) | *c.get(1).unwrap_or(&0) as u32; Code { code: v, len: c.len(), cid: v } }).collect();
        };
        let mut out = Vec::new();
        let mut i = 0;
        while i < b.len() {
            let mut found = None;
            let mut v = 0u32;
            for len in 1..=4.min(b.len() - i) {
                v = (v << 8) | b[i + len - 1] as u32;
                let mut chain = Some(cm);
                while let Some(c) = chain {
                    let inside = |r: &CodespaceRange| r.byte_len() as usize == len && (0..len).all(|k| { let at = |x: u32| (x >> (8 * k)) & 255; (at(r.low())..=at(r.high())).contains(&at(v)) });
                    if c.codespace_ranges().iter().any(inside) {
                        found = Some((v, len));
                        break;
                    }
                    chain = c.base();
                }
                if found.is_some() {
                    break;
                }
            }
            let (code, len) = found.unwrap_or((b[i] as u32, 1));
            out.push(Code { code, len, cid: cm.lookup_cid_code(code, len as u8).unwrap_or(0) });
            i += len;
        }
        out
    }

    /// What one code says.
    pub fn code_text(&self, c: &Code) -> String {
        if let Some(s) = self.to_uni.get(&c.code) {
            return s.clone();
        }
        let load = |n: CMapName<'_>| load_embedded(n);
        let all = self.cid_uni.get_or_init(|| self.family.as_ref().and_then(|f| f.ucs2_cmap()).and_then(load).and_then(|d| CMap::parse(d, load)));
        match all.as_ref().and_then(|u| u.lookup_bf_string(c.cid)) {
            Some(BfString::Char(c)) => c.to_string(),
            Some(BfString::String(s)) => s,
            None => "\u{fffd}".into(),
        }
    }

    pub fn code_width(&self, c: &Code) -> f64 {
        self.widths.get(&c.cid).copied().unwrap_or(self.default_w)
    }

    pub fn decode(&self, b: &[u8]) -> String {
        self.codes(b).iter().map(|c| self.code_text(c)).collect()
    }

    /// Bytes for `s` in this font, if every character has a code.
    pub fn encode(&self, s: &str) -> Option<Vec<u8>> {
        if self.cmap.is_some() {
            // Codes of several lengths: only what an embedded font can say is written back.
            return None;
        }
        let mut out = Vec::new();
        for c in s.chars() {
            let code = *self.from_uni.get(&c)?;
            if self.two_byte {
                out.extend_from_slice(&(code as u16).to_be_bytes());
            } else {
                out.push(code as u8);
            }
        }
        Some(out)
    }

    /// Width of the codes in 1/1000 text space units.
    pub fn width(&self, b: &[u8]) -> f64 {
        self.codes(b).iter().map(|c| self.code_width(c)).sum()
    }
}

// ───────────────────────── walking text and pictures

/// One text-showing instruction, with where it starts and what it says.
#[derive(Clone, Debug)]
pub struct Show {
    pub index: usize,
    pub font: Vec<u8>,
    pub size: f64,
    pub text: String,
    /// Text rendering matrix at the start (text matrix × CTM), user space.
    pub matrix: Mat,
    /// What the page's space is at that point.
    pub ctm: Mat,
    pub fill: [f64; 3],
}

/// A picture drawn by name, with the matrix it is drawn with (unit square → user space).
#[derive(Clone, Debug)]
pub struct Pic {
    pub name: Vec<u8>,
    pub matrix: Mat,
}

fn strings_of(i: &Inst) -> Vec<&[u8]> {
    match i.op.as_str() {
        "Tj" | "'" => i.args.last().and_then(|o| o.as_str_bytes()).into_iter().collect(),
        "\"" => i.args.get(2).and_then(|o| o.as_str_bytes()).into_iter().collect(),
        "TJ" => i.args.first().and_then(|o| o.as_array()).map(|a| a.iter().filter_map(|x| x.as_str_bytes()).collect()).unwrap_or_default(),
        _ => vec![],
    }
}

pub fn font_res<'a>(m: &'a Model, page: u32, nm: &[u8]) -> Option<&'a Dict> {
    let res = m.dict(page)?.get("Resources").and_then(|o| m.rdict(o))?;
    let fonts = res.get("Font").and_then(|o| m.rdict(o))?;
    fonts.0.iter().find(|(k, _)| k == nm).and_then(|(_, v)| m.rdict(v))
}

fn xobject_is_image(m: &Model, page: u32, nm: &[u8]) -> bool {
    let res = m.dict(page).and_then(|d| d.get("Resources")).and_then(|o| m.rdict(o));
    let xo = res.and_then(|r| r.get("XObject")).and_then(|o| m.rdict(o));
    xo.and_then(|x| x.0.iter().find(|(k, _)| k == nm)).and_then(|(_, v)| m.rdict(v)).is_some_and(|d| d.is_type("Subtype", "Image"))
}

/// Fonts already read, by object number: many pages draw with the same ones.
#[derive(Default)]
pub struct Codecs(HashMap<u32, std::sync::Arc<FontCodec>>);

impl Codecs {
    /// The font a page calls `nm`.
    fn of_page(&mut self, m: &Model, page: u32, nm: &[u8]) -> std::sync::Arc<FontCodec> {
        let res = m.dict(page).and_then(|d| d.get("Resources")).and_then(|o| m.rdict(o));
        let fonts = res.and_then(|r| r.get("Font")).and_then(|o| m.rdict(o));
        let entry = fonts.and_then(|f| f.0.iter().find(|(k, _)| k == nm)).map(|x| &x.1);
        let make = || std::sync::Arc::new(entry.and_then(|v| m.rdict(v)).map(|f| FontCodec::of(m, f)).unwrap_or_else(|| FontCodec::of(m, &font_dict(false))));
        match entry.and_then(|v| v.as_ref_id()) {
            Some(id) => self.0.entry(id).or_insert_with(make).clone(),
            None => make(),
        }
    }
}

/// Follow the graphics and text state through the instructions.
pub fn walk(m: &Model, page: u32, insts: &[Inst]) -> (Vec<Show>, Vec<Pic>) {
    walk_with(m, page, insts, &mut Codecs::default())
}

/// The same for one of many pages. The fonts of the document must not change in between.
pub fn walk_with(m: &Model, page: u32, insts: &[Inst], known: &mut Codecs) -> (Vec<Show>, Vec<Pic>) {
    let mut shows = Vec::new();
    let mut pics = Vec::new();
    let mut ctm = ID;
    let mut stack: Vec<(Mat, [f64; 3])> = Vec::new();
    let mut fill = [0.0; 3];
    let (mut tm, mut tlm) = (ID, ID);
    let (mut font, mut size, mut leading, mut tc, mut tw, mut th) = (Vec::new(), 12.0, 0.0, 0.0, 0.0, 1.0);
    let mut codecs: HashMap<Vec<u8>, std::sync::Arc<FontCodec>> = HashMap::new();
    for (idx, i) in insts.iter().enumerate() {
        let a = &i.args;
        match i.op.as_str() {
            "q" => stack.push((ctm, fill)),
            "Q" => {
                if let Some((c, f)) = stack.pop() {
                    ctm = c;
                    fill = f;
                }
            }
            "cm" => {
                if let Some(mx) = mat_of(a) {
                    ctm = mul(mx, ctm);
                }
            }
            "rg" if a.len() >= 3 => fill = [num(&a[0]), num(&a[1]), num(&a[2])],
            "g" if !a.is_empty() => fill = [num(&a[0]); 3],
            "k" if a.len() >= 4 => {
                let k = 1.0 - num(&a[3]);
                fill = [(1.0 - num(&a[0])) * k, (1.0 - num(&a[1])) * k, (1.0 - num(&a[2])) * k];
            }
            "BT" => {
                tm = ID;
                tlm = ID;
            }
            "Tf" if a.len() >= 2 => {
                if let Obj::Name(nm) = &a[0] {
                    font = nm.clone();
                }
                size = num(&a[1]);
            }
            "TL" if !a.is_empty() => leading = num(&a[0]),
            "Tc" if !a.is_empty() => tc = num(&a[0]),
            "Tw" if !a.is_empty() => tw = num(&a[0]),
            "Tz" if !a.is_empty() => th = num(&a[0]) / 100.0,
            "Td" | "TD" if a.len() >= 2 => {
                if i.op == "TD" {
                    leading = -num(&a[1]);
                }
                tlm = mul([1.0, 0.0, 0.0, 1.0, num(&a[0]), num(&a[1])], tlm);
                tm = tlm;
            }
            "Tm" => {
                if let Some(mx) = mat_of(a) {
                    tlm = mx;
                    tm = mx;
                }
            }
            "T*" => {
                tlm = mul([1.0, 0.0, 0.0, 1.0, 0.0, -leading], tlm);
                tm = tlm;
            }
            "Tj" | "TJ" | "'" | "\"" => {
                if i.op == "'" || i.op == "\"" {
                    if i.op == "\"" && a.len() >= 3 {
                        tw = num(&a[0]);
                        tc = num(&a[1]);
                    }
                    tlm = mul([1.0, 0.0, 0.0, 1.0, 0.0, -leading], tlm);
                    tm = tlm;
                }
                if !codecs.contains_key(&font) {
                    codecs.insert(font.clone(), known.of_page(m, page, &font));
                }
                let codec = &codecs[&font];
                let mut txt = String::new();
                for s in strings_of(i) {
                    txt += &codec.decode(s);
                }
                shows.push(Show { index: idx, font: font.clone(), size, text: txt, matrix: mul(tm, ctm), ctm, fill });
                // Advance the text matrix by the shown width.
                let mut adv = 0.0;
                let (tz, vert) = if codec.vertical { (1.0, true) } else { (th, false) };
                let elems: Vec<&Obj> = match i.op.as_str() {
                    "TJ" => a.first().and_then(|o| o.as_array()).map(|x| x.iter().collect()).unwrap_or_default(),
                    "\"" => a.get(2).into_iter().collect(),
                    _ => a.last().into_iter().collect(),
                };
                for e in elems {
                    match e {
                        Obj::Str(b) => {
                            let spaces = if codec.two_byte { 0 } else { b.iter().filter(|&&c| c == 32).count() };
                            let n = codec.codes(b).len() as f64;
                            let w = if vert { -1000.0 * n } else { codec.width(b) };
                            adv += (w / 1000.0 * size + tc * n + tw * spaces as f64) * tz;
                        }
                        o => adv -= o.as_f64().unwrap_or(0.0) / 1000.0 * size * tz,
                    }
                }
                tm = mul(if vert { [1.0, 0.0, 0.0, 1.0, 0.0, adv] } else { [1.0, 0.0, 0.0, 1.0, adv, 0.0] }, tm);
            }
            "Do" => {
                if let Some(Obj::Name(nm)) = a.first() {
                    if xobject_is_image(m, page, nm) {
                        pics.push(Pic { name: nm.clone(), matrix: ctm });
                    }
                }
            }
            _ => {}
        }
    }
    (shows, pics)
}

/// Where a matrix puts the unit square, as a view rectangle.
fn unit_rect(view: &View, mx: Mat) -> [f64; 4] {
    let pts = [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0)].map(|(x, y)| view.to_view(mx[0] * x + mx[2] * y + mx[4], mx[1] * x + mx[3] * y + mx[5]));
    let x0 = pts.iter().map(|p| p.0).fold(f64::MAX, f64::min);
    let y0 = pts.iter().map(|p| p.1).fold(f64::MAX, f64::min);
    let x1 = pts.iter().map(|p| p.0).fold(f64::MIN, f64::max);
    let y1 = pts.iter().map(|p| p.1).fold(f64::MIN, f64::max);
    [x0, y0, x1 - x0, y1 - y0]
}

/// `pdf.images { id, page }`: the pictures the page draws.
pub fn images(m: &Model, pi: usize) -> Result<Vec<serde_json::Value>, String> {
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let insts = parse(&page_content(m, page)?);
    let (_, pics) = walk(m, page, &insts);
    let view = View::of(m, page);
    let res = m.dict(page).and_then(|d| d.get("Resources")).and_then(|o| m.rdict(o));
    let xo = res.and_then(|r| r.get("XObject")).and_then(|o| m.rdict(o));
    Ok(pics
        .iter()
        .map(|p| {
            let d = xo.and_then(|x| x.0.iter().find(|(k, _)| *k == p.name)).and_then(|(_, v)| m.rdict(v));
            let r = unit_rect(&view, p.matrix);
            serde_json::json!({
                "name": String::from_utf8_lossy(&p.name),
                "rect": r.map(crate::text::r2),
                "width": d.and_then(|d| m.rnum(d.get("Width"))).unwrap_or(0.0),
                "height": d.and_then(|d| m.rnum(d.get("Height"))).unwrap_or(0.0),
            })
        })
        .collect())
}

/// `replaceImage { page, name, data, kind }`: the page draws another picture in the same place.
pub fn replace_image(m: &mut Model, v: &serde_json::Value) -> Result<(), String> {
    use base64::Engine as _;
    let pi = crate::edit::usize_arg(v, "page")?;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let nm = v.get("name").and_then(|x| x.as_str()).ok_or("replaceImage.name missing")?;
    let data = base64::engine::general_purpose::STANDARD.decode(v.get("data").and_then(|x| x.as_str()).ok_or("replaceImage.data missing")?.trim()).map_err(|e| e.to_string())?;
    let kind = v.get("kind").and_then(|x| x.as_str()).unwrap_or("png");
    let (img, _, _) = crate::images::image_object(m, &data, kind)?;
    let res = m.dict(page).and_then(|d| d.get("Resources")).map(|o| m.resolve(o).clone()).and_then(|o| o.as_dict().cloned()).unwrap_or_default();
    let mut xo = res.get("XObject").map(|o| m.resolve(o).clone()).and_then(|o| o.as_dict().cloned()).unwrap_or_default();
    if xo.get(nm).is_none() {
        return Err(format!("no picture {nm} on the page"));
    }
    xo.set(nm, Obj::Ref(img));
    let mut res = res;
    res.set("XObject", xo);
    if let Some(d) = m.dict_mut(page) {
        d.set("Resources", res);
    }
    Ok(())
}

/// `removeImage { page, name }`: the page no longer draws the picture.
pub fn remove_image(m: &mut Model, v: &serde_json::Value) -> Result<(), String> {
    let pi = crate::edit::usize_arg(v, "page")?;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let nm = v.get("name").and_then(|x| x.as_str()).ok_or("removeImage.name missing")?;
    let mut insts = parse(&page_content(m, page)?);
    let before = insts.len();
    insts.retain(|i| !(i.op == "Do" && matches!(i.args.first(), Some(Obj::Name(x)) if x == nm.as_bytes())));
    if insts.len() == before {
        return Err(format!("no picture {nm} on the page"));
    }
    set_page_content(m, page, &serialize(&insts));
    Ok(())
}

/// What takes the box `r` of the page as it is seen onto the box `to`, then turns it by `angle` degrees
/// (clockwise) about its middle, as a matrix of the page's own space. A side without length is not stretched.
pub fn placing(view: &View, r: [f64; 4], to: [f64; 4], angle: f64) -> Mat {
    let (_, vh) = view.size();
    let up = view.up_matrix();
    let upi = crate::redact::invert(up).unwrap_or(ID);
    let side = |a: f64, b: f64| if a.abs() < 1e-6 || b.abs() < 1e-6 { 1.0 } else { b / a };
    let (sx, sy) = (side(r[2], to[2]), side(r[3], to[3]));
    // In the page as it is seen, y upwards: the old box onto the new one, then the turn.
    let fit = [sx, 0.0, 0.0, sy, to[0] - r[0] * sx, (vh - to[1] - to[3]) - (vh - r[1] - r[3]) * sy];
    let a = -angle.to_radians();
    let (mx, my) = (to[0] + to[2] / 2.0, vh - to[1] - to[3] / 2.0);
    let turn = mul(mul([1.0, 0.0, 0.0, 1.0, -mx, -my], [a.cos(), a.sin(), -a.sin(), a.cos(), 0.0, 0.0]), [1.0, 0.0, 0.0, 1.0, mx, my]);
    mul(mul(upi, mul(fit, turn)), up)
}

/// `moveImage { page, name, rect, from?, angle? }`: the picture is drawn at `rect`, turned by `angle` degrees
/// (clockwise) about its middle. `from` (its rect now) tells apart a picture drawn more than once.
pub fn move_image(m: &mut Model, v: &serde_json::Value) -> Result<(), String> {
    let pi = crate::edit::usize_arg(v, "page")?;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let nm = v.get("name").and_then(|x| x.as_str()).ok_or("moveImage.name missing")?;
    let four = |k: &str| v.get(k).and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).collect::<Vec<f64>>()).filter(|r| r.len() == 4 && r.iter().all(|x| x.is_finite()));
    let to = four("rect").filter(|r| r[2] > 0.0 && r[3] > 0.0).ok_or("moveImage.rect must be [x, y, w, h]")?;
    let mut insts = parse(&page_content(m, page)?);
    let (_, pics) = walk(m, page, &insts);
    let view = View::of(m, page);
    let draws: Vec<usize> = insts.iter().enumerate().filter(|(_, i)| i.op == "Do" && matches!(i.args.first(), Some(Obj::Name(x)) if x == nm.as_bytes())).map(|(k, _)| k).collect();
    let mine: Vec<Mat> = pics.iter().filter(|p| p.name == nm.as_bytes()).map(|p| p.matrix).collect();
    let far = |mx: &Mat| four("from").map_or(0.0, |f| unit_rect(&view, *mx).iter().zip(&f).map(|(a, b)| (a - b).abs()).sum::<f64>());
    let k = (0..mine.len().min(draws.len())).min_by(|&a, &b| far(&mine[a]).total_cmp(&far(&mine[b]))).ok_or_else(|| format!("no picture {nm} on the page"))?;
    let c = mine[k];
    let r = unit_rect(&view, c);
    let Some(ci) = crate::redact::invert(c).filter(|_| r[2] >= 1e-6 && r[3] >= 1e-6) else { return Err("the picture has no size".into()) };
    let d = placing(&view, r, [to[0], to[1], to[2], to[3]], v.get("angle").and_then(|x| x.as_f64()).unwrap_or(0.0));
    let cmx = mul(mul(c, d), ci);
    let at = draws[k];
    let put = parse(format!("q {} /X Do Q\n", crate::edit::cm(cmx)).as_bytes());
    let old = insts[at].clone();
    let new: Vec<Inst> = put.into_iter().map(|i| if i.op == "Do" { old.clone() } else { i }).collect();
    insts.splice(at..=at, new);
    set_page_content(m, page, &serialize(&insts));
    Ok(())
}

/// `addImage { page, rect, data, kind }`: a picture drawn over the page.
pub fn add_image(m: &mut Model, v: &serde_json::Value) -> Result<(), String> {
    use base64::Engine as _;
    let pi = crate::edit::usize_arg(v, "page")?;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let r: Vec<f64> = v.get("rect").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
    if r.len() != 4 || r[2] <= 0.0 || r[3] <= 0.0 {
        return Err("addImage.rect must be [x, y, w, h]".into());
    }
    let data = base64::engine::general_purpose::STANDARD.decode(v.get("data").and_then(|x| x.as_str()).ok_or("addImage.data missing")?.trim()).map_err(|e| e.to_string())?;
    let kind = v.get("kind").and_then(|x| x.as_str()).unwrap_or("png");
    let (img, _, _) = crate::images::image_object(m, &data, kind)?;
    let view = View::of(m, page);
    let (_, vh) = view.size();
    let nm = add_resource(m, page, "XObject", "OmniImg", Obj::Ref(img));
    let c = format!(
        "q {} {} 0 0 {} {} {} cm /{nm} Do Q\n",
        crate::edit::cm(view.up_matrix()),
        n(r[2]),
        n(r[3]),
        n(r[0]),
        n(vh - r[1] - r[3])
    );
    overlay(m, page, &c);
    Ok(())
}

/// Characters of `s` without white space, with the index of each in `s` (by char).
fn squeeze(s: &str) -> (Vec<char>, Vec<usize>) {
    let mut cs = Vec::new();
    let mut idx = Vec::new();
    for (i, c) in s.chars().enumerate() {
        if !c.is_whitespace() {
            cs.push(c);
            idx.push(i);
        }
    }
    (cs, idx)
}

/// `editText { page, old, new, x?, y?, w?, h?, size? }`: replace the text `old` drawn near (x, y) (view space, the run's
/// left end) with `new`. `old` may span several runs of one line (each run is a text-showing instruction,
/// often with its own font). The first run's font is kept when it has every character needed; otherwise
/// the old text is taken out (its space kept) and the new line is drawn in its place with the standard
/// font, or with an embedded font that has the characters (Korean and other scripts).
pub fn edit_text(m: &mut Model, v: &serde_json::Value) -> Result<(), String> {
    let pi = crate::edit::usize_arg(v, "page")?;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let old = v.get("old").and_then(|x| x.as_str()).ok_or("editText.old missing")?;
    let new = v.get("new").and_then(|x| x.as_str()).ok_or("editText.new missing")?;
    let (ox, oy) = (v.get("x").and_then(|x| x.as_f64()), v.get("y").and_then(|x| x.as_f64()));
    let mut insts = parse(&page_content(m, page)?);
    let (shows, _) = walk(m, page, &insts);
    let view = View::of(m, page);
    // Letters that run to the left are set anew as a line: each stands where its neighbours put it.
    let box4: Vec<f64> = ["x", "y", "w", "h"].iter().filter_map(|k| v.get(*k)?.as_f64()).collect();
    if let ([x, y, w, h], true) = (box4[..].as_ref(), old.chars().chain(new.chars()).any(crate::shape::rtl)) {
        let far = |s: &Show| {
            let (vx, vy) = view.to_view(s.matrix[4], s.matrix[5]);
            (vx - vx.clamp(*x, x + w)).hypot(vy - vy.clamp(*y, y + h))
        };
        let fill = shows.iter().min_by(|a, b| far(a).total_cmp(&far(b))).map_or([0.0; 3], |s| s.fill);
        let color: String = fill.iter().map(|c| format!("{:02x}", (c * 255.0).round() as u8)).collect();
        let size = v.get("size").and_then(|s| s.as_f64()).unwrap_or(*h);
        let rect = if crate::shape::from_right(new) { [x + w - 1e4, *y, 1e4] } else { [*x, *y, 1e4] };
        let baseline = shows.iter().filter(|s| far(s) < 0.01).map(|s| view.to_view(s.matrix[4], s.matrix[5]).1).next().unwrap_or(y + size * 0.85);
        return crate::textbox::set(m, &serde_json::json!({ "page": pi, "rect": rect, "baseline": baseline, "erase": [[x, y, w, h]], "runs": [{ "text": new, "size": size, "color": format!("#{color}") }] }));
    }
    let (needle, _) = squeeze(old);
    if needle.is_empty() {
        return Err("editText.old is empty".into());
    }
    // Runs grouped into lines: consecutive runs on one baseline in one direction.
    let mut lines: Vec<Vec<usize>> = Vec::new();
    for (k, s) in shows.iter().enumerate() {
        let joins = lines.last().and_then(|l| l.last()).map(|&j| same_line(&shows[j], s)).unwrap_or(false);
        if joins {
            lines.last_mut().map(|l| l.push(k));
        } else {
            lines.push(vec![k]);
        }
    }
    // The match nearest the given point: (distance, runs, from (char in first run), to (char in last run, exclusive)).
    let mut best: Option<(f64, Vec<usize>, usize, usize)> = None;
    for line in &lines {
        let mut hay: Vec<char> = Vec::new();
        let mut at: Vec<(usize, usize)> = Vec::new();
        for &k in line {
            for (i, c) in shows[k].text.chars().enumerate() {
                if !c.is_whitespace() {
                    hay.push(c);
                    at.push((k, i));
                }
            }
        }
        if hay.len() < needle.len() {
            continue;
        }
        for pos in 0..=hay.len() - needle.len() {
            if hay[pos..pos + needle.len()] != needle[..] {
                continue;
            }
            let (k0, from) = at[pos];
            let (k1, last) = at[pos + needle.len() - 1];
            let s = &shows[k0];
            let (vx, vy) = view.to_view(s.matrix[4], s.matrix[5]);
            let d = match (ox, oy) {
                (Some(x), Some(y)) => (vx - x).hypot(vy - y),
                _ => 0.0,
            };
            if best.as_ref().is_none_or(|b| d < b.0) {
                let runs: Vec<usize> = line.iter().copied().filter(|&k| k >= k0 && k <= k1).collect();
                best = Some((d, runs, from, last + 1));
            }
        }
    }
    let (_, runs, from, to) = best.ok_or_else(|| format!("\"{old}\" is not on the page"))?;
    let first = shows[runs[0]].clone();
    let last = shows[*runs.last().unwrap_or(&runs[0])].clone();
    let head: String = first.text.chars().take(from).collect();
    let tail: String = last.text.chars().skip(to).collect();
    let replaced = format!("{head}{new}{tail}");
    let codec_of = |m: &Model, s: &Show| font_res(m, page, &s.font).map(|f| FontCodec::of(m, f)).unwrap_or_else(|| FontCodec::of(m, &font_dict(false)));
    let codec = codec_of(m, &first);
    let same_font = codec.encode(&replaced);
    // Later runs of the match are blanked (keeping their advance) from the last one back, so indexes hold.
    for &k in runs.iter().skip(1).rev() {
        let c = codec_of(m, &shows[k]);
        blank(&mut insts, shows[k].index, &c);
    }
    match same_font {
        Some(bytes) => {
            // Same font: the first run now shows the new text (kerning inside the run is dropped).
            let inst = &mut insts[first.index];
            let s = Obj::Str(bytes);
            match inst.op.as_str() {
                "TJ" => {
                    inst.op = "Tj".into();
                    inst.args = vec![s];
                }
                "\"" => inst.args[2] = s,
                _ => {
                    if let Some(l) = inst.args.last_mut() {
                        *l = s;
                    }
                }
            }
            set_page_content(m, page, &serialize(&insts));
        }
        None => {
            blank(&mut insts, first.index, &codec);
            set_page_content(m, page, &serialize(&insts));
            let mut fw = crate::fonts::Writer::new(false);
            let shaped = fw.shape(m, &replaced);
            let fname = crate::fonts::page_font(m, page, shaped.font);
            let mx = first.matrix;
            let c = format!(
                "q BT /{fname} {} Tf {} {} {} {} {} {} {} Tm {} ET Q\n",
                n(first.size),
                rgb_op(first.fill, false),
                n(mx[0]),
                n(mx[1]),
                n(mx[2]),
                n(mx[3]),
                n(mx[4]),
                n(mx[5]),
                shaped.paint(first.size)
            );
            overlay(m, page, &c);
        }
    }
    Ok(())
}

/// Whether run `b` continues the line of run `a` (same direction, same baseline).
fn same_line(a: &Show, b: &Show) -> bool {
    let (la, lb) = (a.matrix[0].hypot(a.matrix[1]), b.matrix[0].hypot(b.matrix[1]));
    if la <= 0.0 || lb <= 0.0 {
        return false;
    }
    let (ux, uy) = (a.matrix[0] / la, a.matrix[1] / la);
    if (ux - b.matrix[0] / lb).abs() > 0.02 || (uy - b.matrix[1] / lb).abs() > 0.02 {
        return false;
    }
    let (dx, dy) = (b.matrix[4] - a.matrix[4], b.matrix[5] - a.matrix[5]);
    let perp = (-uy * dx + ux * dy).abs();
    let along = ux * dx + uy * dy;
    let size = (a.size * la).abs().max(1.0);
    perp < size * 0.3 && along > -size * 0.5
}

/// Take a run's text out but keep how far it moves the pen.
fn blank(insts: &mut Vec<Inst>, index: usize, codec: &FontCodec) {
    let inst = &mut insts[index];
    let width: f64 = strings_of(inst).iter().map(|b| codec.width(b)).sum();
    let blank = Obj::Array(vec![Obj::Real(-width)]);
    match inst.op.as_str() {
        "TJ" | "Tj" => {
            inst.op = "TJ".into();
            inst.args = vec![blank];
        }
        "'" => {
            inst.op = "T*".into();
            inst.args.clear();
            insts.insert(index + 1, Inst { args: vec![blank], op: "TJ".into(), raw: None });
        }
        _ => {
            if let Some(last) = inst.args.last_mut() {
                *last = Obj::Str(vec![]);
            }
        }
    }
}
