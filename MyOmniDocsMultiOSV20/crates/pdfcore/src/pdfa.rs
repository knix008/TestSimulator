//! Archival files (PDF/A-2b): checking a document against the rules that can be checked here, and
//! fixing what can be fixed (fonts embedded, forbidden actions taken out, annotation flags set, …).

use crate::fonts::{find, Query};
use crate::obj::{flate_stream, name, Dict, Model, Obj};
use crate::sfnt::Face;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

/// One rule the document breaks.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Issue {
    /// A stable identifier, e.g. "fontNotEmbedded".
    pub code: &'static str,
    /// What is wrong (English, for logs; the app shows its own text for the code).
    pub detail: String,
    pub count: usize,
}

const ACTIONS_FORBIDDEN: [&[u8]; 11] =
    [b"Launch", b"Sound", b"Movie", b"ResetForm", b"ImportData", b"Hide", b"SetOCGState", b"Rendition", b"Trans", b"GoTo3DView", b"JavaScript"];
const BLEND_MODES: [&[u8]; 16] = [
    b"Normal", b"Compatible", b"Multiply", b"Screen", b"Overlay", b"Darken", b"Lighten", b"ColorDodge", b"ColorBurn", b"HardLight", b"SoftLight",
    b"Difference", b"Exclusion", b"Hue", b"Saturation", b"Color",
];

pub(crate) fn add(out: &mut Vec<Issue>, code: &'static str, detail: String) {
    match out.iter_mut().find(|i| i.code == code) {
        Some(i) => {
            i.count += 1;
            if !detail.is_empty() && i.detail.len() < 200 && !i.detail.contains(&detail) {
                i.detail += &format!(", {detail}");
            }
        }
        None => out.push(Issue { code, detail, count: 1 }),
    }
}

pub(crate) fn is_font_embedded(m: &Model, f: &Dict) -> bool {
    let desc_of = |d: &Dict| d.get("FontDescriptor").and_then(|o| m.rdict(o)).is_some_and(|fd| fd.contains("FontFile") || fd.contains("FontFile2") || fd.contains("FontFile3"));
    match f.name("Subtype") {
        Some(b"Type3") => true,
        Some(b"Type0") => m.rarray(f.get("DescendantFonts")).and_then(|a| a.first()).and_then(|o| m.rdict(o)).is_some_and(desc_of),
        _ => desc_of(f),
    }
}

pub(crate) fn xmp_of(m: &Model) -> Option<String> {
    let o = m.catalog()?.get("Metadata").map(|o| m.resolve(o))?;
    crate::cstream::decoded(o).map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// The rules the document breaks.
pub fn check(m: &Model) -> Vec<Issue> {
    let mut out = Vec::new();
    let xmp = xmp_of(m).unwrap_or_default();
    let part = |n: &str| xmp.contains(&format!("<pdfaid:part>{n}</pdfaid:part>")) || xmp.contains(&format!("pdfaid:part=\"{n}\""));
    let third = part("3");
    if !(part("2") || third) {
        add(&mut out, "metadata", "no archival identification in the metadata".into());
    } else {
        // The information entries must match the metadata.
        let meta = crate::meta::read(m);
        for (k, tag) in [("title", "dc:title"), ("author", "dc:creator"), ("subject", "dc:description")] {
            let v = meta[k].as_str().unwrap_or("");
            if !v.is_empty() && !(xmp.contains(tag) && xmp.contains(&xml_escape(v))) {
                add(&mut out, "infoMismatch", k.into());
            }
        }
        if let Some(i) = m.info.and_then(|i| m.dict(i)) {
            for (k, _) in &i.0 {
                if !matches!(k.as_slice(), b"Title" | b"Author" | b"Subject" | b"Producer" | b"CreationDate" | b"ModDate" | b"Creator" | b"Keywords") {
                    continue;
                }
                if matches!(k.as_slice(), b"Producer" | b"CreationDate" | b"ModDate" | b"Creator" | b"Keywords") {
                    add(&mut out, "infoMismatch", String::from_utf8_lossy(k).into_owned());
                }
            }
        }
    }
    let intent_ok = m.catalog().and_then(|c| m.rarray(c.get("OutputIntents"))).is_some_and(|a| {
        a.iter().filter_map(|o| m.rdict(o)).any(|d| d.name("S") == Some(b"GTS_PDFA1".as_slice()) && d.get("DestOutputProfile").and_then(|p| match m.resolve(p) {
            Obj::Stream(s) => Some(s.dict.get("N").and_then(|n| n.as_f64()) == Some(3.0)),
            _ => None,
        }) == Some(true))
    });
    if !intent_ok {
        add(&mut out, "outputIntent", "no sRGB output intent".into());
    }
    let catalog = m.catalog().cloned().unwrap_or_default();
    if catalog.contains("AA") || catalog.get("Names").and_then(|o| m.rdict(o)).is_some_and(|n| n.contains("JavaScript")) {
        add(&mut out, "javascript", "document actions".into());
    }
    if !third && catalog.get("Names").and_then(|o| m.rdict(o)).is_some_and(|n| n.contains("EmbeddedFiles")) {
        add(&mut out, "embeddedFiles", String::new());
    }
    if let Some(oc) = catalog.get("OCProperties").and_then(|o| m.rdict(o)) {
        if oc.get("D").and_then(|o| m.rdict(o)).is_some_and(|d| d.contains("AS")) {
            add(&mut out, "optionalContent", "AS in the default configuration".into());
        }
    }
    for o in m.objs.values() {
        let (d, stream) = match o {
            Obj::Dict(d) => (d, false),
            Obj::Stream(s) => (&s.dict, true),
            _ => continue,
        };
        if stream {
            if d.contains("F") || d.contains("FFilter") {
                add(&mut out, "externalStream", String::new());
            }
            let filters: Vec<&[u8]> = match d.get("Filter") {
                Some(Obj::Name(n)) => vec![n.as_slice()],
                Some(Obj::Array(a)) => a.iter().filter_map(|x| if let Obj::Name(n) = x { Some(n.as_slice()) } else { None }).collect(),
                _ => vec![],
            };
            if filters.iter().any(|f| *f == b"LZWDecode") {
                add(&mut out, "lzw", String::new());
            }
            if d.is_type("Subtype", "PS") || d.contains("OPI") {
                add(&mut out, "postscript", String::new());
            }
            if d.is_type("Subtype", "Image") {
                if matches!(d.get("Interpolate"), Some(Obj::Bool(true))) {
                    add(&mut out, "interpolate", String::new());
                }
                if d.contains("Alternates") {
                    add(&mut out, "alternates", String::new());
                }
            }
        }
        if d.is_type("Type", "Font") || (d.contains("BaseFont") && d.contains("Subtype")) {
            if !is_font_embedded(m, d) {
                add(&mut out, "fontNotEmbedded", d.name("BaseFont").map(|b| String::from_utf8_lossy(b).into_owned()).unwrap_or_default());
            }
        }
        if d.is_type("Type", "ExtGState") || d.contains("BM") && d.contains("ca") {
            if d.contains("TR") || d.get("TR2").is_some_and(|t| !matches!(t, Obj::Name(n) if n == b"Default")) {
                add(&mut out, "transfer", String::new());
            }
            if let Some(Obj::Name(bm)) = d.get("BM") {
                if !BLEND_MODES.contains(&bm.as_slice()) {
                    add(&mut out, "blendMode", String::from_utf8_lossy(bm).into_owned());
                }
            }
        }
        if d.is_type("Type", "Action") || (d.contains("S") && (d.contains("JS") || d.contains("URI") || d.contains("D") || d.contains("F"))) {
            if let Some(s) = d.name("S") {
                if ACTIONS_FORBIDDEN.contains(&s) {
                    add(&mut out, "forbiddenAction", String::from_utf8_lossy(s).into_owned());
                }
            }
        }
        if d.is_type("Type", "Annot") || (d.contains("Subtype") && d.contains("Rect") && !d.contains("MediaBox")) {
            let sub = d.name("Subtype").unwrap_or(b"");
            if sub == b"Popup" {
                continue;
            }
            let f = d.get("F").and_then(|x| x.as_f64()).unwrap_or(0.0) as i64;
            if f & 4 == 0 || f & (1 | 2 | 32) != 0 {
                add(&mut out, "annotationFlags", String::from_utf8_lossy(sub).into_owned());
            }
            let r = m.rect(d.get("Rect")).unwrap_or([0.0; 4]);
            let has_area = (r[2] - r[0]).abs() > 0.0 && (r[3] - r[1]).abs() > 0.0;
            let ap = d.get("AP").and_then(|o| m.rdict(o)).is_some_and(|ap| ap.contains("N"));
            if has_area && sub != b"Link" && !ap {
                add(&mut out, "annotationAppearance", String::from_utf8_lossy(sub).into_owned());
            }
            if d.contains("AA") {
                add(&mut out, "javascript", "annotation actions".into());
            }
        }
    }
    if uses_cmyk(m) {
        add(&mut out, "deviceCmyk", "colours in CMYK with an RGB output intent".into());
    }
    out
}

fn uses_cmyk(m: &Model) -> bool {
    // Page content streams and form drawings.
    let mut content: BTreeSet<u32> = BTreeSet::new();
    for &p in &m.pages {
        match m.dict(p).and_then(|d| d.get("Contents")) {
            Some(Obj::Ref(r)) => match m.get(*r) {
                Some(Obj::Array(a)) => content.extend(a.iter().filter_map(|o| o.as_ref_id())),
                _ => {
                    content.insert(*r);
                }
            },
            Some(Obj::Array(a)) => content.extend(a.iter().filter_map(|o| o.as_ref_id())),
            _ => {}
        }
    }
    m.objs.iter().any(|(id, o)| match o {
        Obj::Stream(s) => {
            (s.dict.is_type("Subtype", "Image") && matches!(s.dict.get("ColorSpace"), Some(Obj::Name(n)) if n == b"DeviceCMYK"))
                || ((content.contains(id) || s.dict.is_type("Subtype", "Form")) && crate::cstream::decoded(o).is_some_and(|d| has_cmyk_ops(&d)))
        }
        _ => false,
    })
}

fn has_cmyk_ops(d: &[u8]) -> bool {
    // " k" / " K" operators, or the device CMYK space selected by name.
    d.windows(3).any(|w| (w[0] == b' ' || w[0] == b'\n') && (w[1] == b'k' || w[1] == b'K') && (w[2] == b'\n' || w[2] == b' ' || w[2] == b'\r'))
        || d.windows(11).any(|w| w == b"/DeviceCMYK")
}

pub fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

// ───────────────────────── fixes

/// Fix what can be fixed: forbidden actions and files out, annotation flags, image and graphics state
/// keys, and fonts embedded (a matching installed font stands in for one the file only names).
pub fn fix(m: &mut Model, files: bool) {
    let root = m.root;
    if let Some(c) = m.dict_mut(root) {
        c.remove("AA");
        if let Some(Obj::Dict(n)) = c.get_mut("Names") {
            n.remove("JavaScript");
            if !files {
                n.remove("EmbeddedFiles");
            }
        }
        if let Some(Obj::Dict(oc)) = c.get_mut("OCProperties") {
            if let Some(Obj::Dict(d)) = oc.get_mut("D") {
                d.remove("AS");
            }
        }
    }
    // Names dictionaries held by reference.
    let names_ref = m.catalog().and_then(|c| c.get("Names")).and_then(|o| o.as_ref_id());
    if let Some(d) = names_ref.and_then(|id| m.dict_mut(id)) {
        d.remove("JavaScript");
        if !files {
            d.remove("EmbeddedFiles");
        }
    }
    if files {
        associate(m);
    }
    let ids: Vec<u32> = m.objs.keys().copied().collect();
    for id in ids {
        let Some(o) = m.objs.get_mut(&id) else { continue };
        let d = match o {
            Obj::Dict(d) => d,
            Obj::Stream(s) => &mut s.dict,
            _ => continue,
        };
        if d.is_type("Subtype", "Image") {
            d.remove("Interpolate");
            d.remove("Alternates");
            d.remove("OPI");
        }
        if d.is_type("Type", "ExtGState") {
            d.remove("TR");
            d.remove("TR2");
            if let Some(Obj::Name(bm)) = d.get("BM") {
                if !BLEND_MODES.contains(&bm.as_slice()) {
                    d.set("BM", name("Normal"));
                }
            }
        }
        let annot = d.is_type("Type", "Annot") || (d.contains("Subtype") && d.contains("Rect") && !d.contains("MediaBox"));
        if annot && !d.is_type("Subtype", "Popup") {
            let f = d.get("F").and_then(|x| x.as_f64()).unwrap_or(0.0) as i64;
            d.set("F", ((f | 4) & !(1 | 2 | 32)) as i64);
            d.remove("AA");
            if matches!(d.get("A").and_then(|a| a.as_dict()).and_then(|a| a.name("S")), Some(s) if ACTIONS_FORBIDDEN.contains(&s)) {
                d.remove("A");
            }
        }
        if d.name("S").is_some_and(|s| ACTIONS_FORBIDDEN.contains(&s)) && (d.is_type("Type", "Action") || d.contains("JS")) {
            // An action object that cannot stay: make it do nothing harmful (go nowhere).
            d.0.retain(|(k, _)| k == b"Type");
            d.set("S", name("GoTo"));
            d.set("D", Obj::Array(vec![]));
        }
    }
    crate::pdfx::unpack_lzw(m);
    embed_fonts(m);
}

/// Attached files as an archive of the third part wants them: related to the document.
fn associate(m: &mut Model) {
    let specs: Vec<u32> = m.objs.iter().filter(|(_, o)| o.as_dict().is_some_and(|d| d.contains("EF") && (d.is_type("Type", "Filespec") || d.contains("F")))).map(|x| *x.0).collect();
    if specs.is_empty() {
        return;
    }
    for &s in &specs {
        if let Some(d) = m.dict_mut(s) {
            d.set("Type", name("Filespec"));
            if !d.contains("AFRelationship") {
                d.set("AFRelationship", name("Unspecified"));
            }
            if let (false, Some(f)) = (d.contains("UF"), d.get("F").cloned()) {
                d.set("UF", f);
            }
        }
    }
    let root = m.root;
    if let Some(c) = m.dict_mut(root) {
        c.set("AF", Obj::Array(specs.into_iter().map(Obj::Ref).collect()));
    }
}

const STANDARD_HIGH: [(u8, char); 58] = [
    (161, '¡'), (162, '¢'), (163, '£'), (164, '\u{2044}'), (165, '¥'), (166, 'ƒ'), (167, '§'), (168, '¤'), (169, '\''), (170, '“'), (171, '«'),
    (172, '‹'), (173, '›'), (174, 'ﬁ'), (175, 'ﬂ'), (177, '–'), (178, '†'), (179, '‡'), (180, '·'), (182, '¶'), (183, '•'), (184, '‚'),
    (185, '„'), (186, '”'), (187, '»'), (188, '…'), (189, '‰'), (191, '¿'), (193, '`'), (194, '´'), (195, 'ˆ'), (196, '˜'), (197, '¯'),
    (198, '˘'), (199, '˙'), (200, '¨'), (202, '˚'), (203, '¸'), (205, '˝'), (206, '˛'), (207, 'ˇ'), (208, '—'), (225, 'Æ'), (227, 'ª'),
    (232, 'Ł'), (233, 'Ø'), (234, 'Œ'), (235, 'º'), (241, 'æ'), (245, 'ı'), (248, 'ł'), (249, 'ø'), (250, 'œ'), (251, 'ß'), (39, '’'),
    (96, '‘'), (32, ' '), (45, '-'),
];

fn winansi_char(b: u8) -> Option<char> {
    const HIGH: [u16; 32] = [
        0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0, 0, 0x2018, 0x2019, 0x201c, 0x201d,
        0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178,
    ];
    match b {
        0x20..=0x7e | 0xa0..=0xff => Some(b as char),
        0x80..=0x9f => char::from_u32(HIGH[(b - 0x80) as usize] as u32).filter(|&c| c != '\0'),
        _ => None,
    }
}

/// Characters of a simple font's codes.
pub(crate) fn simple_codes(m: &Model, f: &Dict) -> BTreeMap<u8, char> {
    let mut map = BTreeMap::new();
    if let Some(tu) = f.get("ToUnicode").map(|o| m.resolve(o)).and_then(crate::cstream::decoded) {
        for (k, v) in crate::cstream::parse_tounicode(&tu) {
            if let (Ok(b), Some(c)) = (u8::try_from(k), v.chars().next()) {
                map.insert(b, c);
            }
        }
        if !map.is_empty() {
            return map;
        }
    }
    let enc = f.get("Encoding").map(|o| m.resolve(o));
    let base: Option<&[u8]> = match enc {
        Some(Obj::Name(n)) => Some(n.as_slice()),
        Some(Obj::Dict(d)) => d.name("BaseEncoding"),
        _ => None,
    };
    let standard = base.is_none() && !f.name("BaseFont").is_some_and(|b| b.starts_with(b"Symbol") || b.starts_with(b"ZapfDingbats"));
    for b in 32u8..=255 {
        if standard {
            if b < 127 {
                map.insert(b, b as char);
            }
        } else if let Some(c) = winansi_char(b) {
            map.insert(b, c);
        }
    }
    if standard {
        for (b, c) in STANDARD_HIGH {
            map.insert(b, c);
        }
    }
    if let Some(Obj::Dict(d)) = enc {
        if let Some(diffs) = m.rarray(d.get("Differences")) {
            let mut code = 0u32;
            for x in diffs {
                match m.resolve(x) {
                    Obj::Int(i) => code = *i as u32,
                    Obj::Real(r) => code = *r as u32,
                    Obj::Name(nm) => {
                        if let (Ok(b), Some(c)) = (u8::try_from(code), crate::cstream::glyph_char(&String::from_utf8_lossy(nm))) {
                            map.insert(b, c);
                        }
                        code += 1;
                    }
                    _ => {}
                }
            }
        }
    }
    map
}

/// Widths (1/1000 em) of the standard fonts for letters and digits: what a stand-in should match.
fn metric_targets(style: &str) -> Vec<(char, f32)> {
    const ALNUM: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    // Serif: a-z, A-Z, 0-9.
    const SERIF: [u16; 62] = [
        444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500, 500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 722, 667, 667, 722,
        611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722, 556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 500, 500, 500, 500, 500, 500, 500,
        500, 500, 500,
    ];
    match style {
        "mono" => ALNUM.chars().map(|c| (c, 600.0)).collect(),
        "serif" => ALNUM.chars().zip(SERIF.iter()).map(|(c, &w)| (c, w as f32)).collect(),
        _ => ALNUM.chars().map(|c| (c, crate::content::SANS_W[(c as u8 - 32) as usize] as f32)).collect(),
    }
}

fn style_of(base: &str) -> (&'static str, bool, bool) {
    let l = base.to_ascii_lowercase();
    let style = if l.contains("courier") || l.contains("mono") {
        "mono"
    } else if l.contains("times") || l.contains("serif") && !l.contains("sans") || l.contains("roman") || l.contains("georgia") || l.contains("garamond") || l.contains("book") {
        "serif"
    } else {
        "sans"
    };
    let bold = ["bold", "black", "heavy", "semibold", "demi"].iter().any(|k| l.contains(k));
    let italic = l.contains("italic") || l.contains("oblique");
    (style, bold, italic)
}

fn subset_tag(seed: &str) -> String {
    let mut h: u32 = 2166136261;
    for b in seed.bytes() {
        h = (h ^ b as u32).wrapping_mul(16777619);
    }
    (0..6).map(|i| (b'A' + ((h >> (i * 5)) % 26) as u8) as char).collect()
}

fn descriptor(m: &mut Model, face: &Face, base: &str, symbolic: bool, file: u32) -> u32 {
    let k = 1000.0 / face.units as f64;
    let sc = |v: i16| (v as f64 * k).round();
    let mut flags = if symbolic { 4 } else { 32 };
    if face.fixed_pitch {
        flags |= 1;
    }
    if (2..=10).contains(&face.serif_style) {
        flags |= 2;
    }
    if face.italic {
        flags |= 64;
    }
    m.add(
        Dict::new()
            .with("Type", name("FontDescriptor"))
            .with("FontName", name(base))
            .with("Flags", flags as i64)
            .with("FontBBox", crate::obj::nums(&face.bbox.map(sc)))
            .with("ItalicAngle", face.italic_angle)
            .with("Ascent", sc(face.ascent))
            .with("Descent", sc(face.descent))
            .with("CapHeight", sc(face.cap_height))
            .with("StemV", if face.weight >= 600 { 120 } else { 80 })
            .with("FontFile2", Obj::Ref(file)),
    )
}

/// Puts one of the fonts the program brings along under a simple font: the symbol fonts, and the others when no
/// font is at hand.
pub(crate) fn embed_builtin(m: &mut Model, id: u32, f: &Dict, base: &str, codes: &BTreeMap<u8, char>) {
    let (style, bold, italic) = style_of(base);
    let Some(font) = crate::builtin::find(base, style, bold, italic) else { return };
    let symbolic = !font.codes.is_empty() && (base.starts_with("Symbol") || base.starts_with("ZapfDingbats"));
    let mut names: BTreeMap<u8, String> = BTreeMap::new();
    let mut diffs: Vec<Obj> = Vec::new();
    if symbolic {
        names = font.codes.clone();
        if let Some(Obj::Dict(e)) = f.get("Encoding").map(|o| m.resolve(o)) {
            let mut code = 0i64;
            for x in m.rarray(e.get("Differences")).into_iter().flatten() {
                match m.resolve(x) {
                    Obj::Int(i) => code = *i,
                    Obj::Name(n) => {
                        if let Ok(b) = u8::try_from(code) {
                            names.insert(b, String::from_utf8_lossy(n).into_owned());
                        }
                        code += 1;
                    }
                    _ => {}
                }
            }
        }
        for (&b, n) in &names {
            diffs.push(Obj::Int(b as i64));
            diffs.push(name(n));
        }
    } else {
        let mut of_char: BTreeMap<char, &String> = BTreeMap::new();
        for n in font.widths.keys() {
            if let Some(c) = crate::cstream::glyph_char(n) {
                of_char.entry(c).or_insert(n);
            }
        }
        for (a, b) in [('\u{a0}', ' '), ('\u{ad}', '-')] {
            if let Some(n) = of_char.get(&b).copied() {
                of_char.entry(a).or_insert(n);
            }
        }
        for (&b, c) in codes {
            let Some(n) = of_char.get(c) else { continue };
            names.insert(b, (*n).clone());
            if winansi_char(b) != Some(*c) {
                diffs.push(Obj::Int(b as i64));
                diffs.push(name(n));
            }
        }
    }
    let width = |b: u8| names.get(&b).and_then(|n| font.widths.get(n)).copied().unwrap_or(0.0);
    let (Some(&first), Some(&last)) = (names.keys().next(), names.keys().next_back()) else { return };
    let widths: Vec<Obj> = (first..=last).map(|b| Obj::Int(width(b).round() as i64)).collect();
    let file = m.add(flate_stream(Dict::new().with("Subtype", name("Type1C")), &font.program));
    let desc = m.add(font.descriptor(symbolic, style, bold, file));
    if let Some(d) = m.dict_mut(id) {
        d.set("Subtype", name("Type1"));
        d.set("BaseFont", name(&font.ps_name));
        d.set("FirstChar", first as i64);
        d.set("LastChar", last as i64);
        d.set("Widths", Obj::Array(widths));
        d.set("FontDescriptor", Obj::Ref(desc));
        if symbolic {
            d.set("Encoding", Dict::new().with("Type", name("Encoding")).with("Differences", Obj::Array(diffs)));
        } else {
            let usual = Dict::new().with("Type", name("Encoding")).with("BaseEncoding", name("WinAnsiEncoding"));
            d.set("Encoding", if diffs.is_empty() { name("WinAnsiEncoding") } else { Obj::Dict(usual.with("Differences", Obj::Array(diffs))) });
        }
    }
}

/// Embed a stand-in for every font the file only names (simple fonts, and composite fonts with
/// Identity-H codes and a ToUnicode map).
pub fn embed_fonts(m: &mut Model) {
    let ids: Vec<u32> = m
        .objs
        .iter()
        .filter(|(_, o)| o.as_dict().is_some_and(|d| (d.is_type("Type", "Font") || d.contains("BaseFont")) && !is_font_embedded(m, d)))
        .map(|(&id, _)| id)
        .collect();
    let mut cache: BTreeMap<String, Option<Arc<Face>>> = BTreeMap::new();
    for id in ids {
        let Some(f) = m.dict(id).cloned() else { continue };
        let base = f.name("BaseFont").map(|b| String::from_utf8_lossy(b).into_owned()).unwrap_or_default();
        let (style, bold, italic) = style_of(&base);
        match f.name("Subtype") {
            Some(b"Type1") | Some(b"TrueType") | Some(b"MMType1") => {
                let codes = simple_codes(m, &f);
                if codes.is_empty() || base.starts_with("Symbol") || base.starts_with("ZapfDingbats") {
                    embed_builtin(m, id, &f, &base, &codes);
                    continue;
                }
                let chars: String = codes.values().filter(|c| c.is_alphanumeric()).take(40).collect();
                let key = format!("{style}|{bold}|{italic}|{chars}");
                let face = cache
                    .entry(key)
                    .or_insert_with(|| find(&Query { chars: chars.clone(), bold, italic, style: style.into(), widths: metric_targets(style), ..Default::default() }))
                    .clone();
                let Some(face) = face else {
                    embed_builtin(m, id, &f, &base, &codes);
                    continue;
                };
                let cmap: BTreeMap<char, u16> = codes.values().map(|&c| (c, face.gid(c))).filter(|(_, g)| *g != 0).collect();
                let gids: BTreeSet<u16> = cmap.values().copied().collect();
                let program = face.subset(&gids, Some(&cmap));
                let file = m.add(flate_stream(Dict::new().with("Length1", program.len() as i64), &program));
                let ps = format!("{}+{}", subset_tag(&format!("{base}{}", face.ps_name)), face.ps_name);
                let desc = descriptor(m, &face, &ps, false, file);
                let first = *codes.keys().next().unwrap_or(&32);
                let last = *codes.keys().next_back().unwrap_or(&255);
                let widths: Vec<Obj> = (first..=last)
                    .map(|b| Obj::Int(codes.get(&b).map(|&c| face.width(face.gid(c)).round() as i64).unwrap_or(0)))
                    .collect();
                // Codes whose character is not the one WinAnsi gives them are named in Differences.
                let mut diffs: Vec<Obj> = Vec::new();
                for (&b, &c) in &codes {
                    if winansi_char(b) != Some(c) {
                        diffs.push(Obj::Int(b as i64));
                        diffs.push(name(&format!("uni{:04X}", c as u32)));
                    }
                }
                let encoding: Obj = if diffs.is_empty() {
                    name("WinAnsiEncoding")
                } else {
                    Obj::Dict(Dict::new().with("Type", name("Encoding")).with("BaseEncoding", name("WinAnsiEncoding")).with("Differences", Obj::Array(diffs)))
                };
                if let Some(d) = m.dict_mut(id) {
                    d.set("Subtype", name("TrueType"));
                    d.set("BaseFont", name(&ps));
                    d.set("FirstChar", first as i64);
                    d.set("LastChar", last as i64);
                    d.set("Widths", Obj::Array(widths));
                    d.set("FontDescriptor", Obj::Ref(desc));
                    d.set("Encoding", encoding);
                }
            }
            Some(b"Type0") => {
                if f.name("Encoding") != Some(b"Identity-H".as_slice()) {
                    continue;
                }
                let Some(tu) = f.get("ToUnicode").map(|o| m.resolve(o)).and_then(crate::cstream::decoded) else { continue };
                let map: BTreeMap<u32, char> = crate::cstream::parse_tounicode(&tu).into_iter().filter_map(|(k, v)| Some((k, v.chars().next()?))).collect();
                if map.is_empty() {
                    continue;
                }
                let chars: String = map.values().take(60).collect();
                let Some(face) = find(&Query { chars: chars.clone(), bold, italic, style: style.into(), ..Default::default() }) else { continue };
                let max_cid = *map.keys().next_back().unwrap_or(&0);
                if max_cid > 65535 {
                    continue;
                }
                let mut to_gid = vec![0u8; 2 * (max_cid as usize + 1)];
                let mut gids = BTreeSet::new();
                let mut w: Vec<Obj> = Vec::new();
                for (&cid, &c) in &map {
                    let g = face.gid(c);
                    to_gid[2 * cid as usize..2 * cid as usize + 2].copy_from_slice(&g.to_be_bytes());
                    gids.insert(g);
                    w.push(Obj::Int(cid as i64));
                    w.push(Obj::Array(vec![Obj::Int(face.width(g).round() as i64)]));
                }
                let program = face.subset(&gids, None);
                let file = m.add(flate_stream(Dict::new().with("Length1", program.len() as i64), &program));
                let ps = format!("{}+{}", subset_tag(&format!("{base}{}", face.ps_name)), face.ps_name);
                let desc = descriptor(m, &face, &ps, true, file);
                let c2g = m.add(flate_stream(Dict::new(), &to_gid));
                let Some(cid) = m.rarray(f.get("DescendantFonts")).and_then(|a| a.first()).and_then(|o| o.as_ref_id()) else { continue };
                if let Some(d) = m.dict_mut(cid) {
                    d.set("Subtype", name("CIDFontType2"));
                    d.set("BaseFont", name(&ps));
                    d.set("FontDescriptor", Obj::Ref(desc));
                    d.set("CIDToGIDMap", Obj::Ref(c2g));
                    d.set("W", Obj::Array(w));
                }
                if let Some(d) = m.dict_mut(id) {
                    d.set("BaseFont", name(&ps));
                }
            }
            _ => {}
        }
    }
}

/// The document's metadata as an XMP packet that mirrors its information entries.
pub fn xmp(m: &Model, level: &str) -> String {
    let meta = crate::meta::read(m);
    let get = |k: &str| meta[k].as_str().unwrap_or("").to_string();
    let (title, author, subject) = (get("title"), get("author"), get("subject"));
    let mut rdf = String::from(
        "<?xpacket begin=\"\u{feff}\" id=\"W5M0MpCehiHzreSzNTczkc9d\"?>\n<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">\n<rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">\n",
    );
    if level == "ua" {
        rdf += "<rdf:Description rdf:about=\"\" xmlns:pdfuaid=\"http://www.aiim.org/pdfua/ns/id/\"><pdfuaid:part>1</pdfuaid:part></rdf:Description>\n";
    } else {
        rdf += &format!(
            "<rdf:Description rdf:about=\"\" xmlns:pdfaid=\"http://www.aiim.org/pdfa/ns/id/\"><pdfaid:part>{}</pdfaid:part><pdfaid:conformance>{}</pdfaid:conformance></rdf:Description>\n",
            &level[..1],
            level[1..].to_uppercase()
        );
    }
    rdf += "<rdf:Description rdf:about=\"\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:format>application/pdf</dc:format>";
    if !title.is_empty() {
        rdf += &format!("<dc:title><rdf:Alt><rdf:li xml:lang=\"x-default\">{}</rdf:li></rdf:Alt></dc:title>", xml_escape(&title));
    }
    if !author.is_empty() {
        rdf += &format!("<dc:creator><rdf:Seq><rdf:li>{}</rdf:li></rdf:Seq></dc:creator>", xml_escape(&author));
    }
    if !subject.is_empty() {
        rdf += &format!("<dc:description><rdf:Alt><rdf:li xml:lang=\"x-default\">{}</rdf:li></rdf:Alt></dc:description>", xml_escape(&subject));
    }
    rdf += "</rdf:Description>\n</rdf:RDF>\n</x:xmpmeta>\n<?xpacket end=\"w\"?>";
    rdf
}
