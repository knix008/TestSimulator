//! Package designfile: Binary .ppt writer (binary presentation format spec, binary drawing format spec drawings,
//! [MS-CFB] container). Writes the slides with their shapes (preset geometry, solid fills, lines,
//! text with bold / italic / underline / size / colour / font / alignment / bullets), pictures (PNG /
//! JPEG blips in the Pictures stream), solid slide backgrounds, hidden slides and speaker notes,
//! one main master with the theme's colour scheme and a notes master.
//!
//! Stream "PowerPoint Document": DocumentContainer (persist 1), MainMaster (2), notes master (3),
//! then slides and their notes pages, a PersistDirectoryAtom and the UserEditAtom; "Current User"
//! points at the UserEditAtom.
use crate::bundle::Bundle;
use crate::cfb;
use crate::json::*;
use serde_json::Value;

const RT_DOCUMENT: u16 = 0x03E8;
const RT_DOCUMENT_ATOM: u16 = 0x03E9;
const RT_END_DOCUMENT: u16 = 0x03EA;
const RT_SLIDE: u16 = 0x03EE;
const RT_SLIDE_ATOM: u16 = 0x03EF;
const RT_NOTES: u16 = 0x03F0;
const RT_NOTES_ATOM: u16 = 0x03F1;
const RT_ENVIRONMENT: u16 = 0x03F2;
const RT_SLIDE_PERSIST: u16 = 0x03F3;
const RT_MAIN_MASTER: u16 = 0x03F8;
const RT_SLIDE_SHOW_INFO: u16 = 0x03F9;
const RT_DRAWING_GROUP: u16 = 0x040B;
const RT_DRAWING: u16 = 0x040C;
const RT_COLOR_SCHEME: u16 = 0x07F0;
const RT_FONT_COLLECTION: u16 = 0x07D5;
const RT_TEXT_HEADER: u16 = 0x0F9F;
const RT_TEXT_CHARS: u16 = 0x0FA0;
const RT_STYLE_TEXT_PROP: u16 = 0x0FA1;
const RT_FONT_ENTITY: u16 = 0x0FB7;
const RT_SLW_TEXT: u16 = 0x0FF0;
const RT_USER_EDIT: u16 = 0x0FF5;
const RT_CURRENT_USER: u16 = 0x0FF6;
const RT_PERSIST_DIR: u16 = 0x1772;
const RT_PLACEHOLDER: u16 = 0x0BC3;

const OA_DGG_CONTAINER: u16 = 0xF000;
const OA_BSTORE: u16 = 0xF001;
const OA_DG_CONTAINER: u16 = 0xF002;
const OA_SPGR_CONTAINER: u16 = 0xF003;
const OA_SP_CONTAINER: u16 = 0xF004;
const OA_FDGG: u16 = 0xF006;
const OA_FBSE: u16 = 0xF007;
const OA_FDG: u16 = 0xF008;
const OA_FSPGR: u16 = 0xF009;
const OA_FSP: u16 = 0xF00A;
const OA_FOPT: u16 = 0xF00B;
const OA_CLIENT_TEXTBOX: u16 = 0xF00D;
const OA_CLIENT_ANCHOR: u16 = 0xF010;
const OA_CLIENT_DATA: u16 = 0xF011;

// Default records as current presentation programs write them (DocumentTextInfo defaults, drawing-group options,
// main-master text styles): (record type, recInstance, body hex).
const PP_DOC_TEXT: &[(u16, u16, &str)] = &[
    (0x0FD2, 3, "01000000"),
    (0x0FA4, 0, "8000400000000000"),
    (0x0FA5, 0, "000000082e00000002000000"),
    (0x0FA9, 0, "07000000020009040000"),
    (0x0FA3, 4, "0500fffd3f000000222000006400000000ff00006400000000000000000040020000000007000000ffffef0000000000ffff0000ffff120000000001000000050a0020012001020000004000ffff000500004002400200000000000500006003600300000000000500008004800400000000"),
];
const PP_DGG: &[(u16, u16, &str)] = &[
    (0xF00B, 6, "810104000008830100000008bf0110001000c00101000008ff0108000800010202000008"),
    (0xF11E, 4, "040000080100000802000008f7000010"),
];
const PP_MASTER_STYLES: &[(u16, u16, &str)] = &[
    (0x0FA3, 0, "0100fffd3f000000222000006400000000ff00005a00000000000000000040020000000007000000ffffef0000000000ffff0000ffff2c00000000030000"),
    (0x0FA3, 1, "0500fffd3f000300222000006400000000ff00005a00b0ff00009000000040020000000007000000ffffef0000000000ffff0000ffff1c0000000001000000050000b001200100000200180000050000d002400200000200140000050000f0036003000002001200000500001005800400000000"),
    (0x0FA3, 2, "0500fffd3f000000222000006400000000ff000064001e0000000000000040020000000007000000ffffef0000000000ffff0000ffff0c0000000001000000050a00d4012001020000004000ffff00050000d00240020000000000050000f003600300000000000500001005800400000000"),
    (0x0FA3, 4, "0500fffd3f000000222000006400000000ff00006400000000000000000040020000000007000000ffffef0000000000ffff0000ffff120000000001000000050a0020012001020000004000ffff000500004002400200000000000500006003600300000000000500008004800400000000"),
    (0x0FA3, 5, "05000000010900000200010000000000000001000109000002000100200100000000020001090000020001004002000000000300010900000200010060030000000004000109000002000100800400000000"),
    (0x0FA3, 6, "010000000000000000000000"),
    (0x0FA3, 7, "0500000000000000000002001800010000000000000002001400020000000000000002001200030000000000000002001000040000000000000002001000"),
    (0x0FA3, 8, "0500000000000000000002001400010000000000000002001200020000000000000002001000030000000000000002000e00040000000000000002000e00"),
];

/// Records from a (type, instance, hex) table.
fn pp_records(list: &[(u16, u16, &str)], ver: u16) -> Vec<Vec<u8>> {
    list.iter().map(|(ty, inst, hex)| rec(ver, *inst, *ty, &crate::open::hex_bytes(hex))).collect()
}

const MASTER_SLIDE_ID: u32 = 0x8000_0000;
const K: f64 = 6.0; // master units (576 dpi) per px (96 dpi)

/// One record: rh (recVer | recInstance << 4, type, length) + body.
fn rec(ver: u16, inst: u16, ty: u16, body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(8 + body.len());
    out.extend_from_slice(&((ver & 0xF) | (inst << 4)).to_le_bytes());
    out.extend_from_slice(&ty.to_le_bytes());
    out.extend_from_slice(&(body.len() as u32).to_le_bytes());
    out.extend_from_slice(body);
    out
}
fn container(ty: u16, inst: u16, parts: &[Vec<u8>]) -> Vec<u8> {
    rec(0xF, inst, ty, &parts.concat())
}
fn u16le(v: u16) -> [u8; 2] {
    v.to_le_bytes()
}
fn u32le(v: u32) -> [u8; 4] {
    v.to_le_bytes()
}
fn i32le(v: i32) -> [u8; 4] {
    v.to_le_bytes()
}

/// "#rrggbb" (or theme reference) → (r, g, b).
fn rgb_of(c: &str, theme: &Value) -> (u8, u8, u8) {
    let c = if let Some(k) = c.strip_prefix("theme:") { theme.pointer(&format!("/colors/{k}")).and_then(|v| v.as_str()).unwrap_or("#000000") } else { c };
    let h = c.trim_start_matches('#');
    let p = |i: usize| u8::from_str_radix(h.get(i..i + 2).unwrap_or("00"), 16).unwrap_or(0);
    (p(0), p(2), p(4))
}
/// OfficeArtCOLORREF (0x00BBGGRR).
fn colorref(c: &str, theme: &Value) -> u32 {
    let (r, g, b) = rgb_of(c, theme);
    u32::from(r) | (u32::from(g) << 8) | (u32::from(b) << 16)
}

/// MSOSPT shape type of an OOXML preset name.
pub fn spt_of(preset: &str) -> u16 {
    match preset {
        "rect" => 1,
        "roundRect" => 2,
        "ellipse" => 3,
        "diamond" => 4,
        "triangle" => 5,
        "rtTriangle" => 6,
        "parallelogram" => 7,
        "trapezoid" => 8,
        "hexagon" => 9,
        "octagon" => 10,
        "plus" => 11,
        "star5" => 12,
        "rightArrow" => 13,
        "homePlate" => 15,
        "cube" => 16,
        "plaque" => 21,
        "can" => 22,
        "donut" => 23,
        "chevron" => 55,
        "pentagon" => 56,
        "star8" => 58,
        "star16" => 59,
        "star32" => 60,
        "wedgeRectCallout" => 61,
        "wedgeRoundRectCallout" => 62,
        "wedgeEllipseCallout" => 63,
        "leftArrow" => 66,
        "downArrow" => 67,
        "upArrow" => 68,
        "leftRightArrow" => 69,
        "upDownArrow" => 70,
        "lightningBolt" => 73,
        "heart" => 74,
        "star24" => 92,
        "smileyFace" => 96,
        "cloudCallout" => 106,
        "flowChartProcess" => 109,
        "flowChartDecision" => 110,
        "flowChartDocument" => 114,
        "flowChartTerminator" => 116,
        "sun" => 183,
        "moon" => 184,
        "star4" => 187,
        _ => 1,
    }
}

struct Font {
    name: String,
}
#[derive(Default)]
struct Blip {
    png: bool,
    data: Vec<u8>,
    uid: [u8; 16],
}

struct W<'a> {
    theme: &'a Value,
    bundle: &'a Bundle,
    fonts: Vec<Font>,
    blips: Vec<Blip>,
    /// (drawing id, shapes, max spid)
    clusters: Vec<(u32, u32, u32)>,
    /// package limits: element id → shape id of the drawing written last (animation targets)
    spid_of: std::collections::HashMap<String, u32>,
}

impl<'a> W<'a> {
    fn font_ref(&mut self, f: &str) -> u16 {
        let name = f.split(',').next().unwrap_or("Arial").trim().trim_matches(|c| c == '"' || c == '\'').to_string();
        let name = if name.is_empty() || name.starts_with("theme:") {
            let k = if f == "theme:heading" { "heading" } else { "body" };
            sd(self.theme.get("fonts").unwrap_or(&Value::Null), k, "Arial").split(',').next().unwrap_or("Arial").trim().trim_matches(|c| c == '"' || c == '\'').to_string()
        } else {
            name
        };
        if let Some(i) = self.fonts.iter().position(|x| x.name.eq_ignore_ascii_case(&name)) {
            return i as u16;
        }
        self.fonts.push(Font { name });
        (self.fonts.len() - 1) as u16
    }
    fn blip_index(&mut self, media: &str) -> Option<u32> {
        let m = self.bundle.media(media)?;
        let png = m.mime.contains("png");
        if !png && !m.mime.contains("jpeg") && !m.mime.contains("jpg") {
            return None;
        }
        let mut uid = [0u8; 16];
        // a simple content hash as the blip UID (MD4 is not required by readers)
        let mut hsh: u64 = 0xcbf2_9ce4_8422_2325;
        for b in &m.data {
            hsh ^= u64::from(*b);
            hsh = hsh.wrapping_mul(0x100_0000_01b3);
        }
        uid[..8].copy_from_slice(&hsh.to_le_bytes());
        uid[8..].copy_from_slice(&(m.data.len() as u64).to_le_bytes());
        if let Some(i) = self.blips.iter().position(|b| b.uid == uid) {
            return Some(i as u32 + 1);
        }
        self.blips.push(Blip { png, data: m.data.clone(), uid });
        Some(self.blips.len() as u32)
    }

    /// TextHeader + TextChars + StyleTextProp of a TextBody (paragraphs separated by CR).
    fn text_records(&mut self, tb: &Value, text_type: u32, default_size: f64) -> Option<Vec<u8>> {
        let paras = arr(tb, "paragraphs");
        let mut chars: Vec<u16> = Vec::new();
        let mut pf: Vec<u8> = Vec::new();
        let mut cf: Vec<u8> = Vec::new();
        let mut any = false;
        let n = paras.len();
        for (pi, p) in paras.iter().enumerate() {
            let runs = arr(p, "runs");
            let mut plen = 0u32;
            for (ri, r) in runs.iter().enumerate() {
                let t: Vec<u16> = sd(r, "text", "").replace(['\r', '\n'], " ").encode_utf16().collect();
                if !t.is_empty() {
                    any = true;
                }
                let last_run = ri + 1 == runs.len();
                let mut count = t.len() as u32;
                if last_run {
                    count += 1; // the paragraph mark (or the final mark)
                }
                plen += t.len() as u32;
                chars.extend_from_slice(&t);
                if count == 0 {
                    continue;
                }
                // TextCFRun: count + TextCFException
                let mut masks = 0u32;
                let mut style = 0u16;
                if b(r, "b") {
                    style |= 1;
                }
                if b(r, "i") {
                    style |= 2;
                }
                if r.get("u").map(|v| v.as_bool().unwrap_or(v.is_string())).unwrap_or(false) {
                    style |= 4;
                }
                masks |= 0x7; // bold, italic, underline are given
                let font = sd(r, "font", "");
                let font_ref = self.font_ref(if font.is_empty() { "theme:body" } else { font });
                masks |= 0x1_0000;
                let size = f(r, "size").unwrap_or(default_size).clamp(1.0, 4000.0).round() as u16;
                masks |= 0x2_0000;
                let color = s(r, "color");
                if color.is_some() {
                    masks |= 0x4_0000;
                }
                cf.extend_from_slice(&u32le(count));
                cf.extend_from_slice(&u32le(masks));
                cf.extend_from_slice(&u16le(style));
                cf.extend_from_slice(&u16le(font_ref));
                cf.extend_from_slice(&u16le(size));
                if let Some(c) = color {
                    let (rr, gg, bb) = rgb_of(c, self.theme);
                    cf.extend_from_slice(&[rr, gg, bb, 0xFE]);
                }
            }
            if runs.is_empty() {
                cf.extend_from_slice(&u32le(1));
                cf.extend_from_slice(&u32le(0));
            }
            if pi + 1 < n {
                chars.push(0x0D);
            }
            // TextPFRun: count, indentLevel, TextPFException (bullet flags, char, alignment)
            let count = plen + 1;
            let level = f(p, "level").unwrap_or(0.0).clamp(0.0, 4.0) as u16;
            let bullet = p.get("bullet").filter(|v| v.is_object());
            let mut masks = 0x800u32 | 0x1; // alignment + hasBullet flag
            if bullet.is_some() {
                masks |= 0x80;
            }
            pf.extend_from_slice(&u32le(count));
            pf.extend_from_slice(&u16le(level));
            pf.extend_from_slice(&u32le(masks));
            pf.extend_from_slice(&u16le(if bullet.is_some() { 1 } else { 0 }));
            if let Some(bv) = bullet {
                let ch = sd(bv, "char", "•").encode_utf16().next().unwrap_or(0x2022);
                pf.extend_from_slice(&u16le(ch));
            }
            let align: u16 = match sd(p, "align", "left") {
                "center" => 1,
                "right" => 2,
                "justify" => 3,
                _ => 0,
            };
            pf.extend_from_slice(&u16le(align));
        }
        if !any && text_type != 2 {
            return None;
        }
        let mut chars_b = Vec::with_capacity(chars.len() * 2);
        for c in &chars {
            chars_b.extend_from_slice(&c.to_le_bytes());
        }
        let mut out = rec(0, 0, RT_TEXT_HEADER, &u32le(text_type));
        out.extend(rec(0, 0, RT_TEXT_CHARS, &chars_b));
        out.extend(rec(0, 0, RT_STYLE_TEXT_PROP, &[pf, cf].concat()));
        Some(out)
    }

    fn fopt(props: &mut Vec<(u16, u32)>) -> Vec<u8> {
        props.sort_by_key(|p| p.0 & 0x3FFF);
        let mut body = Vec::new();
        for (id, v) in props.iter() {
            body.extend_from_slice(&u16le(*id));
            body.extend_from_slice(&u32le(*v));
        }
        rec(3, props.len() as u16, OA_FOPT, &body)
    }

    /// One shape (SpContainer) or None when the element has no 97-2003 form.
    fn shape(&mut self, e: &Value, spid: u32, ox: f64, oy: f64) -> Option<Vec<u8>> {
        let ty = sd(e, "type", "");
        let (x, y, w, h) = (fd(e, "x", 0.0) + ox, fd(e, "y", 0.0) + oy, fd(e, "w", 0.0), fd(e, "h", 0.0));
        let mut flags = 0x200u32 | 0x800; // fHaveAnchor | fHaveSpt
        if b(e, "flipH") {
            flags |= 0x40;
        }
        if b(e, "flipV") {
            flags |= 0x80;
        }
        let mut props: Vec<(u16, u32)> = Vec::new();
        let spt: u16;
        let mut text: Option<Vec<u8>> = None;
        let rot = fd(e, "rot", 0.0);
        if rot.abs() > 0.01 {
            props.push((0x0004, (rot * 65536.0).round() as i32 as u32));
        }
        let fill_of = |w: &W, f: Option<&Value>, props: &mut Vec<(u16, u32)>| match f.map(|f| sd(f, "type", "none")) {
            Some("solid") => {
                props.push((0x0181, colorref(sd(f.unwrap(), "color", "#ffffff"), w.theme)));
                props.push((0x01BF, 0x0010_0010));
            }
            Some("gradient") => {
                let st = arr(f.unwrap(), "stops");
                let c0 = st.first().map(|s| sd(s, "color", "#ffffff")).unwrap_or("#ffffff");
                let c1 = st.last().map(|s| sd(s, "color", "#000000")).unwrap_or("#000000");
                props.push((0x0180, 7)); // msofillShadeScale
                props.push((0x0181, colorref(c0, w.theme)));
                props.push((0x0183, colorref(c1, w.theme)));
                props.push((0x01BF, 0x0010_0010));
            }
            _ => props.push((0x01BF, 0x0010_0000)),
        };
        let line_of = |w: &W, l: Option<&Value>, props: &mut Vec<(u16, u32)>| {
            let lw = l.map(|l| fd(l, "width", 0.0)).unwrap_or(0.0);
            if lw > 0.0 {
                props.push((0x01C0, colorref(l.map(|l| sd(l, "color", "#000000")).unwrap_or("#000000"), w.theme)));
                props.push((0x01CB, (lw * 9525.0).round() as u32));
                props.push((0x01FF, 0x0008_0008));
            } else {
                props.push((0x01FF, 0x0008_0000));
            }
        };
        match ty {
            "shape" | "freeform" => {
                spt = if ty == "shape" { spt_of(sd(e, "shape", "rect")) } else { 1 };
                fill_of(self, e.get("fill"), &mut props);
                line_of(self, e.get("line"), &mut props);
                if let Some(tb) = e.get("text").filter(|t| t.is_object()) {
                    text = self.text_records(tb, 4, 18.0);
                }
            }
            "text" => {
                spt = 202;
                fill_of(self, e.get("fill"), &mut props);
                line_of(self, e.get("line"), &mut props);
                let tt = match sd(e, "placeholder", "") {
                    "title" => 0,
                    "subtitle" | "body" | "body2" => 1,
                    _ => 4,
                };
                if let Some(tb) = e.get("text").filter(|t| t.is_object()) {
                    text = self.text_records(tb, tt, if tt == 0 { 40.0 } else { 18.0 });
                }
                props.push((0x0085, 1)); // WrapText: square
            }
            "line" => {
                spt = 20;
                line_of(self, e.get("line").or(Some(&Value::Null)), &mut props);
                if fd(e.get("line").unwrap_or(&Value::Null), "width", 0.0) <= 0.0 {
                    props.retain(|p| p.0 != 0x01FF);
                    props.push((0x01C0, colorref("theme:text", self.theme)));
                    props.push((0x01CB, 12700));
                    props.push((0x01FF, 0x0008_0008));
                }
            }
            "image" => {
                spt = 75;
                let idx = self.blip_index(sd(e, "media", ""))?;
                props.push((0x4104, idx)); // pib (fBid)
                props.push((0x01BF, 0x0010_0000));
                line_of(self, e.get("line"), &mut props);
            }
            _ => return None,
        }
        let mut sp = vec![rec(2, spt, OA_FSP, &[u32le(spid), u32le(flags)].concat()), Self::fopt(&mut props)];
        let r = [(y * K).round() as i32, (x * K).round() as i32, ((x + w) * K).round() as i32, ((y + h.max(0.0)) * K).round() as i32];
        // SmallRectStruct (as PPTX files carry it) when the values fit, else RectStruct
        let anchor: Vec<u8> = if r.iter().all(|v| *v >= i16::MIN as i32 && *v <= i16::MAX as i32) { r.iter().flat_map(|v| (*v as i16).to_le_bytes()).collect() } else { r.iter().flat_map(|v| v.to_le_bytes()).collect() };
        sp.push(rec(0, 0, OA_CLIENT_ANCHOR, &anchor));
        if let Some(t) = text {
            sp.push(rec(0xF, 0, OA_CLIENT_TEXTBOX, &t));
        }
        Some(container(OA_SP_CONTAINER, 0, &sp))
    }

    /// DrawingContainer of a slide / master / notes page.
    fn drawing(&mut self, dg_id: u32, elements: &[Value], background: Option<&Value>, notes_text: Option<&str>, size: (f64, f64)) -> Vec<u8> {
        let base = dg_id * 1024;
        let mut spid = base + 1;
        self.spid_of.clear();
        let mut shapes = vec![container(OA_SP_CONTAINER, 0, &[rec(1, 0, OA_FSPGR, &[0u8; 16]), rec(2, 0, OA_FSP, &[u32le(base), u32le(0x5)].concat())])];
        let mut walk: Vec<(Value, f64, f64)> = elements.iter().map(|e| (e.clone(), 0.0, 0.0)).collect();
        let mut i = 0;
        while i < walk.len() {
            let (e, ox, oy) = walk[i].clone();
            i += 1;
            if b(&e, "hidden") {
                continue;
            }
            if sd(&e, "type", "") == "group" {
                // groups are written flattened (children carry slide coordinates)
                for c in arr(&e, "children") {
                    walk.push((c.clone(), ox, oy));
                }
                continue;
            }
            if let Some(sp) = self.shape(&e, spid, ox, oy) {
                self.spid_of.insert(sd(&e, "id", "").to_string(), spid);
                shapes.push(sp);
                spid += 1;
            }
        }
        if let Some(text) = notes_text {
            let tb = serde_json::json!({ "paragraphs": text.split('\n').map(|l| serde_json::json!({ "runs": [{ "text": l }] })).collect::<Vec<_>>() });
            if let Some(t) = self.text_records(&tb, 2, 12.0) {
                let (w, h) = size;
                let mut props = vec![(0x01BF, 0x0010_0000u32), (0x01FF, 0x0008_0000u32)];
                let sp = vec![
                    rec(2, 202, OA_FSP, &[u32le(spid), u32le(0xA00)].concat()),
                    Self::fopt(&mut props),
                    rec(0, 0, OA_CLIENT_ANCHOR, &[i32le((h * 0.5 * K) as i32), i32le((w * 0.1 * K) as i32), i32le((w * 0.9 * K) as i32), i32le((h * 0.92 * K) as i32)].concat()),
                    // PlaceholderAtom: position 0, PT_NotesBody (12)
                    rec(0xF, 0, OA_CLIENT_DATA, &rec(0, 0, RT_PLACEHOLDER, &[0, 0, 0, 0, 12, 0, 0, 0])),
                    rec(0xF, 0, OA_CLIENT_TEXTBOX, &t),
                ];
                shapes.push(container(OA_SP_CONTAINER, 0, &sp));
                spid += 1;
            }
        }
        let spgr = container(OA_SPGR_CONTAINER, 0, &shapes);
        let mut dg = vec![rec(0, dg_id as u16, OA_FDG, &[u32le(spid - base), u32le(spid)].concat()), spgr];
        // background shape (solid fill)
        let mut props: Vec<(u16, u32)> = Vec::new();
        match background.map(|f| (sd(f, "type", "none"), f)) {
            Some(("solid", f)) => {
                props.push((0x0181, colorref(sd(f, "color", "#ffffff"), self.theme)));
                props.push((0x01BF, 0x0010_0010));
            }
            Some(("gradient", f)) => {
                let st = arr(f, "stops");
                props.push((0x0180, 7));
                props.push((0x0181, colorref(st.first().map(|s| sd(s, "color", "#ffffff")).unwrap_or("#ffffff"), self.theme)));
                props.push((0x0183, colorref(st.last().map(|s| sd(s, "color", "#ffffff")).unwrap_or("#ffffff"), self.theme)));
                props.push((0x01BF, 0x0010_0010));
            }
            _ => {
                // follow the colour scheme's background
                props.push((0x0181, 0x0800_0000));
                props.push((0x0183, 0x0800_0005));
                props.push((0x01BF, 0x0010_0010));
            }
        }
        if !props.is_empty() {
            props.push((0x01FF, 0x0008_0000));
            let bg = vec![rec(2, 1, OA_FSP, &[u32le(spid), u32le(0xC00)].concat()), Self::fopt(&mut props)];
            dg.push(container(OA_SP_CONTAINER, 0, &bg));
            spid += 1;
        }
        self.clusters.push((dg_id, spid - base, spid));
        rec(0xF, 0, RT_DRAWING, &container(OA_DG_CONTAINER, 0, &dg))
    }

    fn color_scheme(&self, inst: u16) -> Vec<u8> {
        let c = |k: &str, d: &str| {
            let v = self.theme.pointer(&format!("/colors/{k}")).and_then(|v| v.as_str()).unwrap_or(d).to_string();
            let (r, g, b) = rgb_of(&v, self.theme);
            [r, g, b, 0]
        };
        let body = [c("bg", "#ffffff"), c("text", "#000000"), c("bg2", "#808080"), c("title", "#000000"), c("accent1", "#bbe0e3"), c("accent2", "#333399"), c("link", "#009999"), c("folLink", "#99cc00")].concat();
        rec(0, inst, RT_COLOR_SCHEME, &body)
    }
}

fn slide_atom(geom: u32, master_ref: u32, notes_ref: u32, flags: u16) -> Vec<u8> {
    let mut b = u32le(geom).to_vec();
    b.extend_from_slice(&[0u8; 8]);
    b.extend_from_slice(&u32le(master_ref));
    b.extend_from_slice(&u32le(notes_ref));
    b.extend_from_slice(&u16le(flags));
    b.extend_from_slice(&u16le(0));
    rec(2, 0, RT_SLIDE_ATOM, &b)
}
fn persist_atom(persist: u32, slide_id: u32) -> Vec<u8> {
    rec(0, 0, RT_SLIDE_PERSIST, &[u32le(persist), u32le(0x4), i32le(0), u32le(slide_id), u32le(0)].concat())
}

/// Bundle → .ppt bytes.
pub fn export(bundle: &Bundle) -> Result<Vec<u8>, String> {
    let doc: Value = serde_json::from_str(&bundle.json).map_err(|e| format!("document: {e}"))?;
    let theme = doc.get("theme").cloned().unwrap_or(Value::Null);
    let size = doc.get("size").cloned().unwrap_or(Value::Null);
    let (sw, sh) = (fd(&size, "w", 1280.0), fd(&size, "h", 720.0));
    let mut w = W { theme: &theme, bundle, fonts: vec![], blips: vec![], clusters: vec![], spid_of: Default::default() };
    w.font_ref("theme:body");
    w.font_ref("theme:heading");
    let slides = arr(&doc, "slides").clone();
    let first_master = doc.pointer("/masters/0").cloned().or_else(|| doc.get("master").cloned()).unwrap_or(Value::Null);
    let master_els: Vec<Value> = arr(&first_master, "elements").iter().filter(|e| e.get("placeholder").map(|p| p.is_null()).unwrap_or(true)).cloned().collect();
    let master_bg = first_master.get("background").filter(|v| v.is_object()).cloned().or_else(|| theme.get("background").cloned());

    // ── objects (bodies without offsets yet): persist ids 1 doc, 2 master, 3 notes master, then slides / notes
    let mut objects: Vec<(u32, Vec<u8>)> = Vec::new();
    let master = {
        let mut parts = vec![slide_atom(0x0001, 0, 0, 0)];
        parts.push(w.color_scheme(6));
        parts.extend(pp_records(PP_MASTER_STYLES, 0));
        parts.push(w.drawing(1, &master_els, master_bg.as_ref(), None, (sw, sh)));
        parts.push(w.color_scheme(1));
        container(RT_MAIN_MASTER, 0, &parts)
    };
    objects.push((2, master));
    let notes_size = (720.0, 960.0);
    let notes_master = {
        let na = rec(1, 0, RT_NOTES_ATOM, &[u32le(MASTER_SLIDE_ID), [0x2u8, 0, 0, 0]].concat());
        container(RT_NOTES, 0, &[na, w.drawing(2, &[], None, None, notes_size), w.color_scheme(1)])
    };
    objects.push((3, notes_master));
    let mut slide_persists: Vec<(u32, u32)> = Vec::new(); // (persist, slide id)
    let mut notes_persists: Vec<(u32, u32)> = Vec::new(); // (persist, notes id)
    let mut next_persist = 4u32;
    let mut dg = 3u32;
    for (i, s) in slides.iter().enumerate() {
        let slide_id = 256 + i as u32;
        let notes = sd(s, "notes", "").to_string();
        let notes_id = if notes.trim().is_empty() { 0 } else { 0x1000 + i as u32 };
        let persist = next_persist;
        next_persist += 1;
        let own_bg = s.get("background").filter(|v| v.is_object());
        let mut flags = 0x2u16; // fMasterScheme
        if !b(s, "hideMaster") {
            flags |= 0x1;
        }
        if own_bg.is_none() {
            flags |= 0x4;
        }
        let mut parts = vec![slide_atom(0x0010, MASTER_SLIDE_ID, notes_id, flags)];
        // SlideShowSlideInfoAtom: transition (effect, direction, speed, advance) and the hidden flag
        // (package limits; before: the hidden flag only)
        {
            let (time, dir, ty, flags, speed) = crate::ppt_anim::transition_fields(s.get("transition").unwrap_or(&Value::Null), b(s, "hidden"));
            let mut ssi = vec![0u8; 16];
            ssi[0..4].copy_from_slice(&time.to_le_bytes());
            ssi[8] = dir;
            ssi[9] = ty;
            ssi[10..12].copy_from_slice(&flags.to_le_bytes());
            ssi[12] = speed;
            parts.push(rec(0, 0, RT_SLIDE_SHOW_INFO, &ssi));
        }
        parts.push(w.drawing(dg, arr(s, "elements"), own_bg, None, (sw, sh)));
        dg += 1;
        parts.push(w.color_scheme(1));
        // package limits: animations as the 2002+ time-node tree (___PPT10 programmable tag)
        if let Some(tags) = crate::ppt_pp10::pp10_tags(arr(s, "animations"), &w.spid_of, sw, sh) {
            parts.push(tags);
        }
        objects.push((persist, container(RT_SLIDE, 0, &parts)));
        slide_persists.push((persist, slide_id));
        if notes_id != 0 {
            let np = next_persist;
            next_persist += 1;
            let na = rec(1, 0, RT_NOTES_ATOM, &[u32le(slide_id), [0x3u8, 0, 0, 0]].concat());
            let draw = w.drawing(dg, &[], None, Some(&notes), notes_size);
            dg += 1;
            objects.push((np, container(RT_NOTES, 0, &[na, draw, w.color_scheme(1)])));
            notes_persists.push((np, notes_id));
        }
    }

    // ── document container
    let doc_atom = {
        let mut b = Vec::new();
        b.extend_from_slice(&i32le((sw * K).round() as i32));
        b.extend_from_slice(&i32le((sh * K).round() as i32));
        b.extend_from_slice(&i32le((notes_size.0 * K) as i32));
        b.extend_from_slice(&i32le((notes_size.1 * K) as i32));
        b.extend_from_slice(&i32le(1));
        b.extend_from_slice(&i32le(2)); // serverZoom 1:2
        b.extend_from_slice(&u32le(3)); // notes master persist id
        b.extend_from_slice(&u32le(0)); // handout master
        let first = doc.pointer("/settings/firstSlideNum").and_then(|v| v.as_f64()).unwrap_or(1.0).clamp(0.0, 9999.0) as u16;
        b.extend_from_slice(&u16le(first));
        b.extend_from_slice(&u16le(if (sw / sh - 4.0 / 3.0).abs() < 0.01 { 0 } else { 6 }));
        b.extend_from_slice(&[0, 0, 0, 1]);
        rec(1, 0, RT_DOCUMENT_ATOM, &b)
    };
    let mut font_atoms = Vec::new();
    for f in &w.fonts {
        let mut b = vec![0u8; 68];
        for (i, c) in f.name.encode_utf16().take(31).enumerate() {
            b[i * 2..i * 2 + 2].copy_from_slice(&c.to_le_bytes());
        }
        b[64] = 0; // ANSI_CHARSET
        b[66] = 0;
        b[67] = 0x22; // VARIABLE_PITCH | FF_SWISS
        font_atoms.push(rec(0, font_atoms.len() as u16, RT_FONT_ENTITY, &b));
    }
    let dt = pp_records(PP_DOC_TEXT, 0);
    // kinsoku settings, fonts, text CF / PF / SI defaults, the default (Other) text style
    let env = container(RT_ENVIRONMENT, 0, &[container(0x0FC8, 2, &[dt[0].clone()]), container(RT_FONT_COLLECTION, 0, &font_atoms), dt[1].clone(), dt[2].clone(), dt[3].clone(), dt[4].clone()]);
    // drawing group: FDGG + blip store
    let spid_max = w.clusters.iter().map(|c| c.2).max().unwrap_or(1024) + 1;
    let mut fdgg = Vec::new();
    fdgg.extend_from_slice(&u32le(spid_max));
    fdgg.extend_from_slice(&u32le(w.clusters.len() as u32 + 1));
    fdgg.extend_from_slice(&u32le(w.clusters.iter().map(|c| c.1).sum()));
    fdgg.extend_from_slice(&u32le(w.clusters.len() as u32));
    for (id, n, _) in &w.clusters {
        fdgg.extend_from_slice(&u32le(*id));
        fdgg.extend_from_slice(&u32le(*n + 1));
    }
    let mut pictures = Vec::new();
    let mut bses = Vec::new();
    for bl in &w.blips {
        let offset = pictures.len() as u32;
        let (inst, ty, bt) = if bl.png { (0x6E0u16, 0xF01Eu16, 6u8) } else { (0x46A, 0xF01D, 5) };
        let mut body = bl.uid.to_vec();
        body.push(0xFF);
        body.extend_from_slice(&bl.data);
        let blip = rec(0, inst, ty, &body);
        let mut fbse = vec![bt, bt];
        fbse.extend_from_slice(&bl.uid);
        fbse.extend_from_slice(&u16le(0xFF));
        fbse.extend_from_slice(&u32le(blip.len() as u32));
        fbse.extend_from_slice(&u32le(1)); // cRef
        fbse.extend_from_slice(&u32le(offset)); // foDelay: offset in the Pictures stream
        fbse.extend_from_slice(&[0, 0, 0, 0]);
        bses.push(rec(2, u16::from(bt), OA_FBSE, &fbse));
        pictures.extend(blip);
    }
    let mut dgg = vec![rec(0, 0, OA_FDGG, &fdgg)];
    if !bses.is_empty() {
        dgg.push(rec(0xF, bses.len() as u16, OA_BSTORE, &bses.concat()));
    }
    // default shape options and the split-menu colours
    let opts = pp_records(PP_DGG, 0);
    dgg.push(rec(3, PP_DGG[0].1, PP_DGG[0].0, &crate::open::hex_bytes(PP_DGG[0].2)));
    dgg.push(opts[1].clone());
    let drawing_group = rec(0xF, 0, RT_DRAWING_GROUP, &container(OA_DGG_CONTAINER, 0, &dgg));
    let master_list = container(RT_SLW_TEXT, 1, &[persist_atom(2, MASTER_SLIDE_ID)]);
    let slide_list = container(RT_SLW_TEXT, 0, &slide_persists.iter().map(|(p, id)| persist_atom(*p, *id)).collect::<Vec<_>>());
    let mut doc_parts = vec![doc_atom, env, drawing_group, master_list];
    if !slide_persists.is_empty() {
        doc_parts.push(slide_list);
    }
    if !notes_persists.is_empty() {
        doc_parts.push(container(RT_SLW_TEXT, 2, &notes_persists.iter().map(|(p, id)| persist_atom(*p, *id)).collect::<Vec<_>>()));
    }
    doc_parts.push(rec(0, 0, RT_END_DOCUMENT, &[]));
    objects.insert(0, (1, container(RT_DOCUMENT, 0, &doc_parts)));

    // ── stream: objects, persist directory, user edit
    let mut stream = Vec::new();
    let mut offsets: Vec<(u32, u32)> = Vec::new();
    for (pid, body) in &objects {
        offsets.push((*pid, stream.len() as u32));
        stream.extend_from_slice(body);
    }
    offsets.sort_by_key(|o| o.0);
    let dir_off = stream.len() as u32;
    let mut dir = Vec::new();
    let mut i = 0;
    while i < offsets.len() {
        let start = offsets[i].0;
        let mut j = i;
        while j + 1 < offsets.len() && offsets[j + 1].0 == offsets[j].0 + 1 && j + 1 - i < 4095 {
            j += 1;
        }
        let n = (j - i + 1) as u32;
        dir.extend_from_slice(&u32le(start | (n << 20)));
        for o in &offsets[i..=j] {
            dir.extend_from_slice(&u32le(o.1));
        }
        i = j + 1;
    }
    stream.extend(rec(0, 0, RT_PERSIST_DIR, &dir));
    let edit_off = stream.len() as u32;
    let mut ue = Vec::new();
    ue.extend_from_slice(&u32le(slide_persists.first().map(|s| s.1).unwrap_or(256)));
    ue.extend_from_slice(&u16le(0));
    ue.extend_from_slice(&[0, 3]); // minor 0, major 3
    ue.extend_from_slice(&u32le(0)); // offsetLastEdit
    ue.extend_from_slice(&u32le(dir_off));
    ue.extend_from_slice(&u32le(1)); // docPersistIdRef
    ue.extend_from_slice(&u32le(next_persist)); // persistIdSeed
    ue.extend_from_slice(&u16le(1)); // lastView: slide view
    ue.extend_from_slice(&u16le(0));
    stream.extend(rec(0, 0, RT_USER_EDIT, &ue));

    // ── Current User
    let user = b"MySpeechMaster";
    let mut cu = Vec::new();
    cu.extend_from_slice(&u32le(0x14));
    cu.extend_from_slice(&u32le(0xE391_C05F));
    cu.extend_from_slice(&u32le(edit_off));
    cu.extend_from_slice(&u16le(user.len() as u16));
    cu.extend_from_slice(&u16le(0x03F4));
    cu.extend_from_slice(&[3, 0]);
    cu.extend_from_slice(&u16le(0));
    cu.extend_from_slice(user);
    cu.extend_from_slice(&u32le(8));
    for c in "MySpeechMaster".encode_utf16() {
        cu.extend_from_slice(&c.to_le_bytes());
    }
    let current_user = rec(0, 0, RT_CURRENT_USER, &cu);

    let mut streams = vec![("Current User".to_string(), current_user), ("PowerPoint Document".to_string(), stream)];
    if !pictures.is_empty() {
        streams.push(("Pictures".to_string(), pictures));
    }
    // The preview picture (Explorer / desktop thumbnails of .ppt files come from it; user report 2026-12-05:
    // a saved .ppt opened in other programs but showed no picture on the desktop)
    if let Some(dib) = bundle.media(THUMB_DIB_ID).map(|m| m.data.as_slice()).filter(|d| d.len() > 40) {
        streams.push(("\u{5}SummaryInformation".to_string(), summary_information(dib)));
    }
    // The presentation CLSID {64818D10-4F9B-11CF-86EA-00AA00B929E8} on the root storage
    let clsid = [0x10, 0x8D, 0x81, 0x64, 0x9B, 0x4F, 0xCF, 0x11, 0x86, 0xEA, 0x00, 0xAA, 0x00, 0xB9, 0x29, 0xE8];
    Ok(cfb::write_with_clsid(&streams, clsid))
}

/// Bundle media id of the first slide's preview as a DIB (BITMAPINFOHEADER + 24-bit bottom-up rows), made by the page.
pub const THUMB_DIB_ID: &str = "__thumbdib";

/// A Windows metafile (no placeable header) that stretches the DIB over its window — the preview picture format.
fn wmf_of_dib(dib: &[u8]) -> (Vec<u8>, i32, i32) {
    let i32at = |o: usize| i32::from_le_bytes([dib[o], dib[o + 1], dib[o + 2], dib[o + 3]]);
    let (w, h) = (i32at(4).max(1), i32at(8).abs().max(1));
    let mut dib = dib.to_vec();
    if dib.len() % 2 == 1 {
        dib.push(0);
    }
    let rec = |func: u16, params: &[u8]| -> Vec<u8> {
        let mut r = Vec::with_capacity(6 + params.len());
        r.extend_from_slice(&u32le(((6 + params.len()) / 2) as u32));
        r.extend_from_slice(&u16le(func));
        r.extend_from_slice(params);
        r
    };
    let i16s = |v: &[i32]| v.iter().flat_map(|x| (*x as i16).to_le_bytes()).collect::<Vec<u8>>();
    let mut recs = Vec::new();
    recs.push(rec(0x0103, &u16le(8))); // META_SETMAPMODE MM_ANISOTROPIC
    recs.push(rec(0x020B, &i16s(&[0, 0]))); // META_SETWINDOWORG y, x
    recs.push(rec(0x020C, &i16s(&[h, w]))); // META_SETWINDOWEXT y, x
    let mut sd = Vec::new();
    sd.extend_from_slice(&u32le(0x00CC_0020)); // SRCCOPY
    sd.extend_from_slice(&u16le(0)); // DIB_RGB_COLORS
    sd.extend(i16s(&[h, w, 0, 0, h, w, 0, 0])); // src h, w, y, x; dest h, w, y, x
    sd.extend_from_slice(&dib);
    recs.push(rec(0x0F43, &sd)); // META_STRETCHDIB
    recs.push(rec(0x0000, &[])); // META_EOF
    let body: usize = recs.iter().map(|r| r.len()).sum();
    let max_rec = recs.iter().map(|r| r.len() / 2).max().unwrap_or(0) as u32;
    let mut out = Vec::with_capacity(18 + body);
    out.extend_from_slice(&u16le(1)); // memory metafile
    out.extend_from_slice(&u16le(9)); // header words
    out.extend_from_slice(&u16le(0x0300));
    out.extend_from_slice(&u32le(((18 + body) / 2) as u32));
    out.extend_from_slice(&u16le(0)); // objects
    out.extend_from_slice(&u32le(max_rec));
    out.extend_from_slice(&u16le(0));
    for r in recs {
        out.extend(r);
    }
    (out, w, h)
}

/// The "\x05SummaryInformation" property set: code page and the preview picture (PIDSI_THUMBNAIL, VT_CF with a
/// CF_METAFILEPICT metafile, as presentation programs write it).
fn summary_information(dib: &[u8]) -> Vec<u8> {
    let (wmf, w, h) = wmf_of_dib(dib);
    let mut props: Vec<(u32, Vec<u8>)> = Vec::new();
    // PID_CODEPAGE: VT_I2 1252
    let mut cp = Vec::new();
    cp.extend_from_slice(&u16le(0x0002));
    cp.extend_from_slice(&u16le(0));
    cp.extend_from_slice(&1252u16.to_le_bytes());
    cp.extend_from_slice(&u16le(0));
    props.push((1, cp));
    // PIDSI_THUMBNAIL: VT_CF, Windows clipboard format CF_METAFILEPICT
    let mut cf = Vec::new();
    cf.extend_from_slice(&u16le(0x0047));
    cf.extend_from_slice(&u16le(0));
    let mut data = Vec::new();
    data.extend_from_slice(&u32le(0xFFFF_FFFF)); // a Windows clipboard format follows
    data.extend_from_slice(&u32le(3)); // CF_METAFILEPICT
    let himetric = |px: i32| ((px as f64) * 2540.0 / 96.0).round().min(32767.0) as i16;
    data.extend_from_slice(&u16le(8)); // METAFILEPICT16: mm = MM_ANISOTROPIC
    data.extend_from_slice(&himetric(w).to_le_bytes());
    data.extend_from_slice(&himetric(h).to_le_bytes());
    data.extend_from_slice(&u16le(0)); // hMF
    data.extend_from_slice(&wmf);
    cf.extend_from_slice(&u32le(data.len() as u32));
    cf.extend_from_slice(&data);
    while cf.len() % 4 != 0 {
        cf.push(0);
    }
    props.push((0x11, cf));
    // the property set: size, count, (id, offset) pairs, values
    let head = 8 + 8 * props.len();
    let mut set = Vec::new();
    let total = head + props.iter().map(|p| p.1.len()).sum::<usize>();
    set.extend_from_slice(&u32le(total as u32));
    set.extend_from_slice(&u32le(props.len() as u32));
    let mut off = head;
    for (id, v) in &props {
        set.extend_from_slice(&u32le(*id));
        set.extend_from_slice(&u32le(off as u32));
        off += v.len();
    }
    for (_, v) in &props {
        set.extend_from_slice(v);
    }
    // the stream header with one property set: FMTID_SummaryInformation {F29F85E0-4FF9-1068-AB91-08002B27B3D9}
    let mut out = Vec::new();
    out.extend_from_slice(&u16le(0xFFFE));
    out.extend_from_slice(&u16le(0));
    out.extend_from_slice(&u32le(0x0002_0006)); // Windows, version 6
    out.extend_from_slice(&[0u8; 16]);
    out.extend_from_slice(&u32le(1));
    out.extend_from_slice(&[0xE0, 0x85, 0x9F, 0xF2, 0xF9, 0x4F, 0x68, 0x10, 0xAB, 0x91, 0x08, 0x00, 0x2B, 0x27, 0xB3, 0xD9]);
    out.extend_from_slice(&u32le(48));
    out.extend(set);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_picture_in_summary_information() {
        // a 4 × 2 DIB
        let (w, h) = (4i32, 2i32);
        let row = ((w * 3 + 3) / 4 * 4) as usize;
        let mut dib = Vec::new();
        for v in [40u32, w as u32, h as u32] {
            dib.extend_from_slice(&v.to_le_bytes());
        }
        dib.extend_from_slice(&1u16.to_le_bytes());
        dib.extend_from_slice(&24u16.to_le_bytes());
        for v in [0u32, (row * h as usize) as u32, 0, 0, 0, 0] {
            dib.extend_from_slice(&v.to_le_bytes());
        }
        dib.extend(vec![0x80u8; row * h as usize]);
        let s = summary_information(&dib);
        assert_eq!(&s[0..2], &[0xFE, 0xFF]);
        assert_eq!(u32::from_le_bytes([s[44], s[45], s[46], s[47]]), 48);
        // property 0x11 is VT_CF with CF_METAFILEPICT and a metafile that ends with META_EOF
        let set = &s[48..];
        let n = u32::from_le_bytes([set[4], set[5], set[6], set[7]]) as usize;
        let mut found = false;
        for i in 0..n {
            let id = u32::from_le_bytes(set[8 + i * 8..12 + i * 8].try_into().unwrap());
            let off = u32::from_le_bytes(set[12 + i * 8..16 + i * 8].try_into().unwrap()) as usize;
            if id == 0x11 {
                assert_eq!(&set[off..off + 2], &[0x47, 0]);
                let size = u32::from_le_bytes(set[off + 4..off + 8].try_into().unwrap()) as usize;
                let d = &set[off + 8..off + 8 + size];
                assert_eq!(&d[0..8], &[0xFF, 0xFF, 0xFF, 0xFF, 3, 0, 0, 0]);
                let wmf = &d[16..];
                assert_eq!(&wmf[0..4], &[1, 0, 9, 0]);
                let words = u32::from_le_bytes(wmf[6..10].try_into().unwrap()) as usize;
                assert_eq!(words * 2, wmf.len());
                assert_eq!(&wmf[wmf.len() - 6..], &[3, 0, 0, 0, 0, 0]);
                found = true;
            }
        }
        assert!(found);
    }
    use crate::bundle::MediaEntry;

    fn deck() -> Bundle {
        // a 1×1 PNG
        let png = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F, 0x15, 0xC4, 0x89, 0, 0, 0, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0, 1, 0, 0, 5, 0, 1, 0x0D, 0x0A, 0x2D, 0xB4, 0, 0, 0, 0, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82];
        let doc = serde_json::json!({
            "title": "Deck", "size": { "w": 1280, "h": 720 },
            "theme": { "colors": { "bg": "#ffffff", "text": "#111111", "title": "#1f3864", "accent1": "#4472c4", "accent2": "#ed7d31", "link": "#0563c1" }, "fonts": { "heading": "Calibri Light", "body": "Calibri" }, "background": { "type": "solid", "color": "#ffffff" } },
            "settings": { "firstSlideNum": 1 },
            "slides": [
                { "id": "s1", "notes": "Speaker note one", "elements": [
                    { "id": "t", "type": "text", "placeholder": "title", "x": 80, "y": 40, "w": 1000, "h": 100, "text": { "paragraphs": [{ "align": "center", "runs": [{ "text": "Hello PPT", "b": true, "size": 40 }] }] } },
                    { "id": "b", "type": "shape", "shape": "ellipse", "x": 100, "y": 200, "w": 300, "h": 200, "fill": { "type": "solid", "color": "#ff0000" }, "line": { "color": "#000000", "width": 2 }, "text": { "paragraphs": [{ "runs": [{ "text": "Circle 원" }] }, { "level": 1, "bullet": { "type": "char", "char": "•" }, "runs": [{ "text": "second", "i": true, "color": "#00ff00" }] }] } },
                    { "id": "p", "type": "image", "media": "m1", "x": 600, "y": 200, "w": 200, "h": 200 }
                ] },
                { "id": "s2", "hidden": true, "background": { "type": "solid", "color": "#003366" }, "elements": [ { "id": "l", "type": "line", "x": 10, "y": 10, "w": 300, "h": 0, "line": { "color": "#ff0000", "width": 3 } } ] }
            ]
        });
        Bundle { json: doc.to_string(), media: vec![MediaEntry { id: "m1".into(), mime: "image/png".into(), data: png }] }
    }

    #[test]
    fn ppt_writer_output_reads_back() {
        let bytes = export(&deck()).expect("export");
        assert!(cfb::is_cfb(&bytes));
        let c = cfb::read(&bytes).expect("cfb");
        assert!(c.has("PowerPoint Document") && c.has("Current User") && c.has("Pictures"));
        let back = crate::ppt::import(&bytes).expect("import");
        let v: Value = serde_json::from_str(&back.json).unwrap();
        let slides = v["slides"].as_array().unwrap();
        assert_eq!(slides.len(), 2);
        let s1 = serde_json::to_string(&slides[0]).unwrap();
        assert!(s1.contains("Hello PPT"), "title text: {s1}");
        assert!(s1.contains("Circle 원") && s1.contains("second"), "shape text");
        assert!(s1.contains("ellipse"), "ellipse shape");
        assert_eq!(slides[0]["notes"].as_str().unwrap().trim(), "Speaker note one");
        assert!(slides[0]["elements"].as_array().unwrap().iter().any(|e| e["type"] == "image"), "picture");
        assert_eq!(back.media.len(), 1);
        assert!(slides[1]["hidden"].as_bool().unwrap(), "hidden slide");
        assert_eq!(v["size"]["w"].as_f64().unwrap(), 1280.0);
    }

    #[test]
    fn persist_directory_and_user_edit_are_consistent() {
        let bytes = export(&deck()).unwrap();
        let c = cfb::read(&bytes).unwrap();
        let cu = c.get("Current User").unwrap();
        let off = u32::from_le_bytes([cu[16], cu[17], cu[18], cu[19]]) as usize;
        let doc = c.get("PowerPoint Document").unwrap();
        assert_eq!(u16::from_le_bytes([doc[off + 2], doc[off + 3]]), RT_USER_EDIT);
        let dir = u32::from_le_bytes([doc[off + 8 + 12], doc[off + 8 + 13], doc[off + 8 + 14], doc[off + 8 + 15]]) as usize;
        assert_eq!(u16::from_le_bytes([doc[dir + 2], doc[dir + 3]]), RT_PERSIST_DIR);
        // persist 1 = DocumentContainer at offset 0
        assert_eq!(u16::from_le_bytes([doc[2], doc[3]]), RT_DOCUMENT);
    }

    /// Development aid: MSM_PPT_DUMP=<file.ppt> cargo test dump_records -- --ignored --nocapture
    #[test]
    #[ignore]
    fn dump_records() {
        let path = std::env::var("MSM_PPT_DUMP").expect("MSM_PPT_DUMP");
        let bytes = std::fs::read(path).unwrap();
        let c = cfb::read(&bytes).unwrap();
        for (name, data) in c.streams.iter() {
            println!("stream {name} {}", data.len());
        }
        let doc = c.get("PowerPoint Document").unwrap();
        fn walk(d: &[u8], depth: usize, out: &mut String) {
            let mut p = 0;
            while p + 8 <= d.len() {
                let vi = u16::from_le_bytes([d[p], d[p + 1]]);
                let ty = u16::from_le_bytes([d[p + 2], d[p + 3]]);
                let len = u32::from_le_bytes([d[p + 4], d[p + 5], d[p + 6], d[p + 7]]) as usize;
                let body = &d[p + 8..(p + 8 + len).min(d.len())];
                let full = std::env::var("MSM_PPT_FULL").map(|v| v.split(',').any(|t| u16::from_str_radix(t, 16).ok() == Some(ty))).unwrap_or(false);
                let head: Vec<String> = body.iter().take(if full { 100000 } else { 24 }).map(|b| format!("{b:02x}")).collect();
                out.push_str(&format!("{}{:04X} v{} i{} len{} @{} {}
", "  ".repeat(depth), ty, vi & 0xF, vi >> 4, len, p, if vi & 0xF == 0xF { String::new() } else { head.join("") }));
                if vi & 0xF == 0xF && depth < 6 { walk(body, depth + 1, out); }
                p += 8 + len;
            }
        }
        let mut out = String::new();
        walk(doc, 0, &mut out);
        println!("{out}");
    }

    #[test]
    fn shape_types_map() {
        assert_eq!(spt_of("ellipse"), 3);
        assert_eq!(spt_of("star5"), 12);
        assert_eq!(spt_of("unknownShape"), 1);
    }
}
