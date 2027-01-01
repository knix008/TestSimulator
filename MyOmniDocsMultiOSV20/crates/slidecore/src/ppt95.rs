//! Reader for presentations of the 1995 binary format: the texts with their letters and paragraphs,
//! boxes, lines, outlines, groups, pictures, the slides' backgrounds and notes, and the master's drawing.
//! The records have the kinds of the later format but another frame: kind (u16), zero, 0xFFFF for a
//! container, zero, length (u32), instance (u32).
//!
//! The format was never published whole. What is read follows files as they are; a record that is cut short counts as
//! far as it goes, and what is missing or of another kind takes nothing else along.

use crate::model::*;
use crate::util::{self, Result};

struct Rec<'a> {
    kind: u16,
    inst: u32,
    data: &'a [u8],
}

const DOCUMENT: u16 = 1000;
const DOCUMENT_ATOM: u16 = 1001;
const SLIDE: u16 = 1006;
const SLIDE_ATOM: u16 = 1007;
const NOTES: u16 = 1008;
const NOTES_ATOM: u16 = 1009;
const SCHEME: u16 = 1012;
const MAIN_MASTER: u16 = 1016;
const LIST: u16 = 2000;
const BLIPS: u16 = 2006;
const TEXT_DATA: u16 = 2030;
const TEXT_RUNS: u16 = 2028;
const SCHEME_ATOM: u16 = 2031;
const DRAWING: u16 = 3000;
const GROUP: u16 = 3001;
const LOOK: u16 = 3005;
const ENDS: u16 = 3007;
const SHAPE: u16 = 3008;
const PLACE: u16 = 3009;
const HOLDER: u16 = 3010;
const HOLDER_ATOM: u16 = 3011;
const LINE: u16 = 3014;
const LINE_PLACE: u16 = 3015;
const OUTLINE: u16 = 3016;
const OUTLINE_PLACE: u16 = 3017;
const POINTS: u16 = 3035;
const TEXT_BOX: u16 = 4001;
const TEXT_FRAME: u16 = 4000;
const TEXT_LOOK: u16 = 4064;
const FONT: u16 = 4023;
const BLIP: u16 = 4028;
const METAFILE: u16 = 4033;

fn u32le(d: &[u8], i: usize) -> u32 {
    d.get(i..i + 4).map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}
fn i32le(d: &[u8], i: usize) -> i32 {
    u32le(d, i) as i32
}
fn u16le(d: &[u8], i: usize) -> u16 {
    d.get(i..i + 2).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]))
}

/// The records of a container, one after the other, as far as they are whole.
fn kids(d: &[u8]) -> Vec<Rec<'_>> {
    let (mut out, mut i) = (Vec::new(), 0);
    while i + 16 <= d.len() {
        let (r, _, end) = record(d, i);
        out.push(r);
        i = end;
    }
    out
}

/// The record at `i`, whether it holds others, and where the next one is. The last one may be cut short.
fn record(d: &[u8], i: usize) -> (Rec<'_>, bool, usize) {
    let end = (i + 16).saturating_add(u32le(d, i + 8) as usize).min(d.len());
    (Rec { kind: u16le(d, i), inst: u32le(d, i + 12), data: &d[i + 16..end] }, u16le(d, i + 4) == 0xFFFF, end)
}

/// The first record of a kind, however deep (containers only; `depth` ends damaged files).
fn deep<'a>(d: &'a [u8], kind: u16, inst: Option<u32>, depth: u8, out: &mut Vec<Rec<'a>>) {
    let mut i = 0;
    while i + 16 <= d.len() {
        let (r, holds, end) = record(d, i);
        let data = r.data;
        if r.kind == kind && inst.is_none_or(|n| n == r.inst) {
            out.push(r);
        } else if holds && depth > 0 {
            deep(data, kind, inst, depth - 1, out);
        }
        i = end;
    }
}
fn all<'a>(d: &'a [u8], kind: u16, inst: Option<u32>) -> Vec<Rec<'a>> {
    let mut out = Vec::new();
    deep(d, kind, inst, 12, &mut out);
    out
}
fn find<'a, 'b>(list: &'b [Rec<'a>], kind: u16) -> Option<&'b Rec<'a>> {
    list.iter().find(|r| r.kind == kind)
}

struct Font {
    name: String,
    charset: u8,
}

struct Reader {
    fonts: Vec<Font>,
    pictures: Vec<Option<String>>,
    scheme: Vec<String>,
    /// Half the slide, in the file's units: places count from its middle.
    half: (f64, f64),
    next: u32,
}

const DEFAULT_SCHEME: [&str; 8] = ["#ffffff", "#000000", "#808080", "#000000", "#00cc99", "#3333cc", "#ccccff", "#b2b2b2"];
/// Line widths by their number in the file.
const WIDTHS: [f64; 7] = [0.75, 1.5, 2.25, 3.0, 4.5, 6.0, 9.0];
/// Units (576 to the inch) as points.
fn mu(v: f64) -> f64 {
    util::round2(v / 8.0)
}

fn scheme_of(list: &[Rec]) -> Option<Vec<String>> {
    let d = all(find(list, SCHEME)?.data, SCHEME_ATOM, None).first()?.data;
    let out: Vec<String> = (0..8).filter_map(|i| d.get(4 + i * 4..7 + i * 4)).map(|c| format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2])).collect();
    (out.len() == 8).then_some(out)
}

/// The letters of a picture font that stand for marks, as the marks themselves.
fn mark(font: &str, c: u16) -> String {
    let known = match (font.contains("Sorts") || font.contains("Dingbats"), c) {
        (true, 0x6C) => "●",
        (true, 0x6D) => "❍",
        (true, 0x6E) => "■",
        (true, 0x75) => "◆",
        (true, 0x76) => "❖",
        (true, 0x78) => "❘",
        (true, 0x79) => "❙",
        (true, 0x7A) => "❚",
        (true, 0x34) => "✔",
        (_, 0x95) => "•",
        (_, 0x96) => "–",
        _ => "",
    };
    if known.is_empty() { char::from_u32(u32::from(c)).filter(|c| !c.is_control()).map_or("•".into(), |c| c.to_string()) } else { known.into() }
}

/// The picture in one entry of the store: a recorded drawing, or a file or bitmap another record holds.
fn picture(entry: &[u8], depth: u8) -> Option<String> {
    let mut i = 0;
    while i + 16 <= entry.len() {
        let (r, holds, end) = record(entry, i);
        let d = r.data;
        let found = if holds && depth > 0 {
            picture(d, depth - 1)
        } else if r.kind == METAFILE {
            Some(util::picture_url(d, "picture.wmf"))
        } else if d.starts_with(b"\x89PNG") || d.starts_with(&[0xFF, 0xD8, 0xFF]) || d.starts_with(b"GIF8") {
            Some(util::data_url(d, "picture"))
        } else if crate::pict::is(d) || d.get(40..44) == Some(b" EMF") || d.starts_with(&[0xD7, 0xCD, 0xC6, 0x9A]) || d.starts_with(&[1, 0, 9, 0]) || (d.starts_with(b"BM") && d.len() > 54) {
            Some(util::picture_url(d, "picture"))
        } else if u32le(d, 0) == 40 && u16le(d, 12) == 1 {
            docscore::picconv::bitmap_file(d).map(|b| util::picture_url(&b, "picture.bmp"))
        } else {
            None
        };
        if found.is_some() {
            return found;
        }
        i = end;
    }
    None
}

impl Reader {
    /// A colour: red, green, blue and 0xFE, or the number of a scheme colour.
    fn color(&self, d: &[u8], i: usize) -> Option<String> {
        let c = d.get(i..i + 4)?;
        match c[3] {
            0xFE => Some(format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2])),
            n if n < 8 => self.scheme.get(usize::from(n)).cloned(),
            _ => None,
        }
    }

    fn decode(&self, d: &[u8], font: Option<&Font>) -> String {
        let page = match font.map_or(0, |f| f.charset) {
            128 => encoding_rs::SHIFT_JIS,
            129 => encoding_rs::EUC_KR,
            134 => encoding_rs::GBK,
            136 => encoding_rs::BIG5,
            161 => encoding_rs::WINDOWS_1253,
            162 => encoding_rs::WINDOWS_1254,
            177 => encoding_rs::WINDOWS_1255,
            178 => encoding_rs::WINDOWS_1256,
            186 => encoding_rs::WINDOWS_1257,
            204 => encoding_rs::WINDOWS_1251,
            222 => encoding_rs::WINDOWS_874,
            238 => encoding_rs::WINDOWS_1250,
            _ => encoding_rs::WINDOWS_1252,
        };
        page.decode_without_bom_handling(d).0.replace(['\u{b}', '\u{c}'], "\n").chars().filter(|c| *c == '\n' || *c == '\t' || !c.is_control()).collect()
    }

    /// The pieces of a run list: how many letters, and what they look like.
    fn runs<'a>(list: &[Rec<'a>], inst: u32) -> Vec<(usize, &'a [u8])> {
        let Some(d) = list.iter().find(|r| r.kind == TEXT_RUNS && r.inst == inst).and_then(|r| kids(r.data).into_iter().find(|r| r.kind == TEXT_DATA)).map(|r| r.data) else { return Vec::new() };
        let (mut out, mut i) = (Vec::new(), 0);
        while i + 20 <= d.len() {
            let end = (i + 20).saturating_add(u32le(d, i + 12) as usize);
            let Some(look) = d.get(i + 20..end) else { break };
            out.push((u32le(d, i) as usize, look));
            i = end;
        }
        out
    }

    fn text(&self, shape: &[Rec]) -> Option<TextBody> {
        let frame = find(shape, TEXT_BOX)?;
        let block = all(frame.data, TEXT_LOOK, None).into_iter().next()?;
        let parts = kids(block.data);
        let bytes = parts.iter().find(|r| r.kind == TEXT_DATA && r.inst == 53)?.data;
        let (letters, paras) = (Self::runs(&parts, 47), Self::runs(&parts, 48));
        let at = |list: &[(usize, &'_ [u8])], i: usize| {
            let mut end = 0;
            list.iter().position(|r| {
                end += r.0;
                i < end
            })
        };
        let mut body = TextBody { insets: [7.2, 3.6, 7.2, 3.6], ..Default::default() };
        if let Some(d) = all(frame.data, TEXT_FRAME, None).first().map(|r| r.data).filter(|d| d.len() >= 8) {
            let (x, y) = (mu(f64::from(i32le(d, 0))), mu(f64::from(i32le(d, 4))));
            if (0.0..=100.0).contains(&x) && (0.0..=100.0).contains(&y) {
                body.insets = [x, y, x, y];
            }
        }
        let mut from = 0;
        for line in bytes.split(|b| *b == 13) {
            let mut p = Para::default();
            if let Some((_, d)) = at(&paras, from).and_then(|k| paras.get(k)) {
                p.level = u32::from(d.get(24).copied().unwrap_or(0).min(8));
                p.align = match d.get(28) {
                    Some(1) => "center",
                    Some(2) => "right",
                    Some(3) => "justify",
                    _ => "left",
                }
                .into();
                let part = |i: usize| f64::from(i32le(d, i));
                if (20.0..=1000.0).contains(&part(32)) {
                    p.line_spacing = part(32) / 100.0;
                }
                let size = at(&letters, from).and_then(|k| letters.get(k)).map_or(18.0, |r| f64::from(u16le(r.1, 4)));
                // Space before and after: percent of a line, or (negative) the file's units.
                let space = |v: f64| if v < 0.0 { mu(-v) } else { util::round2(v / 100.0 * size * 1.2) };
                (p.space_before, p.space_after) = (space(part(36).clamp(-4000.0, 1000.0)), space(part(40).clamp(-4000.0, 1000.0)));
                if d.first().is_some_and(|f| f & 1 != 0) && !line.is_empty() {
                    let font = self.fonts.get(usize::from(u16le(d, 8)));
                    let name = font.map_or("", |f| f.name.as_str());
                    let size = f64::from(u16le(d, 12).clamp(25, 400)) / 100.0;
                    p.bullet = Some(Bullet { char: mark(name, u16le(d, 6)), color: self.color(d, 2), size, ..Default::default() });
                    p.margin_left = 27.0 + f64::from(p.level) * 22.5;
                    p.indent = -22.5;
                } else {
                    p.margin_left = f64::from(p.level) * 22.5;
                }
            }
            let mut i = from;
            let end = from + line.len();
            while i < end {
                let k = at(&letters, i);
                let mut to = i + 1;
                while to < end && at(&letters, to) == k {
                    to += 1;
                }
                let d = k.and_then(|k| letters.get(k)).map_or(&[][..], |r| r.1);
                let font = self.fonts.get(usize::from(u16le(d, 0)));
                let style = d.get(8).copied().unwrap_or(0);
                let mut r = Run::new(&self.decode(&bytes[i..to], font), font.map_or("Arial", |f| f.name.as_str()), f64::from(u16le(d, 4).clamp(1, 999)), &self.color(d, 10).unwrap_or_else(|| self.scheme[1].clone()));
                (r.bold, r.italic, r.underline) = (style & 1 != 0, style & 2 != 0, style & 4 != 0);
                p.runs.push(r);
                i = to;
            }
            body.paragraphs.push(p);
            from = end + 1;
        }
        (!bytes.is_empty()).then_some(body)
    }

    fn el(&mut self, kind: &str, [l, t, r, b]: [i32; 4]) -> El {
        self.next += 1;
        let (x, y) = (f64::from(l.min(r)) + self.half.0, f64::from(t.min(b)) + self.half.1);
        let mut el = El::new(kind, mu(x), mu(y), mu((f64::from(r) - f64::from(l)).abs()), mu((f64::from(b) - f64::from(t)).abs()));
        el.id = format!("e{}", self.next);
        el
    }

    /// Line and fill of a shape.
    fn look(&self, el: &mut El, shape: &[Rec]) {
        let Some(d) = find(shape, LOOK).map(|r| r.data) else { return };
        if d.first() == Some(&0) {
            if let Some(color) = self.color(d, 4) {
                el.line = Some(Line { color, width: WIDTHS[usize::from(d.get(3).copied().unwrap_or(0)).min(6)], ..Default::default() });
            }
        }
        if el.kind != "line" {
            el.fill = Some(match self.color(d, 20).filter(|_| d.get(12) == Some(&0)) {
                Some(color) => Fill::Solid { color, alpha: 1.0, scheme: None },
                None => Fill::None,
            });
        }
    }

    fn shape(&mut self, r: &Rec, depth: u8) -> Option<El> {
        let list = kids(r.data);
        let box_at = |d: &[u8], i: usize| [i32le(d, i), i32le(d, i + 4), i32le(d, i + 8), i32le(d, i + 12)];
        match r.kind {
            SHAPE | HOLDER => {
                let place = find(&list, PLACE)?.data;
                let mut el = self.el("shape", box_at(place, 12));
                el.shape = Some("rect".into());
                let picture = usize::try_from(i32le(place, 0)).ok().filter(|_| r.kind == SHAPE).and_then(|n| self.pictures.get(n)).cloned().flatten();
                if let Some(src) = picture {
                    (el.kind, el.src, el.shape) = ("image".into(), Some(src), None);
                    return Some(el);
                }
                self.look(&mut el, &list);
                el.text = self.text(&list);
                if r.kind == HOLDER {
                    // The kinds of places: titles, subtitles and texts, also of the notes (others are the date, the
                    // number, the footer and the like).
                    el.placeholder = match find(&list, HOLDER_ATOM).and_then(|a| a.data.first()) {
                        Some(12 | 15) => Some("title".into()),
                        Some(16) => Some("subtitle".into()),
                        Some(13 | 14) => Some("body".into()),
                        _ => None,
                    };
                    el.text.as_ref()?;
                }
                let plain = matches!(el.fill, Some(Fill::None)) && el.line.is_none();
                if plain && el.text.is_none() {
                    return None;
                }
                if plain {
                    el.kind = "text".into();
                }
                if let Some(t) = el.text.as_mut().filter(|_| el.placeholder.as_deref() == Some("title")) {
                    t.v_align = "middle".into();
                }
                Some(el)
            }
            LINE => {
                let at = box_at(find(&list, LINE_PLACE)?.data, 0);
                let mut el = self.el("line", at);
                el.shape = Some("line".into());
                (el.flip_h, el.flip_v) = (at[2] < at[0], at[3] < at[1]);
                self.look(&mut el, &list);
                // Arrowheads: at its start, at its end.
                if let Some(d) = find(&list, ENDS).map(|r| r.data) {
                    let end = |i: usize| if d.get(i).is_some_and(|k| *k != 0) { "triangle" } else { "none" };
                    if end(0) != end(1) || end(0) != "none" {
                        el.arrow = Some(Arrow { head: end(1).into(), tail: end(0).into() });
                    }
                }
                Some(el)
            }
            OUTLINE => {
                let at = box_at(find(&list, OUTLINE_PLACE)?.data, 0);
                let d = find(&list, POINTS)?.data;
                let (w, h) = (f64::from(at[2]) - f64::from(at[0]), f64::from(at[3]) - f64::from(at[1]));
                let points: Vec<String> = (0..usize::from(u16le(d, 0))).take_while(|i| i * 8 + 10 <= d.len()).map(|i| format!("{} {}", f64::from(i32le(d, i * 8 + 2)) - f64::from(at[0]), f64::from(i32le(d, i * 8 + 6)) - f64::from(at[1]))).collect();
                if points.len() < 2 {
                    return None;
                }
                let mut el = self.el("shape", at);
                el.shape = Some("rect".into());
                let closed = points.first() == points.last();
                el.custom = Some(CustomGeom { w: w.max(1.0), h: h.max(1.0), path: format!("M{}{}", points.join(" L"), if closed { " Z" } else { "" }), ..Default::default() });
                self.look(&mut el, &list);
                Some(el)
            }
            GROUP if depth > 0 => {
                let inner: Vec<El> = list.iter().filter(|r| r.kind == LIST).flat_map(|r| kids(r.data)).filter_map(|r| self.shape(&r, depth - 1)).collect();
                let edge = |f: fn(&El) -> f64, most: fn(f64, f64) -> f64| inner.iter().map(f).reduce(most);
                let (x, y) = (edge(|e| e.x, f64::min)?, edge(|e| e.y, f64::min)?);
                let (r, b) = (edge(|e| e.x + e.w, f64::max)?, edge(|e| e.y + e.h, f64::max)?);
                self.next += 1;
                let mut el = El::new("group", x, y, util::round2(r - x), util::round2(b - y));
                el.id = format!("e{}", self.next);
                el.children = inner;
                Some(el)
            }
            _ => None,
        }
    }

    fn drawing(&mut self, list: &[Rec]) -> Vec<El> {
        find(list, DRAWING).map(|d| kids(d.data)).unwrap_or_default().iter().filter_map(|r| self.shape(r, 8)).collect()
    }

    /// The fill of the shape behind a slide.
    fn background(&self, list: &[Rec]) -> Option<Fill> {
        let parts = kids(find(list, SHAPE)?.data);
        let d = find(&parts, LOOK)?.data;
        let color = self.color(d, 20).filter(|_| d.get(12) == Some(&0))?;
        Some(Fill::Solid { color, alpha: 1.0, scheme: None })
    }
}

/// Whether a record stream is one of the 1995 format.
pub fn is(doc: &[u8]) -> bool {
    // The later format has the kind of a record in its third byte, and 1000 as the first.
    doc.len() > 32 && u16le(doc, 2) == 0 && u16le(doc, 4) == 0xFFFF && (u16le(doc, 0) == DOCUMENT || kids(doc).iter().any(|r| kids(r.data).iter().any(|r| r.kind == DOCUMENT)))
}

/// The words of a drawing of notes: of the place for them, or of everything in it.
fn words(drawing: &[El]) -> String {
    let holds = drawing.iter().any(|e| e.placeholder.as_deref() == Some("body"));
    let texts = drawing.iter().filter(|e| !holds || e.placeholder.as_deref() == Some("body")).filter_map(|e| e.text.as_ref());
    texts.map(|t| t.paragraphs.iter().map(Para::plain).collect::<Vec<_>>().join("\n")).filter(|t| !t.trim().is_empty() && t.trim() != "*").collect::<Vec<_>>().join("\n")
}

/// Reads the record stream; `words_only`: the stream with nothing but the words of the presentation, if there is one.
pub fn read(doc: &[u8], words_only: &[u8]) -> Result<Pres> {
    let document = all(doc, DOCUMENT, None).into_iter().next().ok_or("no document record")?;
    let parts = kids(document.data);
    let mut pres = Pres::default();
    let atom = find(&parts, DOCUMENT_ATOM).map_or(&[][..], |r| r.data);
    let (w, h) = (f64::from(i32le(atom, 0)), f64::from(i32le(atom, 4)));
    let (w, h) = if (100.0..100_000.0).contains(&w) && (100.0..100_000.0).contains(&h) { (w, h) } else { (5760.0, 4320.0) };
    (pres.width, pres.height) = (mu(w), mu(h));
    let fonts = all(document.data, FONT, None)
        .iter()
        .filter(|r| r.data.len() >= 60)
        .map(|r| Font { name: r.data[28..].split(|b| *b == 0).next().map(|n| encoding_rs::WINDOWS_1252.decode_without_bom_handling(n).0.into_owned()).unwrap_or_default(), charset: r.data[23] })
        .collect();
    let pictures = all(document.data, BLIPS, None)
        .iter()
        .flat_map(|b| kids(b.data))
        .filter(|r| r.kind == BLIP)
        .map(|r| picture(r.data, 8))
        .collect();
    let lists: Vec<Vec<Rec>> = parts.iter().filter(|r| r.kind == LIST).map(|r| kids(r.data)).collect();
    let mut rd = Reader { fonts, pictures, scheme: DEFAULT_SCHEME.map(String::from).to_vec(), half: (w / 2.0, h / 2.0), next: 0 };
    // The master: its own drawing (its places only show what to type).
    if let Some(m) = lists.iter().flatten().find(|r| r.kind == MAIN_MASTER) {
        let list = kids(m.data);
        rd.scheme = scheme_of(&list).unwrap_or(rd.scheme);
        let elements: Vec<El> = rd.drawing(&list).into_iter().filter(|e| e.placeholder.is_none() && !e.text.as_ref().is_some_and(|t| t.paragraphs.iter().any(|p| p.plain().trim() == "*"))).collect();
        pres.theme.background = rd.background(&list).unwrap_or(pres.theme.background);
        if !elements.is_empty() {
            pres.master = Some(Master { elements, ..Default::default() });
        }
    }
    let main = rd.scheme.clone();
    // Notes that stand on their own say which slide they belong to.
    let apart: Vec<Vec<Rec>> = parts.iter().chain(lists.iter().flatten()).filter(|r| r.kind == NOTES).map(|r| kids(r.data)).collect();
    let number = |list: &[Rec], kind: u16| find(list, kind).filter(|r| r.data.len() >= 4).map(|r| u32le(r.data, 0));
    for s in lists.iter().filter(|l| !l.iter().any(|r| r.kind == MAIN_MASTER)).flatten().filter(|r| r.kind == SLIDE) {
        let list = kids(s.data);
        rd.scheme = scheme_of(&list).unwrap_or_else(|| main.clone());
        let mut slide = Slide { id: format!("s{}", pres.slides.len() + 1), layout: "blank".into(), background: rd.background(&list), elements: rd.drawing(&list), ..Default::default() };
        let holds = |k: &str| slide.elements.iter().any(|e| e.placeholder.as_deref() == Some(k));
        slide.layout = match (holds("title"), holds("body"), holds("subtitle")) {
            (_, _, true) => "title",
            (true, true, _) => "titleContent",
            (true, ..) => "titleOnly",
            _ => "blank",
        }
        .into();
        if let Some(n) = find(&list, NOTES) {
            slide.notes = words(&rd.drawing(&kids(n.data)));
        } else if let Some(n) = number(&list, SLIDE_ATOM).and_then(|id| apart.iter().find(|n| number(n, NOTES_ATOM) == Some(id))) {
            slide.notes = words(&rd.drawing(n));
        }
        pres.slides.push(slide);
    }
    // Slides that cannot be found: their words at least.
    let lines: Vec<u8> = words_only.iter().map(|b| if *b == 13 { 10 } else { *b }).collect();
    let left = rd.decode(&lines, rd.fonts.first());
    if pres.slides.is_empty() && !left.trim().is_empty() {
        let mut el = El::new("text", 36.0, 36.0, pres.width - 72.0, pres.height - 72.0);
        el.id = "e1".into();
        let paragraphs = left.trim().split('\n').map(|l| Para { runs: vec![Run::new(l, "Arial", 14.0, "#000000")], ..Default::default() }).collect();
        el.text = Some(TextBody { paragraphs, autofit: "shrink".into(), ..Default::default() });
        pres.slides.push(Slide { id: "s1".into(), layout: "blank".into(), elements: vec![el], ..Default::default() });
    }
    if pres.slides.is_empty() {
        return Err("the presentation has no slides this program can read".into());
    }
    Ok(pres)
}
