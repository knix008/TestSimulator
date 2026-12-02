//! PowerPoint 97-2003 binary presentations (`.ppt`, [MS-PPT] + [MS-ODRAW]) → bundle.
//!
//! Best effort import: the persist directory of the current edit is followed to the document,
//! slides and notes; every slide's OfficeArt drawing gives shapes (preset geometry, fill, line,
//! anchor, rotation, flips, groups), pictures (BLIP store + `Pictures` stream: PNG, JPEG, DIB →
//! BMP, EMF / WMF kept as they are), text (TextChars / TextBytes atoms with paragraph and
//! character runs: size, bold, italic, underline, color, font, alignment, bullets) including
//! the placeholder text kept in the SlideListWithText, slide size, hidden slides and notes.

use crate::bundle::{Bundle, MediaEntry};
use crate::cfb;
use serde_json::{json, Map, Value};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug)]
struct Rh {
    ver: u16,
    inst: u16,
    ty: u16,
    len: u32,
}

fn u16_at(d: &[u8], p: usize) -> u16 {
    d.get(p..p + 2).map(|s| u16::from_le_bytes([s[0], s[1]])).unwrap_or(0)
}
fn i16_at(d: &[u8], p: usize) -> i16 {
    u16_at(d, p) as i16
}
fn u32_at(d: &[u8], p: usize) -> u32 {
    d.get(p..p + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]])).unwrap_or(0)
}
fn i32_at(d: &[u8], p: usize) -> i32 {
    u32_at(d, p) as i32
}

fn rh(d: &[u8], p: usize) -> Option<Rh> {
    if p + 8 > d.len() {
        return None;
    }
    let a = u16_at(d, p);
    Some(Rh { ver: a & 0xF, inst: a >> 4, ty: u16_at(d, p + 2), len: u32_at(d, p + 4) })
}

/// Child records of a container body `d`: (header, body slice).
fn records(d: &[u8]) -> Vec<(Rh, &[u8])> {
    let mut out = Vec::new();
    let mut p = 0;
    while let Some(h) = rh(d, p) {
        let st = p + 8;
        let end = st.saturating_add(h.len as usize).min(d.len());
        out.push((h, &d[st..end]));
        if end <= p {
            break;
        }
        p = end;
    }
    out
}

fn find<'a>(d: &'a [u8], ty: u16) -> Option<(Rh, &'a [u8])> {
    records(d).into_iter().find(|(h, _)| h.ty == ty)
}

/// Depth-first search for a record type.
fn find_deep<'a>(d: &'a [u8], ty: u16, depth: usize) -> Option<(Rh, &'a [u8])> {
    for (h, b) in records(d) {
        if h.ty == ty {
            return Some((h, b));
        }
        if h.ver == 0xF && depth < 12 {
            if let Some(r) = find_deep(b, ty, depth + 1) {
                return Some(r);
            }
        }
    }
    None
}

const RT_DOCUMENT: u16 = 0x03E8;
const RT_DOCUMENT_ATOM: u16 = 0x03E9;
const RT_SLIDE: u16 = 0x03EE;
const RT_SLIDE_ATOM: u16 = 0x03EF;
const RT_NOTES: u16 = 0x03F0;
const RT_SLW_TEXT: u16 = 0x0FF0;
const RT_SLIDE_PERSIST: u16 = 0x03F3;
const RT_TEXT_HEADER: u16 = 0x0F9F;
const RT_TEXT_CHARS: u16 = 0x0FA0;
const RT_TEXT_BYTES: u16 = 0x0FA8;
const RT_STYLE_TEXT_PROP: u16 = 0x0FA1;
const RT_OUTLINE_TEXT_REF: u16 = 0x0F9E;
const RT_PPDRAWING: u16 = 0x040C;
const RT_PLACEHOLDER: u16 = 0x0BC3;
const RT_USER_EDIT: u16 = 0x0FF5;
const RT_PERSIST_DIR: u16 = 0x1772;
const RT_FONT_ENTITY: u16 = 0x0FB7;
const RT_COLOR_SCHEME: u16 = 0x07F0;
const RT_SLIDE_SHOW_INFO: u16 = 0x03F9;
const RT_INTERACTIVE: u16 = 0x0FF2;
const RT_TEXT_INTERACTIVE: u16 = 0x0FDF;
const RT_EXHYPERLINK: u16 = 0x0FD7;
const RT_CSTRING: u16 = 0x0FBA;

const OA_SPGR: u16 = 0xF003;
const OA_SP: u16 = 0xF004;
const OA_FSPGR: u16 = 0xF009;
const OA_FSP: u16 = 0xF00A;
const OA_FOPT: u16 = 0xF00B;
const OA_CLIENT_TEXTBOX: u16 = 0xF00D;
const OA_CHILD_ANCHOR: u16 = 0xF00F;
const OA_CLIENT_ANCHOR: u16 = 0xF010;
const OA_CLIENT_DATA: u16 = 0xF011;
const OA_BSE: u16 = 0xF007;

fn shape_name(spt: u16) -> &'static str {
    match spt {
        1 => "rect",
        2 => "roundRect",
        3 => "ellipse",
        4 => "diamond",
        5 => "triangle",
        6 => "rtTriangle",
        7 => "parallelogram",
        8 => "trapezoid",
        9 => "hexagon",
        10 => "octagon",
        11 => "plus",
        12 => "star5",
        13 => "rightArrow",
        15 => "homePlate",
        16 => "cube",
        21 => "plaque",
        22 => "can",
        23 => "donut",
        55 => "chevron",
        56 => "pentagon",
        58 => "star8",
        59 => "star16",
        60 => "star32",
        61 => "wedgeRectCallout",
        62 => "wedgeRoundRectCallout",
        63 => "wedgeEllipseCallout",
        66 => "leftArrow",
        67 => "downArrow",
        68 => "upArrow",
        69 => "leftRightArrow",
        70 => "upDownArrow",
        73 => "lightningBolt",
        74 => "heart",
        92 => "star24",
        96 => "smileyFace",
        106 => "cloudCallout",
        109 => "flowChartProcess",
        110 => "flowChartDecision",
        114 => "flowChartDocument",
        116 => "flowChartTerminator",
        183 => "sun",
        184 => "moon",
        187 => "star4",
        _ => "rect",
    }
}

#[derive(Default, Clone)]
struct Opt {
    props: HashMap<u16, u32>,
    complex: HashMap<u16, Vec<u8>>,
}

fn parse_opt(b: &[u8], count: u16) -> Opt {
    let mut o = Opt::default();
    let n = count as usize;
    let mut cpos = n * 6;
    for i in 0..n {
        let id = u16_at(b, i * 6);
        let val = u32_at(b, i * 6 + 2);
        let pid = id & 0x3FFF;
        if id & 0x8000 != 0 {
            let end = (cpos + val as usize).min(b.len());
            o.complex.insert(pid, b.get(cpos..end).unwrap_or(&[]).to_vec());
            cpos = end;
        }
        o.props.insert(pid, val);
    }
    o
}

struct Im {
    doc: Vec<u8>,
    persist: HashMap<u32, u32>,
    fonts: Vec<String>,
    scheme: [String; 8],
    blips: Vec<Option<String>>,
    media: Vec<MediaEntry>,
    media_meta: Map<String, Value>,
    counter: u64,
    pictures: Vec<u8>,
    bse: Vec<(u8, u32)>,
    links: HashMap<u32, String>,
    // package limits: shape id → element id and the legacy AnimationInfoAtoms of the current slide
    spids: HashMap<u32, String>,
    legacy_anims: Vec<(u32, Vec<u8>)>,
}

#[derive(Clone, Copy)]
struct Space {
    // child coords → slide px
    ax: f64,
    bx: f64,
    ay: f64,
    by: f64,
}

impl Im {
    fn id(&mut self, k: &str) -> String {
        self.counter += 1;
        format!("{k}p{}", self.counter)
    }

    fn rec_at(&self, off: u32) -> Option<(Rh, &[u8])> {
        let p = off as usize;
        let h = rh(&self.doc, p)?;
        let end = (p + 8).saturating_add(h.len as usize).min(self.doc.len());
        Some((h, &self.doc[p + 8..end]))
    }

    fn persist_obj(&self, id: u32) -> Option<(Rh, &[u8])> {
        self.rec_at(*self.persist.get(&id)?)
    }

    fn color(&self, c: u32) -> String {
        let (r, g, b, flags) = (c & 0xFF, (c >> 8) & 0xFF, (c >> 16) & 0xFF, (c >> 24) & 0xFF);
        if flags & 0x08 != 0 {
            return self.scheme.get(r as usize).cloned().unwrap_or_else(|| "#000000".into());
        }
        format!("#{r:02x}{g:02x}{b:02x}")
    }

    /// ColorIndexStruct (text): index 0xFE = RGB, else scheme index.
    fn text_color(&self, c: u32) -> String {
        let idx = (c >> 24) & 0xFF;
        if idx == 0xFE {
            format!("#{:02x}{:02x}{:02x}", c & 0xFF, (c >> 8) & 0xFF, (c >> 16) & 0xFF)
        } else {
            self.scheme.get(idx as usize).cloned().unwrap_or_else(|| "#000000".into())
        }
    }

    fn blip_media(&mut self, pib: u32) -> Option<String> {
        let i = (pib as usize).checked_sub(1)?;
        if let Some(Some(id)) = self.blips.get(i) {
            return Some(id.clone());
        }
        let &(_bt, off) = self.bse.get(i)?;
        let h = rh(&self.pictures, off as usize)?;
        let body = self.pictures.get(off as usize + 8..(off as usize + 8 + h.len as usize).min(self.pictures.len()))?;
        let two = |a: u16| h.inst == a + 1;
        let (mime, data): (&str, Vec<u8>) = match h.ty {
            0xF01D | 0xF02A => ("image/jpeg", body.get(if two(0x46A) || two(0x6E2) { 33 } else { 17 }..)?.to_vec()),
            0xF01E => ("image/png", body.get(if two(0x6E0) { 33 } else { 17 }..)?.to_vec()),
            0xF029 => ("image/tiff", body.get(if two(0x6E4) { 33 } else { 17 }..)?.to_vec()),
            0xF01F => {
                // DIB → BMP file
                let dib = body.get(if two(0x7A8) { 33 } else { 17 }..)?;
                let hs = u32_at(dib, 0) as usize;
                let bits = u16_at(dib, 14) as usize;
                let clr = u32_at(dib, 32) as usize;
                let pal = if bits <= 8 { (if clr == 0 { 1 << bits } else { clr }) * 4 } else { 0 };
                let mut bmp = Vec::with_capacity(dib.len() + 14);
                bmp.extend_from_slice(b"BM");
                bmp.extend_from_slice(&((dib.len() + 14) as u32).to_le_bytes());
                bmp.extend_from_slice(&[0, 0, 0, 0]);
                bmp.extend_from_slice(&((14 + hs + pal) as u32).to_le_bytes());
                bmp.extend_from_slice(dib);
                ("image/bmp", bmp)
            }
            0xF01A | 0xF01B => {
                // metafile: uid(s) + 34-byte header + (compressed) data
                let st = if two(0x3D4) || two(0x216) { 32 } else { 16 };
                let hdr = body.get(st..st + 34)?;
                let compressed = hdr[32] == 0;
                let raw = body.get(st + 34..)?;
                let data = if compressed { miniz_oxide::inflate::decompress_to_vec_zlib(raw).ok()? } else { raw.to_vec() };
                if h.ty == 0xF01A {
                    ("image/x-emf", data)
                } else {
                    // placeable WMF header
                    let (l, t, r, b) = (i32_at(hdr, 4), i32_at(hdr, 8), i32_at(hdr, 12), i32_at(hdr, 16));
                    let mut w = vec![0xD7, 0xCD, 0xC6, 0x9A, 0, 0];
                    for v in [l, t, r, b] {
                        w.extend_from_slice(&(v as i16).to_le_bytes());
                    }
                    w.extend_from_slice(&1440u16.to_le_bytes());
                    w.extend_from_slice(&[0, 0, 0, 0]);
                    let mut x: u16 = 0;
                    for k in (0..20).step_by(2) {
                        x ^= u16_at(&w, k);
                    }
                    w.extend_from_slice(&x.to_le_bytes());
                    w.extend_from_slice(&data);
                    ("image/x-wmf", w)
                }
            }
            _ => return None,
        };
        let id = format!("m{}", self.media.len() + 1);
        let ext = crate::pptx::ext_for_mime(mime);
        self.media_meta.insert(id.clone(), json!({ "mime": mime, "name": format!("image{}.{ext}", self.media.len() + 1) }));
        self.media.push(MediaEntry { id: id.clone(), mime: mime.into(), data });
        if self.blips.len() <= i {
            self.blips.resize(i + 1, None);
        }
        self.blips[i] = Some(id.clone());
        Some(id)
    }

    /// Text + StyleTextPropAtom → paragraphs.
    fn paragraphs(&self, text: &str, style: Option<&[u8]>, default_size: f64, bulleted: bool) -> Vec<Value> {
        let chars: Vec<char> = text.chars().collect();
        let n = chars.len() + 1;
        // paragraph runs: (len, level, align, bullet, bulletChar)
        let mut pruns: Vec<(usize, u16, Option<u16>, Option<bool>, Option<char>, Option<i16>, Option<i16>, Option<i16>)> = Vec::new();
        let mut cruns: Vec<(usize, Option<u16>, Option<u16>, Option<u16>, Option<u32>, Option<i16>)> = Vec::new();
        if let Some(st) = style {
            let mut p = 0usize;
            let mut covered = 0usize;
            while covered < n && p + 6 <= st.len() {
                let count = u32_at(st, p) as usize;
                let level = u16_at(st, p + 4);
                let masks = u32_at(st, p + 6);
                p += 10;
                let bit = |b: u32| masks & (1 << b) != 0;
                let (mut align, mut has_bullet, mut bchar, mut ls, mut sb, mut sa) = (None, None, None, None, None, None);
                if masks & 0xF != 0 {
                    let flags = u16_at(st, p);
                    if bit(0) {
                        has_bullet = Some(flags & 1 != 0);
                    }
                    p += 2;
                }
                if bit(7) {
                    bchar = char::from_u32(u16_at(st, p) as u32);
                    p += 2;
                }
                if bit(4) {
                    p += 2;
                }
                if bit(6) {
                    p += 2;
                }
                if bit(5) {
                    p += 4;
                }
                if bit(11) {
                    align = Some(u16_at(st, p));
                    p += 2;
                }
                if bit(12) {
                    ls = Some(i16_at(st, p));
                    p += 2;
                }
                if bit(13) {
                    sb = Some(i16_at(st, p));
                    p += 2;
                }
                if bit(14) {
                    sa = Some(i16_at(st, p));
                    p += 2;
                }
                if bit(8) {
                    p += 2;
                }
                if bit(10) {
                    p += 2;
                }
                if bit(15) {
                    p += 2;
                }
                if bit(20) {
                    let cnt = u16_at(st, p) as usize;
                    p += 2 + cnt * 4;
                }
                if bit(16) {
                    p += 2;
                }
                if masks & (7 << 17) != 0 {
                    p += 2;
                }
                if bit(21) {
                    p += 2;
                }
                pruns.push((count, level, align, has_bullet, bchar, ls, sb, sa));
                covered += count.max(1);
            }
            let mut covered = 0usize;
            while covered < n && p + 4 <= st.len() {
                let count = u32_at(st, p) as usize;
                let masks = u32_at(st, p + 4);
                p += 8;
                let bit = |b: u32| masks & (1 << b) != 0;
                let (mut fstyle, mut font, mut size, mut color, mut pos) = (None, None, None, None, None);
                if masks & 0xFFFF != 0 {
                    fstyle = Some(u16_at(st, p));
                    p += 2;
                }
                if bit(16) {
                    font = Some(u16_at(st, p));
                    p += 2;
                }
                if bit(21) {
                    p += 2;
                }
                if bit(22) {
                    p += 2;
                }
                if bit(23) {
                    p += 2;
                }
                if bit(17) {
                    size = Some(u16_at(st, p));
                    p += 2;
                }
                if bit(18) {
                    color = Some(u32_at(st, p));
                    p += 4;
                }
                if bit(19) {
                    pos = Some(i16_at(st, p));
                    p += 2;
                }
                if bit(20) {
                    p += 4;
                }
                if bit(24) {
                    p += 2;
                }
                if bit(25) {
                    p += 2;
                }
                if bit(26) {
                    p += 4;
                }
                cruns.push((count, fstyle, font, size, color, pos));
                covered += count.max(1);
            }
        }
        // per-character formatting lookup
        let cfmt = |i: usize| {
            let mut acc = 0;
            for r in &cruns {
                acc += r.0;
                if i < acc {
                    return Some(*r);
                }
            }
            None
        };
        let mut paras = Vec::new();
        let mut start = 0usize;
        let mut para_idx_char = 0usize;
        let lines: Vec<&[char]> = chars.split(|c| *c == '\r').collect();
        for line in lines {
            let pr = {
                let mut acc = 0;
                let mut found = None;
                for r in &pruns {
                    acc += r.0;
                    if para_idx_char < acc {
                        found = Some(*r);
                        break;
                    }
                }
                found
            };
            let mut runs: Vec<Value> = Vec::new();
            for (k, ch) in line.iter().enumerate() {
                let ch = if *ch == '\u{000B}' { '\n' } else { *ch };
                let f = cfmt(start + k);
                let mut r = json!({ "text": ch.to_string(), "size": default_size });
                if let Some((_, fs, font, size, color, pos)) = f {
                    if let Some(fs) = fs {
                        if fs & 1 != 0 {
                            r["b"] = json!(true);
                        }
                        if fs & 2 != 0 {
                            r["i"] = json!(true);
                        }
                        if fs & 4 != 0 {
                            r["u"] = json!(true);
                        }
                    }
                    if let Some(fi) = font.and_then(|i| self.fonts.get(i as usize)) {
                        r["font"] = json!(fi);
                    }
                    if let Some(sz) = size {
                        r["size"] = json!(sz);
                    }
                    if let Some(c) = color {
                        r["color"] = json!(self.text_color(c));
                    }
                    match pos {
                        Some(p) if p > 0 => r["baseline"] = json!("super"),
                        Some(p) if p < 0 => r["baseline"] = json!("sub"),
                        _ => {}
                    }
                }
                let same = runs.last().map(|prev| {
                    let mut a = prev.clone();
                    let mut b_ = r.clone();
                    a.as_object_mut().map(|o| o.remove("text"));
                    b_.as_object_mut().map(|o| o.remove("text"));
                    a == b_
                });
                if same == Some(true) {
                    let last = runs.last_mut().unwrap();
                    let t = format!("{}{}", last["text"].as_str().unwrap_or(""), ch);
                    last["text"] = json!(t);
                } else {
                    runs.push(r);
                }
            }
            if runs.is_empty() {
                runs.push(json!({ "text": "", "size": cfmt(start).and_then(|f| f.3).map(|s| s as f64).unwrap_or(default_size) }));
            }
            let (level, align, bullet, bchar, ls, sb, sa) = pr.map(|r| (r.1, r.2, r.3, r.4, r.5, r.6, r.7)).unwrap_or((0, None, None, None, None, None, None));
            let has_b = bullet.unwrap_or(bulleted);
            let align = match align {
                Some(1) => "center",
                Some(2) => "right",
                Some(3) => "justify",
                _ => "left",
            };
            let lh = match ls {
                Some(v) if v > 0 => (v as f64 / 100.0 * 1.2 * 100.0).round() / 100.0,
                _ => 1.2,
            };
            let pts = |v: Option<i16>| match v {
                Some(v) if v < 0 => (-v as f64) / 8.0,
                Some(v) if v > 0 => v as f64 / 100.0 * default_size,
                _ => 0.0,
            };
            paras.push(json!({
                "align": align, "level": level.min(8), "lineHeight": lh, "spaceBefore": pts(sb), "spaceAfter": pts(sa),
                "bullet": if has_b { json!({ "type": "char", "char": bchar.filter(|c| !c.is_control()).map(|c| c.to_string()).unwrap_or("•".into()) }) } else { Value::Null },
                "runs": runs
            }));
            start += line.len() + 1;
            para_idx_char += line.len() + 1;
        }
        paras
    }

    fn text_body(&self, paras: Vec<Value>, valign: &str) -> Value {
        json!({ "paragraphs": paras, "vAlign": valign, "inset": { "l": 9.6, "t": 4.8, "r": 9.6, "b": 4.8 }, "autofit": "none", "wrap": true, "columns": 1 })
    }

    /// Text atoms inside a container (ClientTextbox): (text, style).
    fn text_of(b: &[u8]) -> Option<(String, Option<Vec<u8>>)> {
        let mut text = None;
        let mut style = None;
        for (h, body) in records(b) {
            match h.ty {
                RT_TEXT_CHARS => {
                    let u: Vec<u16> = (0..body.len() / 2).map(|i| u16_at(body, i * 2)).collect();
                    text = Some(String::from_utf16_lossy(&u));
                }
                RT_TEXT_BYTES => text = Some(body.iter().map(|&c| c as char).collect()),
                RT_STYLE_TEXT_PROP => style = Some(body.to_vec()),
                _ => {}
            }
        }
        text.map(|t| (t, style))
    }

    #[allow(clippy::too_many_arguments)]
    fn shape(&mut self, sp: &[u8], space: Space, slide_texts: &[(String, Option<Vec<u8>>)], out: &mut Vec<Value>, bg: &mut Option<Value>, notes: &mut String, is_notes: bool) {
        let recs = records(sp);
        let Some((fh, fsp)) = recs.iter().find(|(h, _)| h.ty == OA_FSP).map(|(h, b)| (*h, *b)) else { return };
        let flags = u32_at(fsp, 4);
        if flags & 0x8 != 0 {
            return; // deleted
        }
        let opt = recs.iter().find(|(h, _)| h.ty == OA_FOPT).map(|(h, b)| parse_opt(b, h.inst)).unwrap_or_default();
        let prop = |id: u16| opt.props.get(&id).copied();
        if flags & 0x400 != 0 {
            // background shape
            if let Some(c) = prop(0x0181) {
                *bg = Some(json!({ "type": "solid", "color": self.color(c) }));
            }
            return;
        }
        // anchor
        let anchor = recs.iter().find(|(h, _)| h.ty == OA_CLIENT_ANCHOR || h.ty == OA_CHILD_ANCHOR).map(|(h, b)| (*h, *b));
        let (x, y, w, h) = match anchor {
            Some((ah, b)) if ah.ty == OA_CHILD_ANCHOR && b.len() >= 16 => {
                let (l, t, r, bo) = (i32_at(b, 0) as f64, i32_at(b, 4) as f64, i32_at(b, 8) as f64, i32_at(b, 12) as f64);
                (space.ax * l + space.bx, space.ay * t + space.by, space.ax * (r - l), space.ay * (bo - t))
            }
            Some((_, b)) if b.len() >= 16 => {
                let (t, l, r, bo) = (i32_at(b, 0) as f64, i32_at(b, 4) as f64, i32_at(b, 8) as f64, i32_at(b, 12) as f64);
                (l / 6.0, t / 6.0, (r - l) / 6.0, (bo - t) / 6.0)
            }
            Some((_, b)) if b.len() >= 8 => {
                let (t, l, r, bo) = (i16_at(b, 0) as f64, i16_at(b, 2) as f64, i16_at(b, 4) as f64, i16_at(b, 6) as f64);
                (l / 6.0, t / 6.0, (r - l) / 6.0, (bo - t) / 6.0)
            }
            _ => return,
        };
        let r2 = |v: f64| (v * 100.0).round() / 100.0;
        let rot = prop(0x0004).map(|v| (v as i32) as f64 / 65536.0).unwrap_or(0.0);
        // placeholder
        let ph_id = recs
            .iter()
            .find(|(h, _)| h.ty == OA_CLIENT_DATA)
            .and_then(|(_, b)| find(b, RT_PLACEHOLDER))
            .map(|(_, b)| b.get(4).copied().unwrap_or(0));
        // text: ClientTextbox, or a reference into the SlideListWithText texts
        let mut text: Option<(String, Option<Vec<u8>>)> = None;
        if let Some((_, tb)) = recs.iter().find(|(h, _)| h.ty == OA_CLIENT_TEXTBOX) {
            text = Self::text_of(tb);
            if text.is_none() {
                if let Some((_, r)) = find(tb, RT_OUTLINE_TEXT_REF) {
                    text = slide_texts.get(u32_at(r, 0) as usize).cloned();
                }
            }
        }
        let spt = fh.inst;
        if is_notes {
            if matches!(ph_id, Some(6) | Some(12)) {
                if let Some((t, _)) = &text {
                    *notes = t.replace(['\r', '\u{000B}'], "\n").trim_end().to_string();
                }
            }
            return;
        }
        let role = match ph_id {
            Some(1) | Some(13) | Some(3) | Some(15) | Some(17) => Some("title"),
            Some(4) | Some(16) => Some("subtitle"),
            Some(2) | Some(14) | Some(18) | Some(19) => Some("body"),
            Some(7) => Some("date"),
            Some(8) => Some("number"),
            Some(9) => Some("footer"),
            Some(26) => Some("picture"),
            _ => None,
        };
        let default_size = match role {
            Some("title") => 44.0,
            Some("subtitle") => 32.0,
            Some("body") => 28.0,
            Some("date") | Some("number") | Some("footer") => 14.0,
            _ => 18.0,
        };
        let name = opt.complex.get(&0x0380).map(|b| {
            let u: Vec<u16> = (0..b.len() / 2).map(|i| u16_at(b, i * 2)).take_while(|c| *c != 0).collect();
            String::from_utf16_lossy(&u)
        });
        let id = self.id("e");
        // package limits: animations target shapes by their shape id
        self.spids.insert(u32_at(fsp, 0), id.clone());
        if let Some(ai) = recs.iter().find(|(h, _)| h.ty == OA_CLIENT_DATA).and_then(|(_, cd)| find(cd, 0x1014)).and_then(|(_, ac)| find(ac, 0x0FF1)) {
            self.legacy_anims.push((u32_at(fsp, 0), ai.1.to_vec()));
        }
        let mut el = json!({
            "id": id, "name": name.unwrap_or_default(), "x": r2(x), "y": r2(y), "w": r2(w.max(0.0)), "h": r2(h.max(0.0)),
            "rot": r2(rot.rem_euclid(360.0)), "flipH": flags & 0x40 != 0, "flipV": flags & 0x80 != 0,
            "opacity": 1, "locked": false, "hidden": prop(0x03BF).map(|v| v & 0x2 != 0 && v & 0x20000 != 0).unwrap_or(false)
        });
        let fill_on = prop(0x01BF).map(|v| if v & 0x100000 != 0 { v & 0x10 != 0 } else { true }).unwrap_or(true);
        let line_on = prop(0x01FF).map(|v| if v & 0x80000 != 0 { v & 0x8 != 0 } else { true }).unwrap_or(true);
        let fill = if fill_on && prop(0x0181).is_some() {
            let mut c = self.color(prop(0x0181).unwrap_or(0xFFFFFF));
            if let Some(o) = prop(0x0182).filter(|o| *o < 65536) {
                c = format!("{c}{:02x}", ((o as f64 / 65536.0) * 255.0).round() as u8);
            }
            json!({ "type": "solid", "color": c })
        } else if fill_on && prop(0x0180).is_none() && ph_id.is_none() && spt != 202 && spt != 75 {
            json!({ "type": "solid", "color": "#ffffff" })
        } else {
            json!({ "type": "none" })
        };
        let line = if line_on && (prop(0x01C0).is_some() || (ph_id.is_none() && spt != 202 && spt != 75)) {
            json!({ "color": self.color(prop(0x01C0).unwrap_or(0)), "width": r2(prop(0x01CB).unwrap_or(9525) as f64 / 9525.0), "dash": if prop(0x01CE).unwrap_or(0) > 0 { "dash" } else { "solid" }, "head": if prop(0x01D0).unwrap_or(0) > 0 { "triangle" } else { "none" }, "tail": if prop(0x01D1).unwrap_or(0) > 0 { "triangle" } else { "none" } })
        } else {
            json!({ "color": "#000000", "width": 0, "dash": "solid", "head": "none", "tail": "none" })
        };
        let pib = prop(0x0104);
        if let Some(pib) = pib.filter(|_| spt == 75 || prop(0x0104).is_some() && fill_on && spt == 75) {
            el["type"] = json!("image");
            el["media"] = self.blip_media(pib).map(Value::String).unwrap_or(Value::Null);
            let crop = |id: u16| prop(id).map(|v| ((v as i32) as f64 / 65536.0 * 1000.0).round() / 1000.0).unwrap_or(0.0);
            el["crop"] = json!({ "t": crop(0x0100), "b": crop(0x0101), "l": crop(0x0102), "r": crop(0x0103) });
            el["filters"] = json!({});
            el["radius"] = json!(0);
            el["mask"] = Value::Null;
            el["line"] = if line_on && prop(0x01C0).is_some() { line } else { json!({ "color": "#000000", "width": 0, "dash": "solid" }) };
            if role == Some("picture") {
                el["placeholder"] = json!("picture");
            }
            out.push(el);
            return;
        }
        if spt == 20 || spt == 32 || (33..=40).contains(&spt) {
            el["type"] = json!("line");
            el["line"] = if fd_w(&line) > 0.0 { line } else { json!({ "color": "#000000", "width": 1, "dash": "solid", "head": "none", "tail": "none" }) };
            el["connector"] = Value::Null;
            out.push(el);
            return;
        }
        // freeform geometry (pVertices / pSegmentInfo in the geo box)
        if spt == 0 {
            if let Some(path) = freeform_path(&opt) {
                el["type"] = json!("freeform");
                el["path"] = json!(path.0);
                el["closed"] = json!(path.1);
                el["fill"] = fill;
                el["line"] = line;
                out.push(el);
                return;
            }
        }
        let paras = text.as_ref().map(|(t, st)| self.paragraphs(t, st.as_deref(), default_size, role == Some("body")));
        let is_text = spt == 202 || (ph_id.is_some() && spt == 1 && fill["type"] == "none");
        if is_text {
            el["type"] = json!("text");
            el["fill"] = fill;
            el["line"] = line;
            el["text"] = self.text_body(paras.unwrap_or_else(|| vec![json!({ "align": "left", "level": 0, "bullet": null, "lineHeight": 1.2, "spaceBefore": 0, "spaceAfter": 0, "runs": [{ "text": "", "size": default_size }] })]), if role == Some("title") { "middle" } else { "top" });
        } else {
            el["type"] = json!("shape");
            el["shape"] = json!(shape_name(spt));
            el["adj"] = Value::Null;
            el["fill"] = fill;
            el["line"] = line;
            el["text"] = paras.map(|p| self.text_body(p, "middle")).unwrap_or(Value::Null);
        }
        if let Some(r) = role {
            el["placeholder"] = json!(r);
        }
        // hyperlink on the shape (InteractiveInfo in ClientData)
        if let Some((_, cd)) = recs.iter().find(|(h, _)| h.ty == OA_CLIENT_DATA) {
            if let Some((_, ii)) = find_deep(cd, RT_INTERACTIVE, 0) {
                if let Some((_, atom)) = records(ii).into_iter().next() {
                    let link_id = u32_at(atom, 4);
                    if let Some(url) = self.links.get(&link_id) {
                        el["link"] = json!({ "kind": "url", "url": url });
                    }
                }
            }
        }
        out.push(el);
    }

    fn group(&mut self, gr: &[u8], space: Space, texts: &[(String, Option<Vec<u8>>)], out: &mut Vec<Value>, bg: &mut Option<Value>, notes: &mut String, is_notes: bool, top: bool) {
        let recs = records(gr);
        let mut first = true;
        let mut child_space = space;
        let mut kids = Vec::new();
        let mut gx = None;
        for (h, b) in recs {
            match h.ty {
                OA_SP if first => {
                    // the group's own shape: FSPGR (child coordinate space) + anchor
                    first = false;
                    let sub = records(b);
                    let fspgr = sub.iter().find(|(h, _)| h.ty == OA_FSPGR).map(|(_, b)| *b);
                    let anc = sub.iter().find(|(h, _)| h.ty == OA_CLIENT_ANCHOR || h.ty == OA_CHILD_ANCHOR).map(|(h, b)| (*h, *b));
                    if let (Some(g), Some((ah, a)), false) = (fspgr, anc, top) {
                        let (cl, ct, cr, cb) = (i32_at(g, 0) as f64, i32_at(g, 4) as f64, i32_at(g, 8) as f64, i32_at(g, 12) as f64);
                        let (x, y, w, hh) = if ah.ty == OA_CHILD_ANCHOR {
                            let (l, t, r, bo) = (i32_at(a, 0) as f64, i32_at(a, 4) as f64, i32_at(a, 8) as f64, i32_at(a, 12) as f64);
                            (space.ax * l + space.bx, space.ay * t + space.by, space.ax * (r - l), space.ay * (bo - t))
                        } else if a.len() >= 16 {
                            let (t, l, r, bo) = (i32_at(a, 0) as f64, i32_at(a, 4) as f64, i32_at(a, 8) as f64, i32_at(a, 12) as f64);
                            (l / 6.0, t / 6.0, (r - l) / 6.0, (bo - t) / 6.0)
                        } else {
                            let (t, l, r, bo) = (i16_at(a, 0) as f64, i16_at(a, 2) as f64, i16_at(a, 4) as f64, i16_at(a, 6) as f64);
                            (l / 6.0, t / 6.0, (r - l) / 6.0, (bo - t) / 6.0)
                        };
                        let kx = if cr - cl != 0.0 { w / (cr - cl) } else { 1.0 };
                        let ky = if cb - ct != 0.0 { hh / (cb - ct) } else { 1.0 };
                        child_space = Space { ax: kx, bx: x - cl * kx, ay: ky, by: y - ct * ky };
                        gx = Some((x, y, w, hh));
                    }
                }
                OA_SP => self.shape(b, child_space, texts, &mut kids, bg, notes, is_notes),
                OA_SPGR => self.group(b, child_space, texts, &mut kids, bg, notes, is_notes, false),
                _ => {}
            }
        }
        match gx {
            Some((x, y, w, h)) if !kids.is_empty() => {
                let id = self.id("e");
                out.push(json!({ "id": id, "type": "group", "name": "", "x": x, "y": y, "w": w, "h": h, "rot": 0, "flipH": false, "flipV": false, "opacity": 1, "locked": false, "hidden": false, "children": kids }));
            }
            _ => out.extend(kids),
        }
    }

    /// Elements, background and notes text of a slide / notes container.
    fn drawing(&mut self, cont: &[u8], texts: &[(String, Option<Vec<u8>>)], is_notes: bool) -> (Vec<Value>, Option<Value>, String) {
        let mut els = Vec::new();
        let mut bg = None;
        let mut notes = String::new();
        if let Some((_, ppd)) = find(cont, RT_PPDRAWING) {
            if let Some((_, dg)) = find(ppd, 0xF002) {
                for (h, b) in records(dg) {
                    match h.ty {
                        OA_SPGR => self.group(b, Space { ax: 1.0 / 6.0, bx: 0.0, ay: 1.0 / 6.0, by: 0.0 }, texts, &mut els, &mut bg, &mut notes, is_notes, true),
                        OA_SP => self.shape(b, Space { ax: 1.0 / 6.0, bx: 0.0, ay: 1.0 / 6.0, by: 0.0 }, texts, &mut els, &mut bg, &mut notes, is_notes),
                        _ => {}
                    }
                }
            }
        }
        (els, bg, notes)
    }
}

/// IMsoArray of points + segment info → SVG path in a 0..1000 box, closed?
fn freeform_path(opt: &Opt) -> Option<(String, bool)> {
    let v = opt.complex.get(&0x0145)?;
    let n = u16_at(v, 0) as usize;
    let cb = u16_at(v, 4);
    let size = if cb == 0xFFF0 { 4 } else { cb as usize };
    let pt = |i: usize| -> (f64, f64) {
        let o = 6 + i * size;
        if size == 4 { (i16_at(v, o) as f64, i16_at(v, o + 2) as f64) } else { (i32_at(v, o) as f64, i32_at(v, o + 4) as f64) }
    };
    let gl = opt.props.get(&0x0140).copied().unwrap_or(0) as i32 as f64;
    let gt = opt.props.get(&0x0141).copied().unwrap_or(0) as i32 as f64;
    let gr = opt.props.get(&0x0142).copied().unwrap_or(21600) as i32 as f64;
    let gb = opt.props.get(&0x0143).copied().unwrap_or(21600) as i32 as f64;
    let (kw, kh) = (1000.0 / (gr - gl).max(1.0), 1000.0 / (gb - gt).max(1.0));
    let f = |p: (f64, f64)| format!("{} {}", ((p.0 - gl) * kw).round(), ((p.1 - gt) * kh).round());
    let mut d = String::new();
    let mut closed = false;
    let mut k = 0usize;
    match opt.complex.get(&0x0146) {
        Some(seg) if seg.len() >= 6 => {
            let ns = u16_at(seg, 0) as usize;
            for i in 0..ns {
                let s_ = u16_at(seg, 6 + i * 2);
                let (ty, cnt) = (s_ >> 13, (s_ & 0x1FFF).max(1) as usize);
                match ty {
                    0 => {
                        for _ in 0..cnt {
                            if k < n {
                                d.push_str(&format!("L{} ", f(pt(k))));
                                k += 1;
                            }
                        }
                    }
                    1 => {
                        for _ in 0..cnt {
                            if k + 2 < n + 0 && k + 2 <= n - 1 {
                                d.push_str(&format!("C{} {} {} ", f(pt(k)), f(pt(k + 1)), f(pt(k + 2))));
                                k += 3;
                            }
                        }
                    }
                    2 => {
                        if k < n {
                            d.push_str(&format!("M{} ", f(pt(k))));
                            k += 1;
                        }
                    }
                    3 => {
                        d.push_str("Z ");
                        closed = true;
                    }
                    4 => break,
                    _ => {}
                }
            }
        }
        _ => {
            for i in 0..n {
                d.push_str(&format!("{}{} ", if i == 0 { "M" } else { "L" }, f(pt(i))));
            }
        }
    }
    if n == 0 || d.is_empty() {
        return None;
    }
    if !d.starts_with('M') {
        d = format!("M{} {d}", f(pt(0)));
    }
    Some((d.trim().to_string(), closed))
}

fn fd_w(l: &Value) -> f64 {
    l.get("width").and_then(|v| v.as_f64()).unwrap_or(0.0)
}

pub fn import(data: &[u8]) -> Result<Bundle, String> {
    let c = cfb::read(data)?;
    let doc = c.get("PowerPoint Document").ok_or("not a PowerPoint 97-2003 presentation")?.to_vec();
    let cu = c.get("Current User").unwrap_or(&[]);
    if cu.len() >= 16 && u32_at(cu, 12) == 0xF3D1C4DF {
        return Err("this PowerPoint 97-2003 file is password protected (RC4); save it as .pptx in PowerPoint first".into());
    }
    let mut im = Im {
        doc,
        persist: HashMap::new(),
        fonts: Vec::new(),
        scheme: ["#ffffff".into(), "#000000".into(), "#808080".into(), "#000000".into(), "#bbe0e3".into(), "#333399".into(), "#009999".into(), "#99cc00".into()],
        blips: Vec::new(),
        media: Vec::new(),
        media_meta: Map::new(),
        counter: 0,
        pictures: c.get("Pictures").map(|p| p.to_vec()).unwrap_or_default(),
        bse: Vec::new(),
        links: HashMap::new(),
        spids: HashMap::new(),
        legacy_anims: Vec::new(),
    };
    // user edits → persist directory (older edits first, newer override)
    let mut edit_off = if cu.len() >= 20 { u32_at(cu, 16) } else { 0 };
    let mut edits = Vec::new();
    let mut guard = 0;
    let mut doc_ref = 1u32;
    while guard < 1000 {
        guard += 1;
        let Some((h, ue)) = im.rec_at(edit_off) else { break };
        if h.ty != RT_USER_EDIT {
            break;
        }
        if edits.is_empty() {
            doc_ref = u32_at(ue, 16);
        }
        edits.push(u32_at(ue, 12));
        let last = u32_at(ue, 8);
        if last == 0 || last == edit_off {
            break;
        }
        edit_off = last;
    }
    if edits.is_empty() {
        // no Current User: scan for the last UserEditAtom
        let mut p = 0;
        while let Some(h) = rh(&im.doc, p) {
            if h.ty == RT_USER_EDIT {
                doc_ref = u32_at(&im.doc, p + 8 + 16);
                edits.push(u32_at(&im.doc, p + 8 + 12));
            }
            p += 8 + h.len as usize;
        }
        edits.reverse();
    }
    for off in edits.iter().rev() {
        let Some((h, d)) = im.rec_at(*off) else { continue };
        if h.ty != RT_PERSIST_DIR {
            continue;
        }
        let d = d.to_vec();
        let mut p = 0;
        while p + 4 <= d.len() {
            let v = u32_at(&d, p);
            let (start, n) = (v & 0xFFFFF, v >> 20);
            p += 4;
            for k in 0..n {
                im.persist.insert(start + k, u32_at(&d, p));
                p += 4;
            }
        }
    }
    let (dh, dbody) = im.persist_obj(doc_ref).map(|(h, b)| (h, b.to_vec())).ok_or("document container not found")?;
    if dh.ty != RT_DOCUMENT {
        return Err("damaged PowerPoint 97-2003 file (no document container)".into());
    }
    let (mut sw, mut sh) = (1280.0, 720.0);
    if let Some((_, da)) = find(&dbody, RT_DOCUMENT_ATOM) {
        sw = (i32_at(da, 0) as f64 / 6.0).round().max(96.0);
        sh = (i32_at(da, 4) as f64 / 6.0).round().max(96.0);
    }
    // fonts
    if let Some((_, env)) = find(&dbody, 0x03F2) {
        if let Some((_, fc)) = find(env, 0x07D5) {
            for (h, b) in records(fc) {
                if h.ty == RT_FONT_ENTITY {
                    let u: Vec<u16> = (0..32).map(|i| u16_at(b, i * 2)).take_while(|c| *c != 0).collect();
                    im.fonts.push(String::from_utf16_lossy(&u));
                }
            }
        }
    }
    // hyperlinks (ExObjList → ExHyperlinkContainer: atom + friendly name + target)
    if let Some((_, eol)) = find(&dbody, 0x0409) {
        for (h, b) in records(eol) {
            if h.ty == RT_EXHYPERLINK {
                let recs = records(b);
                let id = recs.iter().find(|(h, _)| h.ty == 0x0FD3).map(|(_, a)| u32_at(a, 0));
                let strs: Vec<String> = recs.iter().filter(|(h, _)| h.ty == RT_CSTRING).map(|(_, s)| String::from_utf16_lossy(&(0..s.len() / 2).map(|i| u16_at(s, i * 2)).collect::<Vec<_>>())).collect();
                if let (Some(id), Some(t)) = (id, strs.iter().find(|s| s.contains("://") || s.starts_with("mailto:")).or(strs.get(1))) {
                    im.links.insert(id, t.clone());
                }
            }
        }
    }
    // BLIP store
    if let Some((_, store)) = find_deep(&dbody, 0xF001, 0) {
        for (h, b) in records(store) {
            if h.ty == OA_BSE {
                im.bse.push((b.first().copied().unwrap_or(0), u32_at(b, 28)));
            }
        }
    }
    // color scheme of the main master
    let lists: Vec<(Rh, Vec<u8>)> = records(&dbody).into_iter().filter(|(h, _)| h.ty == RT_SLW_TEXT).map(|(h, b)| (h, b.to_vec())).collect();
    let persists_of = |b: &[u8]| -> Vec<(u32, u32, Vec<(String, Option<Vec<u8>>)>)> {
        // (persistIdRef, slideId, texts)
        let mut out: Vec<(u32, u32, Vec<(String, Option<Vec<u8>>)>)> = Vec::new();
        let recs = records(b);
        let mut i = 0;
        while i < recs.len() {
            let (h, body) = recs[i];
            if h.ty == RT_SLIDE_PERSIST {
                out.push((u32_at(body, 0), u32_at(body, 12), Vec::new()));
            } else if h.ty == RT_TEXT_HEADER {
                let mut text = None;
                let mut style = None;
                let mut j = i + 1;
                while j < recs.len() && !matches!(recs[j].0.ty, RT_TEXT_HEADER | RT_SLIDE_PERSIST) {
                    match recs[j].0.ty {
                        RT_TEXT_CHARS => text = Some(String::from_utf16_lossy(&(0..recs[j].1.len() / 2).map(|k| u16_at(recs[j].1, k * 2)).collect::<Vec<_>>())),
                        RT_TEXT_BYTES => text = Some(recs[j].1.iter().map(|&c| c as char).collect()),
                        RT_STYLE_TEXT_PROP => style = Some(recs[j].1.to_vec()),
                        _ => {}
                    }
                    j += 1;
                }
                if let Some(last) = out.last_mut() {
                    last.2.push((text.unwrap_or_default(), style));
                }
                i = j;
                continue;
            }
            i += 1;
        }
        out
    };
    let masters = lists.iter().find(|(h, _)| h.inst == 1).map(|(_, b)| persists_of(b)).unwrap_or_default();
    if let Some((_, m)) = masters.first().and_then(|(r, _, _)| im.persist_obj(*r)).map(|(h, b)| (h, b.to_vec())) {
        if let Some((_, cs)) = find(&m, RT_COLOR_SCHEME) {
            for k in 0..8 {
                let v = u32_at(cs, k * 4);
                im.scheme[k] = format!("#{:02x}{:02x}{:02x}", v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF);
            }
        }
    }
    let master_bg = masters.first().and_then(|(r, _, _)| im.persist_obj(*r)).map(|(_, b)| b.to_vec()).and_then(|m| im.drawing(&m, &[], false).1);
    // notes by slideId
    let notes_list = lists.iter().find(|(h, _)| h.inst == 2).map(|(_, b)| persists_of(b)).unwrap_or_default();
    let mut notes_by_id: HashMap<u32, u32> = HashMap::new();
    for (r, sid, _) in &notes_list {
        notes_by_id.insert(*sid, *r);
    }
    let slide_list = lists.iter().find(|(h, _)| h.inst == 0).map(|(_, b)| persists_of(b)).unwrap_or_default();
    let mut slides = Vec::new();
    for (pref, _sid, texts) in slide_list {
        let Some((h, body)) = im.persist_obj(pref).map(|(h, b)| (h, b.to_vec())) else { continue };
        if h.ty != RT_SLIDE {
            continue;
        }
        im.spids.clear();
        im.legacy_anims.clear();
        let (els, bg, _) = im.drawing(&body, &texts, false);
        // package limits: transition and animations
        let transition = find(&body, RT_SLIDE_SHOW_INFO).map(|(_, b)| crate::ppt_anim::transition_json(b)).unwrap_or_else(|| json!({ "effect": "none", "duration": 0.7, "direction": "left", "advance": { "onClick": true, "after": null } }));
        let animations = {
            let spids = im.spids.clone();
            let legacy = std::mem::take(&mut im.legacy_anims);
            let tags = find(&body, 0x1388).map(|(_, b)| b.to_vec());
            let mut n = 0u64;
            let base = im.counter;
            let a = crate::ppt_anim::animations(tags.as_deref(), &legacy, &|sp: &str| sp.parse::<u32>().ok().and_then(|k| spids.get(&k).cloned()), &mut || { n += 1; format!("ap{}_{n}", base) }, sw, sh);
            a
        };
        let mut notes = String::new();
        let mut hidden = false;
        let mut hide_master = false;
        if let Some((_, sa)) = find(&body, RT_SLIDE_ATOM) {
            let notes_id = u32_at(sa, 16);
            let flags = u16_at(sa, 20);
            hide_master = flags & 1 == 0;
            if let Some(nb) = notes_by_id.get(&notes_id).and_then(|r| im.persist_obj(*r)).filter(|(h, _)| h.ty == RT_NOTES).map(|(_, b)| b.to_vec()) {
                notes = im.drawing(&nb, &[], true).2;
            }
        }
        if let Some((_, ssi)) = find(&body, RT_SLIDE_SHOW_INFO) {
            hidden = u16_at(ssi, 10) & 0x4 != 0;
        }
        let _ = RT_TEXT_INTERACTIVE;
        let has_title = els.iter().any(|e| e.get("placeholder").and_then(|p| p.as_str()) == Some("title"));
        let has_body = els.iter().any(|e| e.get("placeholder").and_then(|p| p.as_str()) == Some("body"));
        let has_sub = els.iter().any(|e| e.get("placeholder").and_then(|p| p.as_str()) == Some("subtitle"));
        let layout = if has_title && has_body { "title-content" } else if has_title && has_sub { "title" } else if has_title { "title-only" } else { "blank" };
        // the slide number field is stored as '*'
        let num = (slides.len() + 1).to_string();
        let mut els = els;
        for e in els.iter_mut() {
            if e.get("placeholder").and_then(|p| p.as_str()) == Some("number") {
                if let Some(ps) = e.pointer_mut("/text/paragraphs").and_then(|p| p.as_array_mut()) {
                    for p in ps {
                        if let Some(rs) = p.get_mut("runs").and_then(|r| r.as_array_mut()) {
                            for r in rs {
                                if r["text"] == "*" {
                                    r["text"] = json!(num);
                                }
                            }
                        }
                    }
                }
            }
        }
        let id = im.id("s");
        slides.push(json!({
            "id": id, "layout": layout, "background": bg.unwrap_or(Value::Null), "hidden": hidden, "hideMaster": hide_master,
            "elements": els, "notes": notes, "transition": transition,
            "animations": animations, "comments": []
        }));
    }
    if slides.is_empty() {
        return Err("no slides were found in this PowerPoint 97-2003 file".into());
    }
    let ratio = sw / sh;
    let preset = if (ratio - 16.0 / 9.0).abs() < 0.01 { "16:9" } else if (ratio - 4.0 / 3.0).abs() < 0.01 { "4:3" } else if (ratio - 1.6).abs() < 0.01 { "16:10" } else { "custom" };
    let title = c
        .get("\u{5}SummaryInformation")
        .and_then(summary_title)
        .unwrap_or_default();
    let sch = im.scheme.clone();
    let font = im.fonts.first().cloned().unwrap_or_else(|| "Arial".into());
    let docv = json!({
        "format": "myspeech", "version": 1, "id": im.id("d"), "title": title, "author": "",
        "created": "2026-01-01T00:00:00.000Z", "modified": "2026-01-01T00:00:00.000Z",
        "size": { "w": sw, "h": sh, "preset": preset },
        "theme": { "id": "imported", "name": "PowerPoint 97-2003",
                   "colors": { "bg": sch[0], "text": sch[1], "title": sch[3], "accent1": sch[4], "accent2": sch[5], "accent3": sch[6], "accent4": sch[7], "accent5": "#5b9bd5", "accent6": "#70ad47", "link": sch[6] },
                   "fonts": { "heading": font, "body": font }, "background": master_bg.clone().unwrap_or(json!({ "type": "solid", "color": sch[0] })) },
        "master": { "background": master_bg.unwrap_or(Value::Null), "elements": [] },
        "sections": [], "slides": slides, "media": Value::Object(im.media_meta.clone()),
        "settings": { "loop": false, "kiosk": false, "showNotesFont": 18, "usePresenter": true }
    });
    Ok(Bundle { json: serde_json::to_string(&docv).map_err(|e| e.to_string())?, media: std::mem::take(&mut im.media) })
}

/// PIDSI_TITLE (2) from the SummaryInformation property set (VT_LPSTR, code page text).
fn summary_title(d: &[u8]) -> Option<String> {
    if d.len() < 48 {
        return None;
    }
    let off = u32_at(d, 44) as usize;
    let n = u32_at(d, off + 4) as usize;
    for i in 0..n.min(64) {
        let pid = u32_at(d, off + 8 + i * 8);
        let po = off + u32_at(d, off + 12 + i * 8) as usize;
        if pid == 2 && u32_at(d, po) == 30 {
            let len = u32_at(d, po + 4) as usize;
            let bytes = d.get(po + 8..po + 8 + len)?;
            let s: String = bytes.iter().take_while(|b| **b != 0).map(|&b| b as char).collect();
            return Some(s);
        }
    }
    None
}
