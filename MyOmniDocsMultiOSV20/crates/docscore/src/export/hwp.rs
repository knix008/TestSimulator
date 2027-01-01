//! HWP 5.0 binary documents (.hwp): a compound file with FileHeader, DocInfo (fonts, shapes,
//! styles), BodyText/Section0 (paragraph records) and BinData (pictures); DocInfo and the section
//! are raw-deflate compressed lists of tagged records.

/// The drawing objects (the records under their controls).
#[path = "hwp_drawing.rs"]
pub mod drawing;

use super::hwpplan::{self, mm_unit, Head, Plan};
use super::{hwp_object, hwp_table};
pub(super) use crate::import::hwp::ctrl_id;
use crate::import::hwp::SIGNATURE;
use crate::model::*;
use crate::util;
use std::io::Write;

// DocInfo tags.
const DOCUMENT_PROPERTIES: u16 = 16;
const ID_MAPPINGS: u16 = 17;
const BIN_DATA: u16 = 18;
const FACE_NAME: u16 = 19;
const BORDER_FILL: u16 = 20;
const CHAR_SHAPE: u16 = 21;
const TAB_DEF: u16 = 22;
const NUMBERING: u16 = 23;
const BULLET: u16 = 24;
const PARA_SHAPE: u16 = 25;
const STYLE: u16 = 26;
const COMPATIBLE_DOCUMENT: u16 = 30;
const TRACK_CHANGE: u16 = 96;
const TRACK_CHANGE_AUTHOR: u16 = 97;
const MEMO_EXTENDED: u16 = 0x65;
const LAYOUT_COMPATIBILITY: u16 = 31;
// BodyText tags.
const PARA_HEADER: u16 = 66;
const PARA_TEXT: u16 = 67;
const PARA_CHAR_SHAPE: u16 = 68;
const PARA_LINE_SEG: u16 = 69;
const CTRL_HEADER: u16 = 71;
const LIST_HEADER: u16 = 72;
const PAGE_DEF: u16 = 73;
const FOOTNOTE_SHAPE: u16 = 74;
const PAGE_BORDER_FILL: u16 = 75;
const SHAPE_COMPONENT: u16 = 76;
const PARA_RANGE_TAG: u16 = 70;
const TABLE: u16 = 77;
const CTRL_DATA: u16 = 87;
const MEMO_LIST: u16 = 93;
const SHAPE_COMPONENT_PICTURE: u16 = 85;

/// Records with levels relative to where they are put.
type Recs = Vec<(u16, u16, Vec<u8>)>;

/// Little-endian byte building.
#[derive(Default)]
pub(super) struct Buf(Vec<u8>);

impl Buf {
    pub fn u8(&mut self, v: u8) -> &mut Self {
        self.0.push(v);
        self
    }
    pub fn u16(&mut self, v: u16) -> &mut Self {
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
    pub fn u32(&mut self, v: u32) -> &mut Self {
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
    pub fn i32(&mut self, v: i32) -> &mut Self {
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
    pub fn zeros(&mut self, n: usize) -> &mut Self {
        self.0.extend(std::iter::repeat_n(0, n));
        self
    }
    pub fn string(&mut self, text: &str) -> &mut Self {
        let units: Vec<u16> = text.encode_utf16().collect();
        self.u16(units.len() as u16);
        for u in units {
            self.u16(u);
        }
        self
    }
    pub fn f64(&mut self, v: f64) -> &mut Self {
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
    pub fn take(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.0)
    }
}

fn colorref((r, g, b): (u8, u8, u8)) -> u32 {
    u32::from(r) | (u32::from(g) << 8) | (u32::from(b) << 16)
}

/// One record: tag 10 bits, level 10 bits, size 12 bits (0xFFF: a 32-bit size follows).
fn record(out: &mut Vec<u8>, tag: u16, level: u16, data: &[u8]) {
    let size = data.len();
    let head = u32::from(tag) | (u32::from(level) << 10) | ((size.min(0xFFF) as u32) << 20);
    out.extend_from_slice(&head.to_le_bytes());
    if size >= 0xFFF {
        out.extend_from_slice(&(size as u32).to_le_bytes());
    }
    out.extend_from_slice(data);
}

fn deflate(data: &[u8]) -> util::Result<Vec<u8>> {
    let mut encoder = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
    encoder.write_all(data).map_err(|e| e.to_string())?;
    encoder.finish().map_err(|e| e.to_string())
}

/// A piece of paragraph text: characters, a tab, a line break or a control with its records.
enum Piece {
    Text(String, usize),
    Tab(usize),
    Break(usize),
    /// Extended control: its character code, id and records (CTRL_HEADER at relative level 0).
    Ctrl(u16, u32, Recs, usize),
    /// The end of a field: character 4 with the field's id, no record of its own.
    FieldEnd(u32, usize),
    /// The end of a comment: its number in the list of comments.
    MemoEnd(u32, usize),
    /// From here on the text is inserted (true) or deleted by this change, or no longer.
    Change(bool, Option<u32>),
}

struct ParaSpec {
    para: usize,
    style: usize,
    style_chars: usize,
    page_break: bool,
    column_break: bool,
    new_columns: bool,
    pieces: Vec<Piece>,
}

/// A margin parted into the paper's edge and the header's (footer's) room.
fn room(margin: f32, distance: f32) -> (i64, i64) {
    let (margin, distance) = (mm_unit(margin), mm_unit(distance));
    if distance > 0 && distance < margin {
        (distance, margin - distance)
    } else {
        (margin, 0)
    }
}

struct Writer<'d> {
    doc: &'d Document,
    plan: Plan,
    footnotes: u32,
    endnotes: u32,
    instance: u32,
    /// How the page numbers of the section being written read (hwpfields.rs).
    page_format: u32,
    /// The next paragraph starts in the next column.
    column_break: bool,
    /// The heights of the header and the footer of the section being written.
    band_heights: [i64; 2],
    /// What the format has no place for (hwp_object::Own).
    owned: crate::import::hwp_object::Owned,
    /// Comments, links and tracked changes (hwpmarks.rs).
    around: crate::hwpmarks::Around,
}

pub fn write(doc: &Document) -> util::Result<Vec<u8>> {
    let mut w = Writer { doc, plan: Plan::new(doc), footnotes: 0, endnotes: 0, instance: 0, page_format: 0, column_break: false, band_heights: [0; 2], owned: Default::default(), around: Default::default() };
    let mut bodies = Vec::new();
    for (index, s) in hwpplan::sections(doc).iter().enumerate() {
        w.plan.set_width(s.page);
        w.band_heights = [room(s.page.margin_top, s.page.header_distance).1, room(s.page.margin_bottom, s.page.footer_distance).1];
        let mut all = Vec::new();
        for (part, (page, blocks)) in s.parts.iter().enumerate() {
            let mut paras = w.blocks(blocks);
            if paras.is_empty() {
                paras.push(w.empty("p", false));
            }
            let ctrls = if part == 0 { w.section_controls(page, index == 0) } else { vec![w.columns(page)] };
            for (k, ctrl) in ctrls.into_iter().enumerate() {
                paras[0].pieces.insert(k, ctrl);
            }
            paras[0].new_columns = part > 0;
            all.extend(paras);
        }
        let mut body = Vec::new();
        let mut recs = Recs::new();
        w.emit(&mut recs, &all, 0, true);
        for (tag, level, data) in &recs {
            record(&mut body, *tag, *level, data);
        }
        bodies.push(body);
    }
    // The texts of the comments stand after the last paragraph of all.
    if let Some(body) = bodies.last_mut() {
        for (tag, level, data) in &w.memo_texts() {
            record(body, *tag, *level, data);
        }
    }
    let info = w.doc_info(bodies.len());

    let mut header = Buf::default();
    header.0.extend_from_slice(SIGNATURE);
    header.zeros(32 - SIGNATURE.len());
    // Version 5.1.0.0; compressed; with a script; with tracked changes.
    let script = crate::import::hwp_form::list_script(doc);
    header.u32(0x0501_0000).u32(1 | if script.is_some() { 8 } else { 0 } | if w.around.changes.is_empty() { 0 } else { 0x4000 }).zeros(256 - 40);

    let mut cfb = cfb::CompoundFile::create(std::io::Cursor::new(Vec::new())).map_err(|e| e.to_string())?;
    let put = |cfb: &mut cfb::CompoundFile<std::io::Cursor<Vec<u8>>>, path: &str, data: &[u8]| -> util::Result<()> {
        let mut stream = cfb.create_stream(path).map_err(|e| e.to_string())?;
        stream.write_all(data).map_err(|e| e.to_string())
    };
    put(&mut cfb, "/FileHeader", &header.0)?;
    put(&mut cfb, "/DocInfo", &deflate(&info)?)?;
    cfb.create_storage("/BodyText").map_err(|e| e.to_string())?;
    for (i, body) in bodies.iter().enumerate() {
        put(&mut cfb, &format!("/BodyText/Section{i}"), &deflate(body)?)?;
    }
    let replies = w.around.replies();
    if !replies.is_empty() {
        let mut b = Buf::default();
        b.u32(replies.len() as u32);
        for (id, parent) in replies {
            b.u32(id).u32(parent);
        }
        let mut out = Vec::new();
        record(&mut out, MEMO_EXTENDED, 0, &b.take());
        put(&mut cfb, "/MemoExtended", &deflate(&out)?)?;
    }
    if !w.plan.pictures.is_empty() {
        cfb.create_storage("/BinData").map_err(|e| e.to_string())?;
        for pic in w.plan.pictures.iter().filter(|p| p.link.is_empty()) {
            // (An object's file has its length before it.)
            let data = if pic.ext == "ole" { [&(pic.bytes.len() as u32).to_le_bytes()[..], &pic.bytes].concat() } else { pic.bytes.clone() };
            put(&mut cfb, &format!("/BinData/BIN{:04X}.{}", pic.id, if pic.ext == "ole" { "OLE" } else { &pic.ext }), &deflate(&data)?)?;
        }
    }
    if let Some(script) = &script {
        cfb.create_storage("/Scripts").map_err(|e| e.to_string())?;
        put(&mut cfb, "/Scripts/DefaultJScript", &deflate(script)?)?;
        put(&mut cfb, "/Scripts/JScriptVersion", &deflate(&[1, 0, 0, 0, 0, 0, 0, 0])?)?;
    }
    if !w.owned.is_empty() {
        cfb.create_storage("/DocOptions").map_err(|e| e.to_string())?;
        put(&mut cfb, crate::import::hwp_object::OWN_STREAM, &serde_json::to_vec(&w.owned).map_err(|e| e.to_string())?)?;
    }
    let preview: Vec<u8> = doc.plain_text().chars().take(1024).collect::<String>().encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    put(&mut cfb, "/PrvText", &preview)?;
    cfb.flush().map_err(|e| e.to_string())?;
    Ok(cfb.into_inner().into_inner())
}

impl ParaSpec {
    /// The tables that belong to this paragraph, before its text.
    fn hold(&mut self, waiting: &mut Vec<Recs>) {
        let chars = self.style_chars;
        self.pieces.splice(0..0, waiting.drain(..).map(|recs| Piece::Ctrl(11, ctrl_id(b"tbl "), recs, chars)));
    }
}

/// The data of a control that only has a name.
fn name_data(name: &str) -> Vec<u8> {
    let mut b = Buf::default();
    b.u16(0x021B).u16(1).u16(0).u16(0x4000).u16(1).string(name);
    b.take()
}

impl Writer<'_> {
    fn empty(&mut self, style: &str, page_break: bool) -> ParaSpec {
        ParaSpec { para: self.plan.style_para(style), style: self.plan.style(style), style_chars: self.plan.style_chars(style), page_break, column_break: std::mem::take(&mut self.column_break), new_columns: false, pieces: Vec::new() }
    }

    fn blocks(&mut self, blocks: &[Block]) -> Vec<ParaSpec> {
        let joined = hwp_object::with_captions(blocks);
        let blocks = joined.as_deref().unwrap_or(blocks);
        let mut out = Vec::new();
        let mut page_break = false;
        let mut counter = super::ListCounter::default();
        // Tables that belong to the paragraph after them, and whether a table's line goes on with what follows.
        let mut waiting: Vec<Recs> = Vec::new();
        let mut line = false;
        self.around.enter(blocks);
        for block in blocks {
            self.around.next();
            let goes_on = std::mem::take(&mut line);
            if !waiting.is_empty() && !matches!(block, Block::Paragraph(_) | Block::Table(_)) {
                let mut spec = self.empty("p", std::mem::take(&mut page_break));
                spec.hold(&mut waiting);
                out.push(spec);
            }
            match block {
                Block::Paragraph(p) => {
                    let head = self.plan.head(&mut counter, p.list.as_ref());
                    let mut spec = self.paragraph(p, page_break || p.page_break_before, head);
                    spec.hold(&mut waiting);
                    match out.last_mut().filter(|_| goes_on && !spec.page_break) {
                        Some(last) => last.pieces.append(&mut spec.pieces),
                        None => out.push(spec),
                    }
                    page_break = false;
                }
                Block::Table(table) => {
                    counter.next(None);
                    let (recs, host) = self.table(table);
                    let place = &table.x.place;
                    // (One made here goes with the paragraph under it too: so no empty line comes between them.)
                    if !place.as_char {
                        waiting.push(recs);
                        continue;
                    }
                    let mut spec = self.empty("p", page_break);
                    if place.as_char {
                        spec.para = self.plan.para(&host, Head::None);
                        // (The space under the line is told in percent of these letters.)
                        if host.x.has_mark() {
                            spec.style_chars = self.plan.mark_chars(&host);
                        }
                        if !host.inlines.is_empty() {
                            spec.pieces = self.paragraph(&host, false, Head::None).pieces;
                        }
                    }
                    spec.hold(&mut waiting);
                    let ctrl = Piece::Ctrl(11, ctrl_id(b"tbl "), recs, spec.style_chars);
                    match out.last_mut().filter(|_| place.beside && !page_break) {
                        Some(last) => last.pieces.push(ctrl),
                        None => {
                            spec.pieces.push(ctrl);
                            out.push(spec);
                        }
                    }
                    line = place.followed;
                    page_break = false;
                }
                Block::PageBreak | Block::SectionBreak { .. } => page_break = true,
                Block::ColumnBreak => self.column_break = true,
                Block::SubDoc(_) | Block::SubDocEnd => {}
                Block::Rule => {
                    out.push(self.empty("p", page_break));
                    page_break = false;
                }
                Block::Toc { levels, label, .. } => {
                    for (level, text, _) in super::toc_entries(self.doc, *levels, label) {
                        let mut p = Paragraph::text("p", &text);
                        p.indent_left = 10.0 * f32::from(level.saturating_sub(1));
                        p.space_after = Some(0.0);
                        out.push(self.paragraph(&p, page_break, Head::None));
                        page_break = false;
                    }
                }
            }
        }
        if page_break || !waiting.is_empty() {
            let mut spec = self.empty("p", page_break);
            spec.hold(&mut waiting);
            out.push(spec);
        }
        self.around.leave();
        out
    }

    /// Fields that begin or end here: comments, links, proofreading signs.
    fn fields(&mut self, p: &Paragraph, i: usize, chars: usize, out: &mut Vec<Piece>) {
        use crate::hwpmarks::{link_command, memo_command, Event};
        let begin = |id: &[u8; 4], prop: u32, command: &str, field: u32, number: u32| {
            let mut b = Buf::default();
            b.u32(ctrl_id(id)).u32(prop).u8(0).string(command).u32(field).u32(number);
            vec![(CTRL_HEADER, 0, b.take())]
        };
        for event in self.around.step(self.doc, p, i) {
            let piece = match event {
                Event::Link(link) => {
                    let id = self.next_instance();
                    Piece::Ctrl(3, ctrl_id(b"%hlk"), begin(b"%hlk", 0, &link_command(&link), id, 0), chars)
                }
                Event::LinkEnd => Piece::FieldEnd(ctrl_id(b"%hlk"), chars),
                Event::Memo(m) => {
                    let mut recs = begin(b"%unk", 0x8000, &memo_command(&m), m.id, m.number);
                    if m.done {
                        recs.push((CTRL_DATA, 1, name_data("resolved")));
                    }
                    Piece::Ctrl(3, ctrl_id(b"%%me"), recs, chars)
                }
                Event::MemoEnd(number, _) => Piece::MemoEnd(number, chars),
                Event::Proof(command, _) => {
                    let id = self.next_instance();
                    Piece::Ctrl(3, ctrl_id(b"%unk"), begin(b"%unk", 0, &command, id, 0), chars)
                }
                Event::ProofEnd(_) => Piece::FieldEnd(ctrl_id(b"%unk"), chars),
            };
            out.push(piece);
        }
    }

    /// The texts of the comments, each under its number.
    fn memo_texts(&mut self) -> Recs {
        let mut out = Recs::new();
        for m in std::mem::take(&mut self.around.memos) {
            let paras = self.blocks(&m.blocks());
            let mut b = Buf::default();
            b.u32(m.number);
            out.push((MEMO_LIST, 1, b.take()));
            b.u32(paras.len() as u32).zeros(12);
            out.push((LIST_HEADER, 1, b.take()));
            let mut recs = Recs::new();
            self.emit(&mut recs, &paras, 1, false);
            // (They have no lines laid out.)
            recs.retain(|r| r.0 != PARA_LINE_SEG);
            for r in recs.iter_mut().filter(|r| r.0 == PARA_HEADER) {
                r.2[16..18].fill(0);
            }
            out.extend(recs);
            self.around.memos.push(m);
        }
        out
    }

    fn paragraph(&mut self, p: &Paragraph, page_break: bool, head: Head) -> ParaSpec {
        let mut spec = ParaSpec {
            para: self.plan.para(p, head),
            style: self.plan.style(&p.style),
            style_chars: self.plan.style_chars(&p.style),
            page_break,
            column_break: std::mem::take(&mut self.column_break),
            new_columns: false,
            pieces: Vec::new(),
        };
        if p.x.has_mark() {
            spec.style_chars = self.plan.mark_chars(p);
        }
        let mut last = spec.style_chars;
        if !p.bookmark.is_empty() {
            let mut b = Buf::default();
            b.u32(ctrl_id(b"bokm"));
            spec.pieces.push(Piece::Ctrl(22, ctrl_id(b"bokm"), vec![(CTRL_HEADER, 0, b.take()), (CTRL_DATA, 1, name_data(&p.bookmark))], last));
        }
        let mut field: Option<&Control> = None;
        let (mut ins, mut del) = (None, None);
        for (index, inline) in p.inlines.iter().enumerate() {
            self.fields(p, index, last, &mut spec.pieces);
            if let Inline::Text(run) = inline {
                for (inserted, now, then) in [(true, &run.marks.ins, &mut ins), (false, &run.marks.del, &mut del)] {
                    let id = now.as_ref().map(|c| self.around.change(inserted, c));
                    if id != *then {
                        spec.pieces.push(Piece::Change(inserted, id));
                        *then = id;
                    }
                }
            }
            let control = super::html::control_at(&p.inlines, index);
            if control != field {
                if field.is_some() {
                    spec.pieces.push(Piece::FieldEnd(ctrl_id(b"%clk"), last));
                }
                if let Some(c) = control {
                    let mut b = Buf::default();
                    b.u32(ctrl_id(b"%clk")).u32(u32::from(!c.lock_edit)).u8(0).string(&crate::hwpfields::click_command(c)).u32(self.next_instance()).u32(0);
                    spec.pieces.push(Piece::Ctrl(3, ctrl_id(b"%clk"), vec![(CTRL_HEADER, 0, b.take())], last));
                }
                field = control;
            }
            // An empty field to fill in shows its prompt itself.
            if control.is_some_and(|c| c.empty) {
                continue;
            }
            match inline {
                Inline::Text(run) if run.marks.del.is_none() && (!run.marks.ruby.is_empty() || !run.marks.enclose.is_empty() || run.marks.stack) => {
                    let m = &run.marks;
                    last = self.plan.chars(m, &p.style);
                    let mut b = Buf::default();
                    let id = if m.ruby.is_empty() {
                        // Overlapped letters: text, shape, size change, spread or not, one shape for all.
                        b.u32(ctrl_id(b"tcps")).string(&run.text).u8(crate::hwpfields::circle_number(&m.enclose)).u8(-3i8 as u8).u8(u8::from(!m.stack)).u8(10);
                        for _ in 0..10 {
                            b.u32(u32::MAX);
                        }
                        ctrl_id(b"tcps")
                    } else {
                        // A note above or below: the words, the note, where, size (%), option, style, centred.
                        b.u32(ctrl_id(b"tdut")).string(&crate::effects::plain_enclosed(m, &run.text)).string(&m.ruby).u32(u32::from(m.ruby_under)).u32(50).u32(0).u32(0).u32(3);
                        ctrl_id(b"tdut")
                    };
                    spec.pieces.push(Piece::Ctrl(23, id, vec![(CTRL_HEADER, 0, b.take())], last));
                }
                Inline::Text(run) => {
                    last = self.plan.chars(&run.marks, &p.style);
                    let mut text = String::new();
                    for c in run.text.chars() {
                        match c {
                            '\t' | '\n' | '\u{b}' => {
                                if !text.is_empty() {
                                    spec.pieces.push(Piece::Text(std::mem::take(&mut text), last));
                                }
                                spec.pieces.push(if c == '\t' { Piece::Tab(last) } else { Piece::Break(last) });
                            }
                            c if (c as u32) < 32 => {}
                            c => text.push(c),
                        }
                    }
                    if !text.is_empty() {
                        spec.pieces.push(Piece::Text(text, last));
                    }
                }
                Inline::Tab => spec.pieces.push(Piece::Tab(last)),
                Inline::Break => spec.pieces.push(Piece::Break(last)),
                Inline::Image(_) | Inline::Equation { .. } | Inline::Shape(_) => match (self.drawn(inline), inline) {
                    (Some((id, recs)), _) => spec.pieces.push(Piece::Ctrl(11, id, recs, last)),
                    (None, Inline::Equation { tex, .. }) => spec.pieces.push(Piece::Text(tex.clone(), last)),
                    (None, Inline::Shape(shape)) => spec.pieces.push(Piece::Text(shape.text.clone(), last)),
                    _ => {}
                },
                Inline::Note { id, endnote } => {
                    let recs = self.note(id, *endnote);
                    spec.pieces.push(Piece::Ctrl(17, ctrl_id(if *endnote { b"en  " } else { b"fn  " }), recs, last));
                }
                Inline::Field { field } if field == "page" => {
                    let mut b = Buf::default();
                    b.u32(ctrl_id(b"atno")).u32(self.page_format << 4).u16(1).u16(0).u16(0).u16(0);
                    spec.pieces.push(Piece::Ctrl(18, ctrl_id(b"atno"), vec![(CTRL_HEADER, 0, b.take())], last));
                }
                Inline::Field { field } if field == "pages" => {
                    let mut b = Buf::default();
                    b.u32(ctrl_id(b"atno")).u32(6).u16(1).u16(0).u16(0).u16(0);
                    spec.pieces.push(Piece::Ctrl(18, ctrl_id(b"atno"), vec![(CTRL_HEADER, 0, b.take())], last));
                }
                Inline::Field { field } if hwp_table::number_kind(field).is_some() => {
                    let (kind, number) = hwp_table::number_kind(field).unwrap_or((4, "1"));
                    let mut b = Buf::default();
                    b.u32(ctrl_id(b"atno")).u32(kind).u16(number.parse().unwrap_or(1)).u16(0).u16(0).u16(0);
                    spec.pieces.push(Piece::Ctrl(18, ctrl_id(b"atno"), vec![(CTRL_HEADER, 0, b.take())], last));
                }
                Inline::Field { field } if crate::hwpbands::parts(field).is_some() => {
                    if let Some((footer, apply, blocks)) = crate::hwpbands::blocks(field) {
                        let piece = self.band(footer, apply, &blocks, last);
                        spec.pieces.push(piece);
                    }
                }
                Inline::Field { field } if hwpplan::page_mark(field).is_some() => {
                    let mut b = Buf::default();
                    let id = match hwpplan::page_mark(field) {
                        Some(hwpplan::PageMark::Number(kind, _, n)) => {
                            b.u32(ctrl_id(b"nwno")).u32(kind).u16(n.min(65535) as u16);
                            ctrl_id(b"nwno")
                        }
                        Some(hwpplan::PageMark::Hide(bits)) => {
                            b.u32(ctrl_id(b"pghd")).u32(bits);
                            ctrl_id(b"pghd")
                        }
                        None => continue,
                    };
                    spec.pieces.push(Piece::Ctrl(21, id, vec![(CTRL_HEADER, 0, b.take())], last));
                }
                Inline::Field { field } if field.starts_with("calc:") => {
                    let mut b = Buf::default();
                    b.u32(ctrl_id(b"%for")).u32(0).u8(0).string(&crate::tablecalc::command(field).unwrap_or_default()).u32(self.next_instance()).u32(0);
                    spec.pieces.push(Piece::Ctrl(3, ctrl_id(b"%for"), vec![(CTRL_HEADER, 0, b.take())], last));
                    spec.pieces.push(Piece::Text(hwpplan::field_text(self.doc, field), last));
                    spec.pieces.push(Piece::FieldEnd(ctrl_id(b"%for"), last));
                }
                Inline::Field { field } => spec.pieces.push(Piece::Text(hwpplan::field_text(self.doc, field), last)),
            }
        }
        if field.is_some() {
            spec.pieces.push(Piece::FieldEnd(ctrl_id(b"%clk"), last));
        }
        self.fields(p, p.inlines.len(), last, &mut spec.pieces);
        spec
    }

    /// The paragraphs of a list (cell, header, note) as records at `level`.
    fn emit(&mut self, out: &mut Recs, paras: &[ParaSpec], level: u16, section: bool) {
        for (index, p) in paras.iter().enumerate() {
            let mut units: Vec<u16> = Vec::new();
            let mut shapes: Vec<(u32, u32)> = Vec::new();
            let mut mask = 0u32;
            let mut ctrls: Vec<&Recs> = Vec::new();
            // Tracked changes: from, to, kind and number.
            let mut ranges: Vec<(u32, u32, u32)> = Vec::new();
            let mut open: [Option<(u32, u32)>; 2] = [None, None];
            let shape_at = |units: &[u16], shapes: &mut Vec<(u32, u32)>, id: usize| {
                if shapes.last().is_none_or(|(_, last)| *last != id as u32) {
                    shapes.push((units.len() as u32, id as u32));
                }
            };
            for piece in &p.pieces {
                match piece {
                    Piece::Text(text, chars) => {
                        shape_at(&units, &mut shapes, *chars);
                        units.extend(text.encode_utf16());
                    }
                    Piece::Tab(chars) => {
                        shape_at(&units, &mut shapes, *chars);
                        units.extend_from_slice(&[9, 4000, 0, 0x0100, 0, 0, 0, 9]);
                        mask |= 1 << 9;
                    }
                    Piece::Break(chars) => {
                        shape_at(&units, &mut shapes, *chars);
                        units.push(10);
                        mask |= 1 << 10;
                    }
                    Piece::FieldEnd(id, chars) => {
                        shape_at(&units, &mut shapes, *chars);
                        units.extend_from_slice(&[4, (*id & 0xFFFF) as u16, (*id >> 16) as u16, 0, 0, 0, 0, 4]);
                        mask |= 1 << 4;
                    }
                    Piece::MemoEnd(number, chars) => {
                        shape_at(&units, &mut shapes, *chars);
                        units.extend_from_slice(&[4, 0x6D65, 0x0025, 0xFF05, 0x00FF, *number as u16, 0, 4]);
                        mask |= 1 << 4;
                    }
                    Piece::Change(inserted, id) => {
                        let (at, kind) = (units.len() as u32, if *inserted { 0x10 } else { 0x11 });
                        let open = &mut open[usize::from(*inserted)];
                        if let Some((from, id)) = open.take().filter(|o| o.0 < at) {
                            ranges.push((from, at, kind << 24 | id));
                        }
                        *open = id.map(|id| (at, id));
                    }
                    Piece::Ctrl(code, id, recs, chars) => {
                        shape_at(&units, &mut shapes, *chars);
                        units.extend_from_slice(&[*code, (*id & 0xFFFF) as u16, (*id >> 16) as u16, 0, 0, 0, 0, *code]);
                        mask |= 1 << code;
                        ctrls.push(recs);
                    }
                }
            }
            if shapes.is_empty() {
                shapes.push((0, p.style_chars as u32));
            }
            for (k, kind) in [(1, 0x10), (0, 0x11)] {
                if let Some((from, id)) = open[k].filter(|o| o.0 < units.len() as u32) {
                    ranges.push((from, units.len() as u32, kind << 24 | id));
                }
            }
            units.push(13);
            let last = index + 1 == paras.len();
            let mut head = Buf::default();
            head.u32(units.len() as u32 | if last { 0x8000_0000 } else { 0 })
                .u32(mask)
                .u16(p.para as u16)
                .u8(p.style as u8)
                .u8(if section && index == 0 { 0x03 } else { (if p.page_break { 0x04 } else if p.column_break { 0x08 } else { 0 }) | u8::from(p.new_columns) << 1 })
                .u16(shapes.len() as u16)
                .u16(ranges.len() as u16)
                .u16(1)
                .u32(0)
                .u16(0);
            out.push((PARA_HEADER, level, head.take()));
            if units.len() > 1 {
                let mut text = Buf::default();
                for u in &units {
                    text.u16(*u);
                }
                out.push((PARA_TEXT, level + 1, text.take()));
            }
            let mut cs = Buf::default();
            for (pos, id) in &shapes {
                cs.u32(*pos).u32(*id);
            }
            out.push((PARA_CHAR_SHAPE, level + 1, cs.take()));
            // One line segment; the reader lays the text out again.
            let height = self.plan.chars.get(p.style_chars).map(|c| c.height).unwrap_or(1000);
            let line = self.plan.paras.get(p.para).map(|s| s.line).unwrap_or(160);
            let mut seg = Buf::default();
            seg.u32(0).i32(0).i32(height).i32(height).i32(height * 85 / 100).i32(height * (line - 100) / 100).i32(0).i32(self.plan.text_width as i32).u32(0x0006_0000);
            out.push((PARA_LINE_SEG, level + 1, seg.take()));
            if !ranges.is_empty() {
                let mut b = Buf::default();
                for (from, to, tag) in &ranges {
                    b.u32(*from).u32(*to).u32(*tag);
                }
                out.push((PARA_RANGE_TAG, level + 1, b.take()));
            }
            for recs in ctrls {
                for (tag, rel, data) in recs.iter() {
                    out.push((*tag, level + 1 + rel, data.clone()));
                }
            }
        }
    }

    /// The paragraphs of a list as records relative to a control (LIST_HEADER's level).
    fn list_recs(&mut self, blocks: &[Block], list_header: Vec<u8>) -> Recs {
        let mut paras = self.blocks(blocks);
        if paras.is_empty() {
            paras.push(self.empty("p", false));
        }
        let mut header = list_header;
        header[0..2].copy_from_slice(&(paras.len() as u16).to_le_bytes());
        let mut out: Recs = vec![(LIST_HEADER, 1, header)];
        self.emit(&mut out, &paras, 1, false);
        out
    }

    fn next_instance(&mut self) -> u32 {
        self.instance += 1;
        0x1000_0000 + self.instance
    }

    fn table(&mut self, table: &Table) -> (Recs, Paragraph) {
        let laid = self.plan.table(table);
        let raw = &laid.raw;
        let instance = self.next_instance();
        let mut out: Recs = vec![(CTRL_HEADER, 0, hwp_table::control(raw, instance))];
        if let Some(c) = &raw.caption {
            let recs = self.list_recs(&c.blocks, hwp_table::caption(c, raw.place.width));
            out.extend(recs);
        }
        out.push((TABLE, 1, hwp_table::record(raw, laid.cols)));
        for (c, cell) in raw.cells.iter().zip(&laid.cells) {
            out.extend(self.list_recs(&cell.blocks, hwp_table::cell(c, raw.pad)));
        }
        (out, laid.host)
    }

    fn note(&mut self, id: &str, endnote: bool) -> Recs {
        let notes = if endnote { &self.doc.endnotes } else { &self.doc.footnotes };
        let blocks = notes.iter().find(|n| n.id == id).map(|n| n.blocks.clone()).unwrap_or_default();
        let number = if endnote {
            self.endnotes += 1;
            self.endnotes
        } else {
            self.footnotes += 1;
            self.footnotes
        };
        let mut paras = self.blocks(&blocks);
        if paras.is_empty() {
            paras.push(self.empty("p", false));
        }
        // The note's own number, then a space.
        let mut atno = Buf::default();
        let format = crate::hwpfields::number_code(&self.note_shape(endnote).format);
        atno.u32(ctrl_id(b"atno")).u32(if endnote { 2 } else { 1 } | format << 4).u16(number as u16).u16(0).u16(0).u16(0x29);
        let chars = paras[0].style_chars;
        paras[0].pieces.insert(0, Piece::Ctrl(18, ctrl_id(b"atno"), vec![(CTRL_HEADER, 0, atno.take())], chars));
        paras[0].pieces.insert(1, Piece::Text(" ".into(), chars));
        let mut head = Buf::default();
        head.u32(ctrl_id(if endnote { b"en  " } else { b"fn  " })).u32(number).u16(0).u16(0x29).u32(0).u32(0);
        let mut out: Recs = vec![(CTRL_HEADER, 0, head.take())];
        let mut list = Buf::default();
        list.u16(paras.len() as u16).u16(0).u32(0).zeros(8);
        out.push((LIST_HEADER, 1, list.take()));
        self.emit(&mut out, &paras, 1, false);
        out
    }

    /// The controls the first paragraph starts with: section and columns, headers and footers.
    fn section_controls(&mut self, page: &PageSetup, first: bool) -> Vec<Piece> {
        let doc = self.doc;
        let x = &page.x;
        self.page_format = crate::hwpfields::number_code(&x.number_format);
        // The page's border and colour.
        let sides = if x.has_borders() { x.borders.iter().map(|b| if b.is_empty() { "none".to_string() } else { b.clone() }).collect() } else if doc.look.page_border.is_empty() { Vec::new() } else { vec![doc.look.page_border.clone(); 4] };
        let page_fill = self.plan.page_fill(doc, sides.clone());
        let space = if x.border_space > 0.0 { hwpplan::unit(x.border_space) } else if sides.is_empty() { 1417 } else { 2400 } as u16;
        // (Bits 20 and 21: the section starts on an odd or even page.)
        let starts = match x.starts_on.as_str() {
            "odd" => 1u32 << 20,
            "even" => 2 << 20,
            _ => 0,
        };
        let start = if page.start_number > 1 || (x.restart && !first) { page.start_number.max(1) } else { 0 } as u16;
        // (A first page without header or footer.)
        let title = if first { doc.different_first } else { x.title_page };
        let own = x.own.as_deref();
        let none = |name: &str, usual: &[Block]| title && crate::pagex::blank(if first { usual } else { own.and_then(|o| o.get(name)).map_or(&[], |b| b) });
        let hidden = u32::from(none("firstHeader", &doc.first_header)) | u32::from(none("firstFooter", &doc.first_footer)) << 1;
        let chars = self.plan.style_chars("p");
        let gap = mm_unit(page.column_gap.max(0.0)) as u16;
        let mut sec = Buf::default();
        let masters = crate::hwplook::masters_of(doc, page);
        let under = masters.iter().map(|(k, _)| crate::hwplook::MASTERS[*k].2).fold(0, |a, b| a | b);
        sec.u32(ctrl_id(b"secd")).u32(u32::from(page.vertical) << 16 | starts | hidden | under | u32::from(page.x.border_pages == "first") << 8 | u32::from(self.doc.look.x.background_pages == "first") << 9).u16(gap).u16(0).u16(0).u32(8000).u16(1).u16(start).zeros(16);
        let mut recs: Recs = vec![(CTRL_HEADER, 0, sec.take())];
        let (top, header) = room(page.margin_top, page.header_distance);
        let (bottom, footer) = room(page.margin_bottom, page.footer_distance);
        let mut def = Buf::default();
        def.u32(mm_unit(page.width.min(page.height)) as u32).u32(mm_unit(page.width.max(page.height)) as u32);
        for v in [mm_unit(page.margin_left), mm_unit(page.margin_right), top, bottom, header, footer, mm_unit(x.gutter)] {
            def.u32(v as u32);
        }
        def.u32(u32::from(page.landscape()) | if x.gutter_top { 2 << 1 } else if x.facing { 1 << 1 } else { 0 });
        recs.push((PAGE_DEF, 1, def.take()));
        for endnote in [false, true] {
            recs.push((FOOTNOTE_SHAPE, 1, self.note_shape(endnote).record(self.plan.text_width, endnote)));
        }
        for _ in 0..3 {
            let mut b = Buf::default();
            b.u32(u32::from(!x.border_text)).u16(space).u16(space).u16(space).u16(space).u16(page_fill as u16);
            recs.push((PAGE_BORDER_FILL, 1, b.take()));
        }
        let height = (mm_unit(page.height) - mm_unit(page.margin_top) - mm_unit(page.margin_bottom)).max(0);
        for (which, html) in masters {
            let mut list = Buf::default();
            list.u16(0).u32(0).u16(0).u32(self.plan.text_width as u32).u32(height as u32).u8(0).u8(0).u16(if which == 3 { 3 } else { 0 }).zeros(14);
            let blocks = crate::import::html::read(html).blocks;
            recs.extend(self.list_recs(&blocks, list.take()));
        }
        let mut out = vec![Piece::Ctrl(2, ctrl_id(b"secd"), recs, chars)];
        out.push(self.columns(page));
        for (is_footer, apply, blocks) in hwpplan::section_bands(doc, page, first) {
            out.push(self.band(is_footer, apply, blocks, chars));
        }
        out
    }

    /// The control of a header or footer.
    fn band(&mut self, footer: bool, apply: u32, blocks: &[Block], chars: usize) -> Piece {
        let (id, height) = if footer { (b"foot", self.band_heights[1]) } else { (b"head", self.band_heights[0]) };
        let mut head = Buf::default();
        head.u32(ctrl_id(id)).u32(apply).u32(0);
        let mut recs: Recs = vec![(CTRL_HEADER, 0, head.take())];
        let mut list = Buf::default();
        let valign = if footer { 2u32 << 5 } else { 0 };
        list.u16(0).u16(0).u32(valign).u32(self.plan.text_width as u32).u32(height as u32).zeros(18);
        recs.extend(self.list_recs(blocks, list.take()));
        Piece::Ctrl(16, ctrl_id(id), recs, chars)
    }

    fn note_shape(&self, endnote: bool) -> crate::hwplook::NoteShape {
        let usual = crate::pagex::NoteLook::default();
        crate::hwplook::NoteShape::of(self.doc.look.x.notes.as_ref().unwrap_or(&usual), endnote)
    }

    /// The columns from here on.
    fn columns(&mut self, page: &PageSetup) -> Piece {
        let n = u16::from(page.columns.max(1));
        let own = page.x.columns.len() == usize::from(n) && n > 1;
        let mut col = Buf::default();
        col.u32(ctrl_id(b"cold")).u16((n << 2) | if own { 0 } else { 0x1000 } | crate::pagex::hwp_column_kind(&page.x.column_kind));
        if own {
            col.u16(0);
            for c in &page.x.columns {
                col.u16(mm_unit(c[0]) as u16).u16(mm_unit(c[1]) as u16);
            }
        } else {
            col.u16(mm_unit(page.column_gap.max(0.0)) as u16).u16(0);
        }
        // The line between them: kind, width, colour.
        let x = &page.x;
        let kind = crate::pagex::COLUMN_RULES.iter().find(|k| k.0 == x.column_rule_style).map_or(1, |k| k.1);
        let color = util::rgb(&x.column_rule_color).map_or(0, colorref);
        col.u8(if page.column_line && n > 1 { kind } else { 0 }).u8(crate::pagex::hwp_width_index(x.column_rule_width)).u32(color);
        Piece::Ctrl(2, ctrl_id(b"cold"), vec![(CTRL_HEADER, 0, col.take())], self.plan.style_chars("p"))
    }

    fn doc_info(&self, sections: usize) -> Vec<u8> {
        let plan = &self.plan;
        let mut out = Vec::new();
        let mut b = Buf::default();
        b.u16(sections as u16).u16(1).u16(1).u16(1).u16(1).u16(1).u16(1).u32(0).u32(0).u32(0);
        record(&mut out, DOCUMENT_PROPERTIES, 0, &b.take());
        let fonts = plan.fonts.len() as i32;
        let counts = [plan.pictures.len() as i32, fonts, fonts, fonts, fonts, fonts, fonts, fonts, plan.fills.len() as i32, plan.chars.len() as i32, plan.tabs.len() as i32, plan.numberings.len() as i32 + 1, plan.bullets.len() as i32, plan.paras.len() as i32, plan.styles.len() as i32, 0, self.around.changes.len() as i32, self.around.authors.len() as i32];
        for c in counts {
            b.i32(c);
        }
        record(&mut out, ID_MAPPINGS, 0, &b.take());
        for pic in &plan.pictures {
            match (pic.link.as_str(), pic.ext.as_str()) {
                ("", "ole") => b.u16(0x0102).u16(pic.id as u16).string("OLE"),
                ("", ext) => b.u16(0x0101).u16(pic.id as u16).string(ext),
                (path, _) => b.u16(0x0100).string(path).string(path),
            };
            record(&mut out, BIN_DATA, 1, &b.take());
        }
        for _ in 0..7 {
            for font in &plan.fonts {
                b.u8(0x01).string(font);
                record(&mut out, FACE_NAME, 1, &b.take());
            }
        }
        for fill in &plan.fills {
            record(&mut out, BORDER_FILL, 1, &hwp_table::fill_record(fill));
        }
        for c in &plan.chars {
            for slot in 0..7 {
                b.u16(if slot == 1 { c.latin } else { c.font } as u16);
            }
            b.0.extend_from_slice(&[c.scale; 7]);
            b.0.extend(std::iter::repeat_n(c.spacing as u8, 7));
            b.0.extend_from_slice(&[100; 7]);
            b.0.extend_from_slice(&[c.offset as u8; 7]);
            let mut prop = 0u32;
            if c.italic {
                prop |= 1;
            }
            if c.bold {
                prop |= 2;
            }
            if !c.underline.is_empty() {
                let shape = match c.underline.as_str() {
                    "double" => 7,
                    "dotted" => 2,
                    "dashed" => 1,
                    "wavy" => 11,
                    _ => 0,
                };
                prop |= (1 << 2) | (shape << 4);
            } else if c.overline {
                prop |= 3 << 2;
            }
            if c.sup {
                prop |= 1 << 15;
            }
            if c.sub {
                prop |= 1 << 16;
            }
            if c.strike {
                prop |= 1 << 18;
            }
            prop |= u32::from(c.mark) << 21;
            if c.double_strike {
                prop |= 7 << 26;
            }
            if c.outline {
                prop |= 1 << 8;
            }
            if c.emboss {
                prop |= 1 << 13;
            }
            if c.engrave {
                prop |= 1 << 14;
            }
            if plan.font_space {
                prop |= 1 << 25;
            }
            let (shadow, dx, dy) = match c.shadow {
                Some((color, x, y)) => {
                    prop |= 1 << 11;
                    (colorref(color), x as u8, y as u8)
                }
                None => (0x00B2_B2B2, 10, 10),
            };
            b.i32(c.height).u32(prop).u8(dx).u8(dy).u32(colorref(c.color)).u32(colorref(c.line.unwrap_or(c.color))).u32(c.shade.map(colorref).unwrap_or(0xFFFF_FFFF)).u32(shadow).u16(c.fill as u16).u32(0);
            record(&mut out, CHAR_SHAPE, 1, &b.take());
        }
        for tabs in &plan.tabs {
            record(&mut out, TAB_DEF, 1, &crate::hwplook::tabs_record(tabs));
        }
        // The headings' numbers, then those of the lists: the format, the text and the first number of each level.
        let headings = (0..7).map(|k| plan.outline.get(k).map_or_else(|| ("decimal".into(), String::new(), 1), |l| (l.format.clone(), crate::hwpfields::level_text(&l.text), l.start.max(1)))).collect();
        let lists = plan.numberings.iter().map(|d| (0..7).map(|k| d.level(k)).map(|(f, t, s)| (f.to_string(), t, s)).collect());
        let mut defs = std::iter::once([None; 7]).chain(plan.numberings.iter().map(|d| d.chars));
        for levels in std::iter::once(headings).chain(lists).collect::<Vec<Vec<(String, String, u32)>>>() {
            let chars = defs.next().unwrap_or_default();
            for ((format, text, _), chars) in levels.iter().zip(chars) {
                // Left, as wide as it is, indented by itself; the number's format.
                let empty = text.is_empty();
                b.u32(if empty { 0 } else { 0xC } | (crate::hwpfields::number_code(format) << 5)).u16(0).u16(if empty { 0 } else { 50 }).u32(chars.map_or(u32::MAX, |c| c as u32)).string(text);
            }
            b.u16(0);
            for (_, _, start) in &levels {
                b.u32(*start);
            }
            record(&mut out, NUMBERING, 1, &b.take());
        }
        for (format, picture) in plan.bullets.iter().zip(&plan.bullet_pictures) {
            let mut sign = [0u16; 2];
            hwpplan::bullet_char(format).encode_utf16(&mut sign);
            b.u32(0x8).u16(0).u16(50).u32(u32::MAX).u16(sign[0]).u32(u32::from(*picture > 0)).zeros(3).u8(*picture as u8).u16(0);
            record(&mut out, BULLET, 1, &b.take());
        }
        for p in &plan.paras {
            let align: u32 = match p.align {
                "left" => 1,
                "right" => 2,
                "center" => 3,
                "distribute" => 4,
                "divide" => 5,
                _ => 0,
            };
            let (kind, level, id) = match p.head {
                Head::None => (0, 0, 0),
                Head::Outline(level) => (1, level, 0),
                Head::Number(id, level) => (2, level, id),
                Head::Bullet(id, level) => (3, level, id),
            };
            let outline = kind << 23 | u32::from(level) << 25;
            let letters = match p.letters {
                None => 0x80,
                Some(false) => u32::from(p.latin_anywhere) << 6,
                Some(true) => 0x80 | 2 << 5,
            };
            let kind = if p.fixed { 1 } else if p.between { 2 } else if p.at_least { 3 } else { 0 };
            let prop = 0x100 | u32::from(p.tight) << 9 | letters | outline | (u32::from(p.widows) << 16) | (u32::from(p.valign) << 20) | if p.at_least { 0 } else { kind } | (align << 2) | (u32::from(p.keep_with_next) << 17) | (u32::from(p.keep_lines) << 18) | (u32::from(p.joined) << 28);
            b.u32(prop).i32(p.left).i32(p.right).i32(p.indent).i32(p.prev).i32(p.next).i32(p.line).u16(p.tab as u16).u16(id as u16).u16(p.fill as u16).u16(p.pad as u16).u16(p.pad as u16).u16(p.pad as u16).u16(p.pad as u16).u32(u32::from(p.one_line)).u32(kind).u32(p.line as u32).u32(0);
            record(&mut out, PARA_SHAPE, 1, &b.take());
        }
        for s in &plan.styles {
            b.string(&s.name).string(&s.eng).u8(0).u8(s.next as u8).u16(0x0412).u16(s.para as u16).u16(s.chars as u16).u16(0);
            record(&mut out, STYLE, 1, &b.take());
        }
        for author in &self.around.authors {
            let units: Vec<u16> = author.encode_utf16().collect();
            b.u32(units.len() as u32);
            for u in units {
                b.u16(u);
            }
            b.u32(1).u32(8);
            record(&mut out, TRACK_CHANGE_AUTHOR, 1, &b.take());
        }
        for (inserted, author, date) in &self.around.changes {
            b.u32(if *inserted { 0x10 } else { 0x11 });
            let at = crate::hwpmarks::date_parts(date).unwrap_or([2024, 1, 1, 0, 0, 0]);
            for v in &at[..5] {
                b.u16(*v);
            }
            b.u16(*author as u16 + 1).u16(0).u32(0).u32(0);
            record(&mut out, TRACK_CHANGE, 1, &b.take());
        }
        record(&mut out, COMPATIBLE_DOCUMENT, 0, &[0, 0, 0, 0]);
        record(&mut out, LAYOUT_COMPATIBILITY, 1, &[0; 20]);
        out
    }
}
