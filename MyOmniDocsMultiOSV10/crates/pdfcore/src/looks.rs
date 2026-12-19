//! The look of a note in an XFDF file: the `/AP` dictionary as XML, packed in base64 in `<appearance>`;
//! and a picture given as a data address in `<imagedata>`.

use crate::obj::{flate_stream, fmt_num, name, nums, text, Dict, Model, Obj, Stream};
use crate::xml::{self, esc, Node};
use base64::Engine as _;
use std::sync::Arc;

/// Looks larger than this (as XML) are left out.
const MOST: usize = 24 << 20;
const DEEP: u32 = 24;

fn hex(b: &[u8], out: &mut String) {
    const D: &[u8; 16] = b"0123456789ABCDEF";
    for x in b {
        out.push(D[(x >> 4) as usize] as char);
        out.push(D[(x & 15) as usize] as char);
    }
}

fn unhex(s: &str) -> Vec<u8> {
    let d: Vec<u8> = s.bytes().filter_map(|c| (c as char).to_digit(16)).map(|x| x as u8).collect();
    d.chunks(2).map(|c| c[0] << 4 | c.get(1).copied().unwrap_or(0)).collect()
}

fn put(m: &Model, o: &Obj, key: Option<&str>, out: &mut String, depth: u32) -> Option<()> {
    if depth > DEEP || out.len() > MOST {
        return None;
    }
    let k = key.map(|k| format!(" KEY=\"{}\"", esc(k))).unwrap_or_default();
    let entries = |d: &Dict, out: &mut String| -> Option<()> {
        for (n, v) in &d.0 {
            // Ways back to the page or the document are no part of the look.
            if matches!(n.as_slice(), b"P" | b"Parent" | b"StructParent" | b"StructParents" | b"Length" | b"Metadata" | b"PieceInfo") {
                continue;
            }
            put(m, v, Some(&String::from_utf8_lossy(n)), out, depth + 1)?;
        }
        Some(())
    };
    match m.resolve(o) {
        Obj::Null | Obj::Ref(_) => {}
        Obj::Bool(b) => *out += &format!("<BOOL{k} VAL=\"{b}\"/>"),
        Obj::Int(i) => *out += &format!("<INT{k} VAL=\"{i}\"/>"),
        Obj::Real(r) => *out += &format!("<FIXED{k} VAL=\"{}\"/>", fmt_num(*r)),
        Obj::Name(n) => *out += &format!("<NAME{k} VAL=\"{}\"/>", esc(&String::from_utf8_lossy(n))),
        Obj::Str(s) if s.iter().all(|c| (32..127).contains(c)) => *out += &format!("<STRING{k} ENCODING=\"ASCII\" VAL=\"{}\"/>", esc(&String::from_utf8_lossy(s))),
        Obj::Str(s) => {
            *out += &format!("<STRING{k} ENCODING=\"HEX\" VAL=\"");
            hex(s, out);
            *out += "\"/>";
        }
        Obj::Array(a) => {
            *out += &format!("<ARRAY{k}>");
            for v in a {
                put(m, v, None, out, depth + 1)?;
            }
            *out += "</ARRAY>";
        }
        Obj::Dict(d) => {
            *out += &format!("<DICT{k}>");
            entries(d, out)?;
            *out += "</DICT>";
        }
        Obj::Stream(s) => {
            *out += &format!("<STREAM{k} DEFINE=\"\">");
            entries(&s.dict, out)?;
            *out += "<DATA MODE=\"RAW\" ENCODING=\"HEX\">";
            if s.data.len() * 2 + out.len() > MOST {
                return None;
            }
            hex(&s.data, out);
            *out += "</DATA></STREAM>";
        }
    }
    Some(())
}

/// The look of an annotation as `<appearance>`, or nothing when it has none (or a very large one).
pub fn write(m: &Model, annot: &Dict) -> String {
    let mut x = String::new();
    let Some(n) = annot.get("AP").and_then(|o| m.rdict(o)).and_then(|ap| ap.get("N")) else { return x };
    let ap = Obj::Dict(Dict::new().with("N", n.clone()));
    if matches!(m.resolve(n), Obj::Null) || put(m, &ap, Some("AP"), &mut x, 0).is_none() {
        return String::new();
    }
    format!("<appearance>{}</appearance>", base64::engine::general_purpose::STANDARD.encode(x))
}

fn get(m: &mut Model, x: &Node, depth: u32) -> Option<Obj> {
    if depth > DEEP {
        return None;
    }
    let val = || x.attr("VAL").unwrap_or("");
    let entries = |m: &mut Model| {
        let mut d = Dict::new();
        for k in &x.kids {
            if let Some(n) = k.attr("KEY") {
                if let Some(v) = get(m, k, depth + 1) {
                    d.set(n, v);
                }
            }
        }
        d
    };
    Some(match x.tag.to_ascii_uppercase().as_str() {
        "BOOL" => Obj::Bool(val().eq_ignore_ascii_case("true")),
        "INT" => Obj::Int(val().trim().parse().ok()?),
        "FIXED" => Obj::Real(val().trim().parse().ok().filter(|v: &f64| v.is_finite())?),
        "NAME" => name(val()),
        "STRING" if x.attr("ENCODING").is_some_and(|e| e.eq_ignore_ascii_case("HEX")) => Obj::Str(unhex(val())),
        "STRING" => text(val()),
        "ARRAY" => Obj::Array(x.kids.iter().filter_map(|k| get(m, k, depth + 1)).collect()),
        "DICT" => Obj::Dict(entries(m)),
        "STREAM" => {
            let mut d = entries(m);
            let data = x.kid("DATA");
            let body = data.map(|n| n.text.as_str()).unwrap_or("");
            let bytes = if data.and_then(|n| n.attr("ENCODING")).is_some_and(|e| e.eq_ignore_ascii_case("HEX")) { unhex(body) } else { body.as_bytes().to_vec() };
            // Some writers take the packing off the data and leave its name in the dictionary.
            let first = match d.get("Filter") {
                Some(Obj::Name(n)) => n.clone(),
                Some(Obj::Array(a)) => a.first().and_then(|o| if let Obj::Name(n) = o { Some(n.clone()) } else { None }).unwrap_or_default(),
                _ => Vec::new(),
            };
            let unpacked = data.and_then(|n| n.attr("MODE")).is_some_and(|v| v.eq_ignore_ascii_case("FILTERED"))
                && match first.as_slice() {
                    b"FlateDecode" | b"Fl" => !(bytes.len() > 1 && bytes[0] & 15 == 8 && (u32::from(bytes[0]) * 256 + u32::from(bytes[1])) % 31 == 0),
                    b"DCTDecode" | b"DCT" => !bytes.starts_with(&[0xff, 0xd8]),
                    _ => false,
                };
            d.remove("Length");
            let s = if unpacked || first.is_empty() {
                d.remove("Filter");
                d.remove("DecodeParms");
                flate_stream(d, &bytes)
            } else {
                Stream { dict: d, data: Arc::new(bytes) }
            };
            Obj::Ref(m.add(Obj::Stream(s)))
        }
        _ => return None,
    })
}

/// The look a note of an XFDF file brings, as its `/AP`; what it needs goes into `m`.
pub fn read(m: &mut Model, note: &Node, rect: [f64; 4]) -> Option<Dict> {
    let b64 = |s: &str| base64::engine::general_purpose::STANDARD.decode(s.bytes().filter(|c| !c.is_ascii_whitespace()).collect::<Vec<_>>()).ok();
    if let Some(s) = note.kid("appearance") {
        let bytes = b64(&s.text)?;
        let x = xml::read(String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}')).ok()?;
        let Obj::Dict(d) = get(m, &x, 0)? else { return None };
        return d.contains("N").then_some(d);
    }
    let s = &note.kid("imagedata")?.text;
    let data = b64(s.find(";base64,").map_or(s.as_str(), |i| &s[i + 8..]))?;
    let img = crate::images::image_object(m, &data, "").ok()?.0;
    let (w, h) = ((rect[2] - rect[0]).abs(), (rect[3] - rect[1]).abs());
    let form = Dict::new()
        .with("Type", name("XObject"))
        .with("Subtype", name("Form"))
        .with("BBox", nums(&[0.0, 0.0, w, h]))
        .with("Resources", Dict::new().with("XObject", Dict::new().with("Im0", Obj::Ref(img))));
    let f = m.add(Obj::Stream(flate_stream(form, format!("q {} 0 0 {} 0 0 cm /Im0 Do Q", fmt_num(w), fmt_num(h)).as_bytes())));
    Some(Dict::new().with("N", Obj::Ref(f)))
}
