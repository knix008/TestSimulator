//! HWP 3.x documents (the older binary form, "HWP Document File V3.00"): one stream with the
//! document information, the summary, then (usually raw-deflate compressed) the fonts, the styles,
//! the paragraph list and the tagged blocks (embedded pictures).
//!
//! Text is in the format's own 2-byte code: Hangul as a 5-5-5 bit combination of initial, medial and
//! final sounds (converted to Unicode syllables by rule), Hanja as an index into the national standard
//! set, symbols as rows of that set. Paragraphs keep their shape (indents, spacing, alignment), runs
//! their character shape (font, size, bold, italic, underline, super/subscript, colour); tables,
//! pictures, headers, footers, footnotes, mail-merge fields and page breaks come along.

#[path = "hwp3_drawing.rs"]
mod drawing;

use super::hwpdoc::ParaOut;
use crate::model::*;
use crate::util;
use std::io::Read;

pub const SIGNATURE: &[u8; 30] = b"HWP Document File V3.00 \x1a\x01\x02\x03\x04\x05";
const INFO_LEN: usize = 128;
const SUMMARY_LEN: usize = 1008;
const CHAR_SHAPE_LEN: usize = 31;
const PARA_SHAPE_LEN: usize = 187;
const LINE_INFO_LEN: usize = 14;
const LANGS: usize = 7;
/// The eight colours a character shape names by number.
const COLORS: [&str; 8] = ["", "#0000ff", "#008000", "#008080", "#ff0000", "#ff00ff", "#808000", "#ffffff"];

pub fn is_hwp3(bytes: &[u8]) -> bool {
    bytes.starts_with(SIGNATURE)
}

/// hunit (1/1800 inch) → points.
fn pt(v: i32) -> f32 {
    v as f32 / 25.0
}

fn mm(v: u16) -> f32 {
    v as f32 / 1800.0 * 25.4
}

struct Cursor<'a> {
    data: &'a [u8],
    at: usize,
    depth: u32,
}

impl Cursor<'_> {
    fn take(&mut self, n: usize) -> util::Result<&[u8]> {
        let end = self.at.checked_add(n).filter(|e| *e <= self.data.len()).ok_or("the HWP 3 document is cut short")?;
        let out = &self.data[self.at..end];
        self.at = end;
        Ok(out)
    }
    fn u8(&mut self) -> util::Result<u8> {
        Ok(self.take(1)?[0])
    }
    fn u16(&mut self) -> util::Result<u16> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }
    fn u32(&mut self) -> util::Result<u32> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }
    fn skip(&mut self, n: usize) -> util::Result<()> {
        self.take(n).map(|_| ())
    }
    fn hchars(&mut self, n: usize) -> util::Result<String> {
        let mut out = String::new();
        for _ in 0..n {
            let c = self.u16()?;
            if c == 0 {
                self.skip(0)?;
                continue;
            }
            out.push_str(&hchar_text(c));
        }
        Ok(out.trim_end_matches('\0').to_string())
    }
}

// ───────────────────────── the character code

/// A text of bytes (the font names): ASCII, or two bytes of one letter, the high one first.
fn narrow_text(bytes: &[u8]) -> String {
    let mut out = String::new();
    let mut at = 0;
    while let Some(&b) = bytes.get(at).filter(|b| **b != 0) {
        if b < 0x80 {
            out.push(char::from(b));
            at += 1;
        } else {
            out.push_str(&hchar_text(u16::from_be_bytes([b, bytes.get(at + 1).copied().unwrap_or(0)])));
            at += 2;
        }
    }
    out.trim().to_string()
}

/// One character of the format's code as Unicode text.
pub fn hchar_text(c: u16) -> String {
    if c < 0x80 {
        return char::from_u32(u32::from(c)).map(String::from).unwrap_or_default();
    }
    if c & 0x8000 != 0 {
        return hangul(c);
    }
    if c & 0x4000 == 0x4000 {
        // Hanja: the index into the national standard set's Hanja rows (from 0xCA 0xA1).
        let index = u32::from(c - 0x4000);
        if index >= 4888 {
            return "\u{25a1}".into();
        }
        let hi = (index / 94 + 0xCA) as u8;
        let lo = (index % 94 + 0xA1) as u8;
        return euc_kr(hi, lo);
    }
    let hi = c >> 8;
    if hi == 0x1F {
        // Kana: rows 0xAA and 0xAB of the national set.
        let mut row = 0xAAu8;
        let mut i = c & 0xFF;
        if i >= 0x60 {
            row += 1;
            i -= 0x60;
        }
        return euc_kr(row, (i + 0xA0) as u8);
    }
    match c {
        0x2F00..=0x2F6F => {
            return match c & 0xF0 {
                0x00 => "\u{25a1}",
                0x10 => "\u{25cb}",
                0x20 => "\u{25c7}",
                0x30 => "\u{25b3}",
                0x40 => "\u{2606}",
                _ => "\u{2022}",
            }
            .into()
        }
        0x37C0 => return "한".into(),
        0x37C1 => return "글".into(),
        _ => {}
    }
    if (0x3400..0x37C0).contains(&c) {
        // Symbols: rows of the national set from 0xA1, 0x60 a row (row 0xAA is skipped for kana).
        let k = c - 0x3400;
        let mut row = (k / 0x60 + 0xA1) as u8;
        if row == 0xAA {
            row += 2;
        }
        let col = (k % 0x60 + 0xA0) as u8;
        return euc_kr(row, col);
    }
    "\u{25a1}".into()
}

fn euc_kr(hi: u8, lo: u8) -> String {
    let pair = [hi, lo];
    let (text, _, bad) = encoding_rs::EUC_KR.decode(&pair);
    if bad || text.is_empty() {
        "\u{25a1}".into()
    } else {
        text.into_owned()
    }
}

const INITIALS: [u16; 32] = [0x111e, 0, 0x1100, 0x1101, 0x1102, 0x1103, 0x1104, 0x1105, 0x1106, 0x1107, 0x1108, 0x1109, 0x110a, 0x110b, 0x110c, 0x110d, 0x110e, 0x110f, 0x1110, 0x1111, 0x1112, 0x1120, 0x1121, 0x1127, 0x112b, 0x112d, 0x112f, 0x1132, 0x1136, 0x1140, 0x114c, 0x1158];
const MEDIALS: [u16; 32] = [0, 0, 0, 0x1161, 0x1162, 0x1163, 0x1164, 0x1165, 0, 0, 0x1166, 0x1167, 0x1168, 0x1169, 0x116a, 0x116b, 0, 0x1188, 0x116c, 0x116d, 0x116e, 0x116f, 0x1170, 0x1171, 0x1191, 0x1194, 0x1172, 0x1173, 0x1174, 0x1175, 0x119e, 0x11a1];
const FINALS: [u16; 32] = [0x11d9, 0, 0x11a8, 0x11a9, 0x11aa, 0x11ab, 0x11ac, 0x11ad, 0x11ae, 0x11af, 0x11b0, 0x11b1, 0x11b2, 0x11b3, 0x11b4, 0x11b5, 0x11b6, 0x11b7, 0x11e6, 0x11b8, 0x11b9, 0x11ba, 0x11bb, 0x11bc, 0x11bd, 0x11be, 0x11bf, 0x11c0, 0x11c1, 0x11c2, 0x11eb, 0x11f0];

/// The medial sound's index among the 21 modern vowels (None: not a modern vowel).
fn medial_index(m: u16) -> Option<u32> {
    let m = u32::from(m);
    match m {
        3..=7 => Some(m - 3),
        10..=15 => Some(m - 5),
        18..=23 => Some(m - 7),
        26..=29 => Some(m - 9),
        _ => None,
    }
}

fn final_index(f: u16) -> Option<u32> {
    let f = u32::from(f);
    match f {
        1..=17 => Some(f - 1),
        19..=29 => Some(f - 2),
        _ => None,
    }
}

/// A Hangul code: a modern syllable by rule, else its sounds as conjoining letters.
fn hangul(c: u16) -> String {
    let initial = (c >> 10) & 0x1F;
    let medial = (c >> 5) & 0x1F;
    let fin = c & 0x1F;
    if (2..=20).contains(&initial) {
        if let (Some(m), Some(f)) = (medial_index(medial), final_index(fin)) {
            let code = 0xAC00 + (u32::from(initial) - 2) * 21 * 28 + m * 28 + f;
            return char::from_u32(code).map(String::from).unwrap_or_default();
        }
    }
    let mut out = String::new();
    // A lone vowel or consonant, or an old syllable: its letters.
    let mut push = |u: u16| {
        if u != 0 {
            if let Some(ch) = char::from_u32(u32::from(u)) {
                out.push(ch);
            }
        }
    };
    if initial != 1 {
        push(INITIALS[usize::from(initial)]);
    }
    if medial > 2 {
        push(MEDIALS[usize::from(medial)]);
    }
    if fin != 1 {
        push(FINALS[usize::from(fin)]);
    }
    if out.is_empty() {
        out.push('\u{25a1}');
    }
    out
}

/// Unicode → the format's code (Hangul syllables and ASCII; for writing test files and the summary).
pub fn to_hchar(c: char) -> Option<u16> {
    let u = c as u32;
    if u < 0x80 {
        return Some(u as u16);
    }
    if (0xAC00..=0xD7A3).contains(&u) {
        let s = u - 0xAC00;
        let (i, m, f) = (s / (21 * 28), (s / 28) % 21, s % 28);
        let medial = [3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 15, 18, 19, 20, 21, 22, 23, 26, 27, 28, 29][m as usize];
        let fin = if f <= 16 { f + 1 } else { f + 2 };
        return Some((0x8000 | ((i + 2) << 10) | (medial << 5) | fin) as u16);
    }
    None
}

// ───────────────────────── shapes

#[derive(Clone, Default)]
struct CharShape {
    size: u16,
    /// By language: the font, the width of the letters and the space between them (%).
    fonts: [u8; LANGS],
    scale: [u8; LANGS],
    spacing: [i8; LANGS],
    /// The ground's colour and how strong it is (%).
    shade: (u8, u8),
    color: u8,
    attr: u8,
}

fn char_shape(c: &mut Cursor) -> util::Result<CharShape> {
    let b = c.take(CHAR_SHAPE_LEN)?;
    let at = |from: usize| std::array::from_fn(|k| b[from + k]);
    Ok(CharShape { size: u16::from_le_bytes([b[0], b[1]]), fonts: at(2), scale: at(9), spacing: at(16).map(|v: u8| v as i8), shade: (b[23], b[25]), color: b[24], attr: b[26] })
}

#[derive(Clone, Default)]
struct ParaShape {
    left: u16,
    right: u16,
    indent: i16,
    line: u16,
    after: u16,
    align: u8,
    before: u16,
    tabs: Vec<TabStop>,
    /// How many columns, with a line between them, how far apart.
    columns: (u8, bool, u16),
    shade: u8,
}

fn para_shape(c: &mut Cursor) -> util::Result<ParaShape> {
    let b = c.take(PARA_SHAPE_LEN)?;
    let u = |i: usize| u16::from_le_bytes([b[i], b[i + 1]]);
    // (Stops every 1000 units are the usual ones.)
    let tabs = (0..40usize)
        .map(|k| (k, 12 + k * 4))
        .filter(|(k, at)| u(at + 2) > 0 && (b[*at] != 0 || b[at + 1] != 0 || usize::from(u(at + 2)) != 1000 * (k + 1)))
        .map(|(_, at)| TabStop { pos: util::round2(pt(i32::from(u(at + 2)))), kind: ["left", "right", "center", "decimal"][usize::from(b[at] & 3)].into(), leader: if b[at + 1] == 0 { String::new() } else { "dot".into() } })
        .collect();
    Ok(ParaShape { left: u(0), right: u(2), indent: u(4) as i16, line: u(6), after: u(8), align: b[11], before: u(12 + 160 + 11), tabs, columns: (b[172].clamp(1, 16), b[173] != 0, u(174)), shade: b[180].min(100) })
}

struct Ctx {
    /// The font names of each language.
    fonts: [Vec<String>; LANGS],
    /// The page number that stands of its own: where, its format, what is beside it.
    number: Option<(usize, &'static str, &'static str)>,
    /// The headers and footers read so far (hwpbands.rs).
    bands: crate::hwpbands::Bands,
    doc: Document,
    /// The files kept in the document, by the names its objects say.
    pictures: Vec<(String, Vec<u8>)>,
    notes: u32,
}

impl Ctx {
    /// The marks of the letters of one language.
    fn marks(&self, cs: &CharShape, slot: usize) -> Marks {
        let size = if cs.size > 0 { (pt(i32::from(cs.size)) * 2.0).round() / 2.0 } else { 0.0 };
        let effect = crate::effects::Effect { outline: (cs.attr & 0x08 != 0).then(|| ("#000000".to_string(), 0.5)), shadow: (cs.attr & 0x10 != 0).then(|| ("#b2b2b2".to_string(), size * 0.1, size * 0.1, 0.0)), glow: None, ..Default::default() };
        Marks {
            x: crate::fmtx::CharX { scale: if matches!(cs.scale[slot], 0 | 100) { 0.0 } else { f32::from(cs.scale[slot]) }, ..Default::default() },
            spacing: util::round2(size * f32::from(cs.spacing[slot]) / 100.0),
            highlight: if cs.shade.1 == 0 { String::new() } else { tint(COLORS.get(usize::from(cs.shade.0)).copied().filter(|c| !c.is_empty()).unwrap_or("#000000"), u32::from(cs.shade.1.min(100))) },
            effect: effect.text(),
            italic: cs.attr & 0x01 != 0,
            bold: cs.attr & 0x02 != 0,
            underline: if cs.attr & 0x04 != 0 { "single".into() } else { String::new() },
            sup: cs.attr & 0x20 != 0,
            sub: cs.attr & 0x40 != 0,
            size,
            font: self.fonts[slot].get(usize::from(cs.fonts[slot])).or_else(|| self.fonts[0].get(usize::from(cs.fonts[0]))).cloned().unwrap_or_default(),
            color: COLORS.get(usize::from(cs.color)).copied().unwrap_or("").to_string(),
            ..Default::default()
        }
    }
}

/// The picture behind the text: its name at 24, whether it is in the document (2) at 280, how it lies
/// at 288, how many bytes it has at 320 and those after that.
fn background(data: &[u8], doc: &mut Document) {
    let at = |i: usize| data.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    let (Some(2), Some(fit), Some(size), Some(bright)) = (at(280), at(288), at(320), at(12)) else { return };
    let Some(file) = data.get(324..).and_then(|d| d.get(..size as usize)).filter(|f| !f.is_empty()) else { return };
    let name = narrow_text(&data[24..280]);
    let src = super::hwp_object::shown(file, &name).0;
    if !src.starts_with("data:image/") {
        return;
    }
    let x = &mut doc.look.x;
    x.picture = src;
    x.picture_fit = match fit {
        1 => "center",
        3 => "",
        _ => "tile",
    }
    .into();
    x.picture_strength = Some(bright as i32).filter(|b| (1..=100).contains(b)).map_or(0, |b| (100 - b).max(1) as u32);
    x.background_pages = "first".into();
}

pub fn read(bytes: &[u8]) -> util::Result<Document> {
    if !is_hwp3(bytes) {
        return Err("not an HWP 3 document".into());
    }
    let mut c = Cursor { data: bytes, at: SIGNATURE.len(), depth: 0 };
    let info = c.take(INFO_LEN)?.to_vec();
    let u = |i: usize| u16::from_le_bytes([info[i], info[i + 1]]);
    if u(96) != 0 {
        return Err("this HWP 3 document is password-protected; remove the password and open it again".into());
    }
    let compressed = info[124] != 0;
    let info_block = usize::from(u(126));
    let mut doc = Document::new();
    // (How long the sheet is stands before how wide.)
    let (w, h) = (mm(u(8)), mm(u(6)));
    if w > 10.0 && h > 10.0 {
        let landscape = info[5] != 0;
        doc.page.width = if landscape { w.max(h) } else { w };
        doc.page.height = if landscape { w.min(h) } else { h };
        doc.page.margin_top = mm(u(10)).max(0.0);
        doc.page.margin_bottom = mm(u(12));
        doc.page.margin_left = mm(u(14));
        doc.page.margin_right = mm(u(16));
        let (head, foot) = (mm(u(18)), mm(u(20)));
        // The header and footer lengths sit inside the margins.
        if head > 0.0 {
            doc.page.header_distance = (doc.page.margin_top).max(1.0);
            doc.page.margin_top += head;
        }
        if foot > 0.0 {
            doc.page.footer_distance = doc.page.margin_bottom.max(1.0);
            doc.page.margin_bottom += foot;
        }
    }
    doc.page.start_number = u32::from(u(98).max(1));
    // The room round the notes' line (the usual is 3, 2 and 1 mm).
    let room = |i: usize, usual: i32| Some(i32::from(u(i))).filter(|v| *v > 0 && (*v - usual).abs() > 1).map_or(0.0, |v| util::round2(pt(v)));
    let notes = crate::pagex::NoteLook { above: room(104, 213), below: room(106, 142), between: room(108, 71), ..Default::default() };
    doc.look.x.notes = (notes != Default::default()).then_some(notes);
    // The page's border stands round the text.
    if let Some(line) = [None, Some("0.35pt solid #000000"), Some("1.15pt solid #000000"), Some("0.35pt dotted #000000"), Some("1.4pt double #000000")].get(usize::from(u(120))).copied().unwrap_or(Some("0.35pt solid #000000")) {
        doc.page.x.borders = vec![line.to_string(); 4];
        doc.page.x.border_text = true;
        let space = util::round2(pt(i32::from(u(112))));
        doc.page.x.border_space = if (space - 24.0).abs() < 0.3 { 0.0 } else { space };
    }
    let mut summary = Cursor { data: c.take(SUMMARY_LEN)?, at: 0, depth: 0 };
    doc.meta.title = summary.hchars(56)?;
    doc.meta.subject = summary.hchars(56)?;
    doc.meta.author = summary.hchars(56)?;
    let _date = summary.hchars(56)?;
    let k1 = summary.hchars(56)?;
    let k2 = summary.hchars(56)?;
    doc.meta.keywords = [k1, k2].into_iter().filter(|k| !k.is_empty()).collect::<Vec<_>>().join(", ");
    c.skip(info_block)?;
    let rest = if compressed {
        let mut out = Vec::new();
        flate2::read::DeflateDecoder::new(&bytes[c.at..]).read_to_end(&mut out).map_err(|e| format!("the HWP 3 document is damaged: {e}"))?;
        out
    } else {
        bytes[c.at..].to_vec()
    };
    let mut c = Cursor { data: &rest, at: 0, depth: 0 };
    // Fonts: seven languages, each a count and names of 40 bytes.
    let mut fonts: [Vec<String>; LANGS] = Default::default();
    for names in &mut fonts {
        let n = usize::from(c.u16()?);
        for _ in 0..n {
            let raw = c.take(40)?;
            names.push(narrow_text(raw));
        }
    }
    // Styles: name (20 bytes), character shape, paragraph shape.
    let styles = c.u16()?;
    for _ in 0..styles {
        c.skip(20 + CHAR_SHAPE_LEN + PARA_SHAPE_LEN)?;
    }
    // The pictures stand behind the text that names them: it is read once to get there, then in earnest.
    // The usual text: 10 points, lines of 160 %, nothing between the paragraphs.
    let font = fonts[0].first().cloned().unwrap_or_default();
    doc.styles.push(StyleSpec { id: "p".into(), align: "justify".into(), space_before: Some(0.0), space_after: Some(0.0), line_height: Some(1.6), line_rule: "em".into(), ..Default::default() });
    (doc.look.font, doc.look.font_size) = (font, 10.0);
    doc.look.x.half_spaces = true;
    doc.look.x.lists_in_text = true;
    let mut ctx = Ctx { fonts, number: None, bands: Default::default(), doc: doc.clone(), pictures: Vec::new(), notes: 0 };
    let begin = c.at;
    paragraph_list(&mut c, &mut ctx)?;
    let mut pictures = Vec::new();
    while let (Ok(tag), Ok(size)) = (c.u32(), c.u32()) {
        if tag == 0 || tag == 0x8000_0000 {
            break;
        }
        // (A document cut short keeps what came before.)
        let Ok(data) = c.take(size as usize) else { break };
        match tag {
            1 if size > 32 => pictures.extend(drawing::embedded(data)),
            2 => pictures.extend(drawing::objects(data)),
            6 => background(data, &mut doc),
            _ => {}
        }
    }
    let mut ctx = Ctx { fonts: ctx.fonts, number: None, bands: Default::default(), doc, pictures, notes: 0 };
    let blocks = paragraph_list(&mut Cursor { data: &rest, at: begin, depth: 0 }, &mut ctx)?;
    let mut doc = ctx.doc;
    doc.blocks = blocks;
    let mut own = ctx.bands.section(0, &mut doc);
    if doc.different_odd_even {
        let mut page = PageSetup::a4();
        page.x.own = Some(Box::new(own));
        ctx.bands.finish(&doc, std::iter::once(&mut page));
        own = page.x.own.map(|o| *o).unwrap_or_default();
    }
    (doc.header, doc.footer) = (own.header.unwrap_or_default(), own.footer.unwrap_or_default());
    (doc.even_header, doc.even_footer) = (own.even_header.unwrap_or_default(), own.even_footer.unwrap_or_default());
    if let Some((place, format, side)) = ctx.number {
        doc.page.x.number_format = super::hwpdoc::page_format(format);
        let mut own = crate::pagex::SectionParts { header: Some(std::mem::take(&mut doc.header)), footer: Some(std::mem::take(&mut doc.footer)), even_header: doc.different_odd_even.then(|| std::mem::take(&mut doc.even_header)), even_footer: doc.different_odd_even.then(|| std::mem::take(&mut doc.even_footer)), ..Default::default() };
        let place = ["", "TOP_LEFT", "TOP_CENTER", "TOP_RIGHT", "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT", "TOP_OUTSIDE", "BOTTOM_OUTSIDE"].get(place).copied().unwrap_or("");
        super::hwpdoc::page_number(&mut own, std::iter::once(&mut doc.blocks[..]), place, side);
        (doc.header, doc.footer) = (own.header.unwrap_or_default(), own.footer.unwrap_or_default());
        (doc.even_header, doc.even_footer) = (own.even_header.unwrap_or_default(), own.even_footer.unwrap_or_default());
    }
    super::hwp_lines::number(&mut doc);
    if doc.blocks.is_empty() {
        doc.blocks.push(Block::para("p", ""));
    }
    Ok(doc)
}

/// What an object is put into: the paragraph's text so far, and what comes before and after it.
fn holder(p: &mut Paragraph) -> ParaOut {
    let mut out = ParaOut::new(Paragraph::default());
    out.inlines = std::mem::take(&mut p.inlines);
    out
}

/// Paragraphs up to the empty one that ends the list.
fn paragraph_list(c: &mut Cursor, ctx: &mut Ctx) -> util::Result<Vec<Block>> {
    c.depth += 1;
    if c.depth > 32 {
        return Err("the HWP 3 document nests too deeply".into());
    }
    let mut out = Vec::new();
    let mut last_shape = ParaShape::default();
    let mut columns = None;
    let mut places = super::hwp_lines::Places::default();
    // The paragraph before says that a page ends with it.
    let mut page_ends = false;
    loop {
        let reuse = c.u8()?;
        let chars = usize::from(c.u16()?);
        let lines = usize::from(c.u16()?);
        let has_shapes = c.u8()?;
        let etc = c.u8()?;
        c.skip(4 + 1)?; // control flags, style number
        let rep = char_shape(c)?;
        if chars == 0 {
            c.skip(lines * LINE_INFO_LEN)?;
            break;
        }
        if reuse == 0 {
            last_shape = para_shape(c)?;
        }
        // (Where each line stood when the file was saved: where the text ran over, not a break anyone made.)
        let stood: Vec<super::hwp_lines::Line> = c.take(lines * LINE_INFO_LEN)?.chunks(LINE_INFO_LEN).map(|l| (i64::from(u16::from_le_bytes([l[6], l[7]])) * 4, i64::from(u16::from_le_bytes([l[4], l[5]])) * 4)).collect();
        let mut shapes: Vec<CharShape> = Vec::new();
        if has_shapes != 0 {
            for i in 0..chars {
                let same = c.u8()?;
                let shape = if same == 0 { char_shape(c)? } else if i == 0 { rep.clone() } else { shapes[i - 1].clone() };
                shapes.push(shape);
            }
        }
        let shape_at = |i: usize| shapes.get(i).cloned().unwrap_or_else(|| rep.clone());
        let mut p = Paragraph { style: "p".into(), ..Default::default() };
        p.x.widows = true;
        let s = &last_shape;
        p.indent_left = pt(i32::from(s.left));
        p.indent_right = pt(i32::from(s.right));
        p.indent_first = pt(i32::from(s.indent));
        p.space_after = (s.after > 0).then(|| pt(i32::from(s.after)));
        p.space_before = (s.before > 0).then(|| pt(i32::from(s.before)));
        if s.line & 0x8000 != 0 {
            (p.x.line_rule, p.x.line_pt) = ("exact".into(), util::round2(pt(i32::from(s.line & 0x7FFF))));
        } else if s.line > 0 && s.line != 160 {
            (p.x.line_rule, p.line_height) = ("em".into(), Some(util::round2(f32::from(s.line) / 100.0)));
        }
        p.tabs.clone_from(&s.tabs);
        if s.shade > 0 {
            p.shading = tint("#000000", u32::from(s.shade));
        }
        // Other columns from here on: a new section on the same page.
        if c.depth == 1 && columns != Some(s.columns) {
            if columns.is_some() {
                out.push(Block::SectionBreak { page: ctx.doc.page.clone() });
                ctx.doc.page.continuous = true;
                ctx.doc.page.start_number = 1;
                places.columns();
            }
            let (n, line, gap) = s.columns;
            (ctx.doc.page.columns, ctx.doc.page.column_line) = (n, line && n > 1);
            if n > 1 {
                ctx.doc.page.column_gap = mm(gap);
            }
            columns = Some(s.columns);
        }
        p.align = match s.align {
            1 => "left",
            2 => "right",
            3 => "center",
            0 | 4..=6 => "justify",
            _ => "",
        }
        .to_string();
        p.page_break_before = page_ends || etc & 0x01 != 0;
        page_ends = etc & 0x02 != 0;
        if c.depth == 1 {
            ctx.bands.paragraph(p.page_break_before && !out.is_empty(), None);
        }
        let mut extra: Vec<Block> = Vec::new();
        // The captions of its objects.
        let mut after: Vec<Block> = Vec::new();
        // A table that stands beside the text belongs to this paragraph, which then stays.
        let mut anchor = false;
        let mut slot = 0;
        let mut i = 0;
        while i < chars {
            let code = c.u16()?;
            let at = i;
            match code {
                13 => break,
                32.. => {
                    i += 1;
                    let text = hchar_text(code);
                    slot = text.chars().next().map_or(slot, |c| crate::hwplook::slot(c, slot));
                    crate::import::push_text(&mut p.inlines, &text, &ctx.marks(&shape_at(at), slot));
                }
                1..=4 | 12 | 27 | 29 => {
                    let len = c.u32()? as usize;
                    c.u16()?;
                    c.skip(len)?;
                    i += 4;
                }
                5 => {
                    c.u32()?;
                    c.u16()?;
                    c.skip(2 + 4 + 2 + 22)?;
                    let lens = [c.u32()?, c.u32()?, c.u32()?, c.u32()?];
                    c.skip(lens.iter().map(|l| *l as usize).sum())?;
                    i += 4;
                }
                6 => {
                    c.u32()?;
                    c.u16()?;
                    let name = c.hchars(16)?;
                    c.u16()?;
                    if p.bookmark.is_empty() {
                        p.bookmark = name;
                    }
                    i += 4;
                }
                7 => {
                    c.skip(40 * 2 + 2)?;
                    i += 42;
                }
                8 => {
                    c.skip(40 * 2 + 6 * 2 + 2)?;
                    p.inlines.push(Inline::Field { field: "date".into() });
                    i += 48;
                }
                9 => {
                    c.skip(6)?;
                    p.inlines.push(Inline::Tab);
                    i += 4;
                }
                10 => {
                    // (The line's space under it: what its letters' height leaves of the line's.)
                    let s = &last_shape;
                    let gap = if s.line & 0x8000 == 0 { pt(i32::from(rep.size)) * (f32::from(s.line) / 100.0 - 1.0).max(0.0) } else { 0.0 };
                    let host = super::hwp_table::Host { align: p.align.clone(), above: pt(i32::from(s.before)), below: pt(i32::from(s.after)), gap, left: pt(i32::from(s.left)) };
                    let mut made = holder(&mut p);
                    let boxed = text_box(c, ctx, &host, &mut made)?;
                    p.inlines = made.inlines;
                    out.append(&mut made.blocks);
                    after.append(&mut made.after);
                    match boxed {
                        Some(Block::Table(t)) if t.x.place.anchored => {
                            out.push(Block::Table(t));
                            anchor = true;
                        }
                        Some(Block::Table(mut t)) if t.x.place.as_char => {
                            t.x.place.beside = !p.plain().trim().is_empty() || extra.last().is_some_and(|b| matches!(b, Block::Table(t) if t.x.place.as_char));
                            extra.push(Block::Table(t));
                        }
                        Some(block) => extra.push(block),
                        None => {}
                    }
                    i += 4;
                }
                11 => {
                    let mut made = holder(&mut p);
                    drawing::picture(c, ctx, &mut made)?;
                    p.inlines = made.inlines;
                    out.append(&mut made.blocks);
                    after.append(&mut made.after);
                    i += 4;
                }
                14 => {
                    let mut made = holder(&mut p);
                    drawing::line(c, ctx, &mut made)?;
                    p.inlines = made.inlines;
                    i += 4;
                }
                15 => {
                    c.skip(4 + 2 + 8)?;
                    paragraph_list(c, ctx)?;
                    i += 4;
                }
                16 => {
                    c.skip(4 + 2 + 8)?;
                    let kind = c.u8()?;
                    let where_ = c.u8()?;
                    let blocks = paragraph_list(c, ctx)?;
                    p.inlines.extend(ctx.bands.take(kind != 0, u32::from(where_).min(2), blocks));
                    i += 4;
                }
                17 => {
                    c.skip(4 + 2 + 8)?;
                    let _number = c.u16()?;
                    let kind = c.u16()?;
                    c.u16()?;
                    let blocks = paragraph_list(c, ctx)?;
                    ctx.notes += 1;
                    let id = format!("h3n{}", ctx.notes);
                    let endnote = kind == 1;
                    if endnote {
                        ctx.doc.endnotes.push(Note { id: id.clone(), blocks });
                    } else {
                        ctx.doc.footnotes.push(Note { id: id.clone(), blocks });
                    }
                    p.inlines.push(Inline::Note { id, endnote });
                    i += 4;
                }
                18..=21 => {
                    let (kind, value) = (c.u16()?, c.u16()?);
                    c.u16()?;
                    i += 4;
                    match (code, kind) {
                        (18, 0) => p.inlines.push(Inline::Field { field: "page".into() }),
                        (18, 3..=5) => {
                            if let Some(label) = super::hwp_table::number_label(kind.into()) {
                                p.inlines.push(Inline::Field { field: format!("seq:{label}:{value}") });
                            }
                        }
                        (19, 0) => p.inlines.push(Inline::Field { field: format!("newnum:page:{value}") }),
                        (20, _) => ctx.number = Some((kind.into(), ["decimal", "upper-roman", "lower-roman"][usize::from(value % 3)], if value > 2 { "-" } else { "" })),
                        (21, 1) => {
                            let bits = u32::from(value & 3) | u32::from(value & 4) << 3 | u32::from(value & 8);
                            p.inlines.push(Inline::Field { field: crate::export::hwpplan::hidden_names(bits) });
                        }
                        _ => {}
                    }
                }
                22 => {
                    let raw = c.take(20)?.to_vec();
                    c.u16()?;
                    let units: Vec<u16> = raw.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).take_while(|u| *u != 0).collect();
                    let name: String = units.iter().map(|u| hchar_text(*u)).collect();
                    if !name.trim().is_empty() {
                        p.inlines.push(Inline::Field { field: format!("merge:{}", name.trim()) });
                    }
                    i += 12;
                }
                23 => {
                    let composed = c.hchars(3)?;
                    c.u16()?;
                    crate::import::push_text(&mut p.inlines, composed.chars().next().map(String::from).as_deref().unwrap_or(""), &ctx.marks(&shape_at(at), slot));
                    i += 5;
                }
                24 => {
                    c.skip(4)?;
                    crate::import::push_text(&mut p.inlines, "-", &ctx.marks(&shape_at(at), slot));
                    i += 3;
                }
                25 => {
                    c.skip(4)?;
                    i += 3;
                }
                26 => {
                    c.skip(60 * 2 * 2 + 2 + 2)?;
                    i += 123;
                }
                28 => {
                    c.skip(2 + 1 + 1 + 7 * 2 + 7 * 2 + 14 * 2 + 2)?;
                    i += 32;
                }
                30 | 31 => {
                    c.u16()?;
                    crate::import::push_text(&mut p.inlines, "\u{a0}", &ctx.marks(&shape_at(at), slot));
                    i += 2;
                }
                _ => i += 1,
            }
        }
        // Text boxes and tables stand after their paragraph; an empty anchor paragraph goes.
        // (What an empty paragraph's line is as high as, and what is typed there looks like.)
        let m = ctx.marks(&shape_at(chars - 1), 0);
        p.x.mark_size = if m.size == ctx.doc.look.font_size { 0.0 } else { m.size };
        p.x.mark_font = if m.font == ctx.doc.look.font { String::new() } else { m.font };
        let from = out.len();
        let anchor_only = p.plain().trim().is_empty() && !extra.is_empty() && !anchor && p.inlines.iter().all(|i| matches!(i, Inline::Text(_)));
        if !anchor_only {
            out.push(Block::Paragraph(p));
        } else if p.page_break_before && !out.is_empty() {
            out.push(Block::PageBreak);
        }
        out.append(&mut after);
        out.extend(extra);
        if c.depth == 1 {
            places.paragraph(&mut out[from..], &stood);
        }
    }
    c.depth -= 1;
    places.finish(std::iter::once(&mut out[..]));
    Ok(out)
}

/// A colour so many hundredths strong.
fn tint(color: &str, shade: u32) -> String {
    let (r, g, b) = util::rgb(color).unwrap_or_default();
    let part = |v: u8| 255 - ((255 - u32::from(v)) * shade / 100);
    format!("#{:02x}{:02x}{:02x}", part(r), part(g), part(b))
}

/// The ground of a cell (or a text box) from its colour and how strong it is.
fn shade(cell: &[u8]) -> String {
    let name = COLORS.get(usize::from(u16::from_le_bytes([cell[2], cell[3]]))).copied().filter(|c| !c.is_empty()).unwrap_or("#000000");
    if cell[24] == 0 { String::new() } else { tint(name, u32::from(cell[24].min(100))) }
}

/// Code 10: a table (given back), or a text box, an equation, a button (put into the paragraph).
fn text_box(c: &mut Cursor, ctx: &mut Ctx, host: &super::hwp_table::Host, out: &mut ParaOut) -> util::Result<Option<Block>> {
    use super::hwp_table::{RawCaption, RawCell, RawPlace, RawTable};
    c.skip(6)?;
    let info = c.take(84)?.to_vec();
    let n = |i: usize| u16::from_le_bytes([info[i], info[i + 1]]);
    let room = |i: usize| [0, 2, 4, 6].map(|k| i64::from(n(i + k)) * 4);
    let kind = n(78);
    let count = usize::from(n(80));
    if count == 0 || count > 10_000 {
        return Err("the HWP 3 document has a damaged table".into());
    }
    let mut cells = Vec::with_capacity(count);
    for _ in 0..count {
        cells.push(c.take(27)?.to_vec());
    }
    let mut contents = Vec::with_capacity(count);
    for _ in 0..count {
        contents.push(paragraph_list(c, ctx)?);
    }
    let caption = paragraph_list(c, ctx)?;
    if kind != 0 && count == 1 {
        drawing::boxed(info, &cells[0], contents.pop().unwrap_or_default(), caption, ctx, out);
        return Ok(None);
    }
    // Distances have -1, -2, -3 for left (top), right (bottom), centre.
    let spot = |i: usize| match n(i) as i16 {
        -1 => (0, 0),
        -2 => (2, 0),
        -3 => (1, 0),
        v => (0, i64::from(v) * 4),
    };
    let ((align_h, x), (align_v, y)) = (spot(10), spot(12));
    let mut raw = RawTable {
        pad: room(34),
        split: 2,
        place: RawPlace {
            as_char: info[8] == 0,
            rel_h: [3, 3, 1, 0][usize::from(info[8] & 3)],
            rel_v: [2, 2, 1, 0][usize::from(info[8] & 3)],
            wrap: [1, 2, 0, 0][usize::from(info[9] & 3)],
            in_text: true,
            align_h,
            align_v,
            x,
            y,
            outer: room(18),
            width: i64::from(n(42)) * 4,
            height: i64::from(n(44)) * 4,
            ..Default::default()
        },
        ..Default::default()
    };
    // The grid from where the cells begin, and the far edges of the table. A cell ends where the next one
    // beside it (under it) begins: its own width may be a little off.
    let at = |k: usize, i: usize| i64::from(u16::from_le_bytes([cells[k][i], cells[k][i + 1]])) * 4;
    let boxes: Vec<[i64; 4]> = (0..count).map(|k| [at(k, 4), at(k, 6), at(k, 4) + at(k, 8), at(k, 6) + at(k, 10)]).collect();
    let edges = |from: usize, to: usize| {
        let mut list: Vec<i64> = boxes.iter().map(|b| b[from]).chain(boxes.iter().map(|b| b[to]).max()).collect();
        list.sort_unstable();
        list.dedup();
        list
    };
    let (xs, ys) = (edges(0, 2), edges(1, 3));
    let index = |list: &[i64], v: i64| list.iter().position(|x| *x == v).unwrap_or(0);
    let next = |b: &[i64; 4], across: bool| {
        let (a, o) = if across { (0, 1) } else { (1, 0) };
        let from = (b[a + 2] - 40).max(b[a] + 1);
        boxes.iter().filter(|c| c[a] >= from && c[o] < b[o + 2] && c[o + 2] > b[o]).map(|c| c[a]).min()
    };
    let mut header = super::hwpdoc::Header::default();
    let line = |kind: u8| match kind {
        1 => "0.34pt solid #000000",
        2 => "1.13pt solid #000000",
        3 => "0.34pt dotted #000000",
        4 => "1.42pt double #000000",
        _ => "none",
    };
    let mut taken = std::collections::HashSet::new();
    let mut order: Vec<usize> = (0..count).collect();
    order.sort_by_key(|k| (boxes[*k][1], boxes[*k][0]));
    raw.rows = ys.len().saturating_sub(1).max(1);
    for k in order {
        let (b, own) = (boxes[k], &cells[k]);
        let (row, col) = (index(&ys, b[1]), index(&xs, b[0]));
        let mut colspan = next(&b, true).map_or(xs.len() - 1, |v| index(&xs, v)).saturating_sub(col).max(1);
        let mut rowspan = next(&b, false).map_or(ys.len() - 1, |v| index(&ys, v)).saturating_sub(row).max(1);
        // (Some files lay cells over others: what is taken stays.)
        if taken.contains(&(row, col)) {
            continue;
        }
        colspan = (1..colspan).find(|d| taken.contains(&(row, col + d))).unwrap_or(colspan);
        rowspan = (1..rowspan).find(|d| (0..colspan).any(|e| taken.contains(&(row + d, col + e)))).unwrap_or(rowspan);
        taken.extend((0..rowspan).flat_map(|r| (0..colspan).map(move |e| (row + r, col + e))));
        let cross = if own[25] & 3 != 0 { line(1) } else { "" };
        let prop = u16::from(own[25] & 1) << 6 | u16::from(own[25] & 2) << 2;
        let color = shade(own);
        // (The file has them left, right, top, bottom.)
        let sides: Vec<String> = [22, 21, 23, 20].map(|i| line(own[i]).to_string()).to_vec();
        header.fills.insert(k + 1, super::hwpdoc::Fill { color, borders: sides.iter().any(|s| s != "none"), sides, x: super::hwp_table::cross(prop, cross) });
        raw.cells.push(RawCell { row, col, rowspan: rowspan as u32, colspan: colspan as u32, width: b[2] - b[0], height: b[3] - b[1], valign: own[19].min(2), fill: k + 1, blocks: std::mem::take(&mut contents[k]), ..Default::default() });
    }
    if !super::hwp_table::caption_line(&caption).is_empty() {
        raw.caption = Some(RawCaption { side: [3, 2, 0, 1][usize::from(n(70) & 3)], width: i64::from(n(46)) * 4, gap: 0, blocks: caption, ..Default::default() });
    }
    let mapper = super::hwpdoc::Mapper::new(&header);
    let mut table = super::hwp_table::table(&mapper, raw, host, &Default::default());
    // (Its cells have the columns from the grid, not from their own widths.)
    if table.widths.len() == xs.len() - 1 {
        table.widths = xs.windows(2).map(|w| util::round2((w[1] - w[0]) as f32 / super::hwpdoc::UNIT_PT)).collect();
    }
    Ok(Some(Block::Table(table)))
}

#[cfg(test)]
pub mod build {
    //! A small HWP 3 writer for the tests: paragraphs with shapes, a table and an embedded picture.
    use super::*;

    pub enum Part<'a> {
        Text(&'a str, u8, u16),
        Tab,
        Table(Vec<Vec<&'a str>>),
        Picture(&'a [u8], u16, u16),
        Footnote(&'a str),
        Merge(&'a str),
        /// The letters of the end of the paragraph, and whether a page ends with it.
        Last(u16, bool),
    }

    fn hchars(s: &str) -> Vec<u16> {
        s.chars().map(|c| to_hchar(c).unwrap_or(0x3F)).collect()
    }

    fn char_shape(out: &mut Vec<u8>, size: u16, font: u8, color: u8, attr: u8) {
        let mut b = vec![0u8; CHAR_SHAPE_LEN];
        b[0..2].copy_from_slice(&size.to_le_bytes());
        b[2..9].fill(font);
        b[9..16].fill(100);
        b[24] = color;
        b[26] = attr;
        out.extend(b);
    }

    fn para_shape(out: &mut Vec<u8>, left: u16, align: u8) {
        let mut b = vec![0u8; PARA_SHAPE_LEN];
        b[0..2].copy_from_slice(&left.to_le_bytes());
        b[6..8].copy_from_slice(&160u16.to_le_bytes());
        b[11] = align;
        out.extend(b);
    }

    fn end(out: &mut Vec<u8>) {
        out.extend([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        char_shape(out, 250, 0, 0, 0);
    }

    pub fn paragraph(out: &mut Vec<u8>, parts: &[Part], left: u16, align: u8, pics: &mut Vec<Vec<u8>>) {
        let mut units: Vec<(u16, Option<(u8, u16)>, Vec<u8>)> = Vec::new();
        let (mut last, mut page_ends) = (250, false);
        for part in parts {
            match part {
                Part::Text(text, attr, size) => {
                    for u in hchars(text) {
                        units.push((u, Some((*attr, *size)), Vec::new()));
                    }
                }
                Part::Last(size, ends) => (last, page_ends) = (*size, *ends),
                Part::Tab => {
                    let mut d = Vec::new();
                    d.extend(0u16.to_le_bytes());
                    d.extend(0u16.to_le_bytes());
                    d.extend(9u16.to_le_bytes());
                    units.push((9, None, d));
                }
                Part::Merge(name) => {
                    let mut d = vec![0u8; 20];
                    for (i, u) in hchars(name).into_iter().take(9).enumerate() {
                        d[i * 2..i * 2 + 2].copy_from_slice(&u.to_le_bytes());
                    }
                    d.extend(22u16.to_le_bytes());
                    units.push((22, None, d));
                }
                Part::Footnote(text) => {
                    let mut d = vec![0u8; 4];
                    d.extend(17u16.to_le_bytes());
                    d.extend([0u8; 8]);
                    d.extend(1u16.to_le_bytes());
                    d.extend(0u16.to_le_bytes());
                    d.extend(0u16.to_le_bytes());
                    paragraph(&mut d, &[Part::Text(text, 0, 250)], 0, 1, pics);
                    end(&mut d);
                    units.push((17, None, d));
                }
                Part::Table(rows) => {
                    let mut d = vec![0u8; 4];
                    d.extend(10u16.to_le_bytes());
                    d.extend([0u8; 8 + 34 + 16 + 4 + 12 + 4]);
                    d.extend(0u16.to_le_bytes());
                    let count = rows.iter().map(Vec::len).sum::<usize>() as u16;
                    d.extend(count.to_le_bytes());
                    d.extend(0u16.to_le_bytes());
                    for (r, row) in rows.iter().enumerate() {
                        for (k, _) in row.iter().enumerate() {
                            let mut cell = vec![0u8; 27];
                            cell[4..6].copy_from_slice(&((k as u16) * 3000).to_le_bytes());
                            cell[6..8].copy_from_slice(&((r as u16) * 800).to_le_bytes());
                            cell[8..10].copy_from_slice(&3000u16.to_le_bytes());
                            cell[10..12].copy_from_slice(&800u16.to_le_bytes());
                            d.extend(cell);
                        }
                    }
                    for row in rows {
                        for text in row {
                            paragraph(&mut d, &[Part::Text(text, 0, 250)], 0, 1, pics);
                            end(&mut d);
                        }
                    }
                    end(&mut d);
                    units.push((10, None, d));
                }
                Part::Picture(bytes, w, h) => {
                    pics.push(bytes.to_vec());
                    let mut d = vec![0u8; 4];
                    d.extend(11u16.to_le_bytes());
                    d.extend(0u32.to_le_bytes());
                    d.extend([0u8; 4 + 34]);
                    d.extend(w.to_le_bytes());
                    d.extend(h.to_le_bytes());
                    d.extend([0u8; 12 + 4 + 12]);
                    d.push(2);
                    d.extend([0u8; 8]);
                    let mut path = vec![0u8; 256];
                    let name = format!("HWP{}", pics.len());
                    path[..name.len()].copy_from_slice(name.as_bytes());
                    d.extend(path);
                    d.extend([0u8; 9]);
                    end(&mut d);
                    units.push((11, None, d));
                }
            }
        }
        units.push((13, None, Vec::new()));
        let wsize = |u: u16| -> u16 {
            match u {
                9 | 10 | 11 | 17 => 4,
                22 => 12,
                _ => 1,
            }
        };
        let nch: u16 = units.iter().map(|(u, ..)| wsize(*u)).sum();
        out.push(0);
        out.extend(nch.to_le_bytes());
        out.extend(1u16.to_le_bytes());
        out.push(1);
        out.push(if page_ends { 2 } else { 0 });
        out.extend([0u8; 5]);
        char_shape(out, last, 0, 0, 0);
        para_shape(out, left, align);
        out.extend([0u8; LINE_INFO_LEN]);
        for (u, shape, _) in &units {
            match shape {
                Some((attr, size)) => {
                    out.push(0);
                    char_shape(out, *size, 0, if *attr & 0x80 != 0 { 4 } else { 0 }, *attr & 0x7f);
                }
                None => out.push(1),
            }
            for _ in 1..wsize(*u) {
                out.push(1);
            }
        }
        for (u, _, data) in &units {
            out.extend(u.to_le_bytes());
            out.extend(data);
        }
    }

    /// A whole document; `compress` deflates the part after the summary.
    pub fn document(title: &str, paragraphs: &[(Vec<Part>, u16, u8)], compress: bool) -> Vec<u8> {
        let mut out = SIGNATURE.to_vec();
        let mut info = vec![0u8; INFO_LEN];
        info[8..10].copy_from_slice(&14882u16.to_le_bytes());
        info[6..8].copy_from_slice(&21047u16.to_le_bytes());
        info[10..12].copy_from_slice(&1417u16.to_le_bytes());
        info[14..16].copy_from_slice(&2126u16.to_le_bytes());
        info[124] = u8::from(compress);
        out.extend(info);
        let mut summary = vec![0u8; SUMMARY_LEN];
        for (i, u) in hchars(title).into_iter().take(55).enumerate() {
            summary[i * 2..i * 2 + 2].copy_from_slice(&u.to_le_bytes());
        }
        out.extend(summary);
        let mut body = Vec::new();
        for lang in 0..LANGS {
            body.extend(1u16.to_le_bytes());
            let mut name = vec![0u8; 40];
            let font = if lang == 0 { "바탕" } else { "Batang" };
            for (i, u) in hchars(font).into_iter().enumerate() {
                if lang == 0 { name[i * 2..i * 2 + 2].copy_from_slice(&u.to_be_bytes()) } else { name[i] = u as u8 }
            }
            body.extend(name);
        }
        body.extend(0u16.to_le_bytes());
        let mut pics = Vec::new();
        for (parts, left, align) in paragraphs {
            paragraph(&mut body, parts, *left, *align, &mut pics);
        }
        end(&mut body);
        for (i, pic) in pics.iter().enumerate() {
            body.extend(1u32.to_le_bytes());
            body.extend((pic.len() as u32 + 32).to_le_bytes());
            let mut name = vec![0u8; 16];
            let n = format!("HWP{}", i + 1);
            name[..n.len()].copy_from_slice(n.as_bytes());
            body.extend(name);
            let mut kind = vec![0u8; 16];
            kind[..3].copy_from_slice(b"png");
            body.extend(kind);
            body.extend(pic);
        }
        body.extend(0u32.to_le_bytes());
        body.extend(0u32.to_le_bytes());
        if compress {
            use std::io::Write;
            let mut z = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
            z.write_all(&body).unwrap();
            out.extend(z.finish().unwrap());
        } else {
            out.extend(body);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::build::*;
    use super::*;

    #[test]
    fn hangul_converts_by_rule() {
        for s in ["가", "한", "글", "똠", "힣", "뷁", "와"] {
            let c = s.chars().next().unwrap();
            assert_eq!(hchar_text(to_hchar(c).unwrap()), s);
        }
        // Lone letters and the national set.
        assert_eq!(hchar_text(0x8841), "\u{1100}");
        assert_eq!(hchar_text(0x4000), "伽");
    }

    #[test]
    fn empty_paragraphs_keep_their_letters_and_pages_end_where_they_end() {
        let bytes = document(
            "표지",
            &[
                (vec![Part::Text("표지", 0, 250)], 0, 1),
                (vec![Part::Last(800, false)], 0, 1),
                (vec![Part::Last(250, true)], 0, 1),
                (vec![Part::Text("본문", 0, 250)], 0, 1),
            ],
            false,
        );
        let doc = crate::import("old.hwp", &bytes).unwrap();
        let paras: Vec<_> = doc.blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p) } else { None }).collect();
        assert_eq!(paras.len(), 4);
        assert_eq!(paras.iter().map(|p| p.x.mark_size).collect::<Vec<_>>(), [0.0, 32.0, 0.0, 0.0]);
        assert_eq!(paras.iter().map(|p| p.page_break_before).collect::<Vec<_>>(), [false, false, false, true]);
    }

    #[test]
    fn reads_text_shapes_tables_pictures_and_notes() {
        let png = crate::util::parse_data_url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==").unwrap().1;
        for compress in [false, true] {
            let bytes = document(
                "보고서",
                &[
                    (vec![Part::Text("안녕하세요 ", 0, 250), Part::Text("굵게", 0x02, 300), Part::Tab, Part::Text("기울임", 0x81, 250)], 0, 3),
                    (vec![Part::Text("Dear ", 0, 250), Part::Merge("이름"), Part::Footnote("각주 내용")], 900, 1),
                    (vec![Part::Table(vec![vec!["가", "나"], vec!["다", "라"]])], 0, 0),
                    (vec![Part::Picture(&png, 1800, 900)], 0, 3),
                ],
                compress,
            );
            let doc = crate::import("old.hwp", &bytes).unwrap();
            assert_eq!(doc.meta.title, "보고서");
            let Block::Paragraph(p) = &doc.blocks[0] else { panic!("{:?}", doc.blocks) };
            assert_eq!(p.plain(), "안녕하세요 굵게\t기울임");
            assert_eq!(p.align, "center");
            let bold = p.inlines.iter().find_map(|i| if let Inline::Text(r) = i { r.marks.bold.then_some(r) } else { None }).unwrap();
            assert_eq!((bold.text.as_str(), bold.marks.size, bold.marks.font.as_str()), ("굵게", 12.0, "바탕"));
            assert!(p.inlines.iter().any(|i| matches!(i, Inline::Text(r) if r.marks.italic && r.marks.color == "#ff0000")));
            let Block::Paragraph(p) = &doc.blocks[1] else { panic!() };
            assert_eq!(p.indent_left, 36.0);
            assert!(p.inlines.iter().any(|i| matches!(i, Inline::Field { field } if field == "merge:이름")));
            assert_eq!(doc.footnotes[0].blocks.len(), 1);
            let Block::Table(t) = &doc.blocks[2] else { panic!("{:?}", doc.blocks[2]) };
            assert_eq!(t.rows.len(), 2);
            assert_eq!(t.rows[1].cells.len(), 2);
            assert!(doc.plain_text().contains("라"));
            assert!(doc.blocks.iter().any(|b| matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Image(img) if img.src.starts_with("data:image/png") && img.width == 72.0)))));
            assert!((doc.page.width - 210.0).abs() < 0.5);
        }
    }
}
