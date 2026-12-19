//! HWP 5.0 binary documents (.hwp): a compound file with FileHeader, DocInfo (fonts, shapes,
//! styles), BodyText/Section0 (paragraph records) and BinData (pictures); DocInfo and the section
//! are raw-deflate compressed lists of tagged records.
//!
//! Lists are written as text markers (the binary numbering records are left out).

use super::hwpplan::{self, column_widths, mm_unit, Plan};
use crate::import::hwp::{ctrl_id, SIGNATURE};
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
const PARA_SHAPE: u16 = 25;
const STYLE: u16 = 26;
const COMPATIBLE_DOCUMENT: u16 = 30;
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
const TABLE: u16 = 77;
const SHAPE_COMPONENT_PICTURE: u16 = 85;

/// Records with levels relative to where they are put.
type Recs = Vec<(u16, u16, Vec<u8>)>;

/// Little-endian byte building.
#[derive(Default)]
struct Buf(Vec<u8>);

impl Buf {
    fn u8(&mut self, v: u8) -> &mut Self {
        self.0.push(v);
        self
    }
    fn u16(&mut self, v: u16) -> &mut Self {
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
    fn u32(&mut self, v: u32) -> &mut Self {
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
    fn i32(&mut self, v: i32) -> &mut Self {
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
    fn zeros(&mut self, n: usize) -> &mut Self {
        self.0.extend(std::iter::repeat_n(0, n));
        self
    }
    fn string(&mut self, text: &str) -> &mut Self {
        let units: Vec<u16> = text.encode_utf16().collect();
        self.u16(units.len() as u16);
        for u in units {
            self.u16(u);
        }
        self
    }
    fn f64(&mut self, v: f64) -> &mut Self {
        self.0.extend_from_slice(&v.to_le_bytes());
        self
    }
    fn take(&mut self) -> Vec<u8> {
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
}

struct ParaSpec {
    para: usize,
    style: usize,
    style_chars: usize,
    page_break: bool,
    pieces: Vec<Piece>,
}

struct Writer<'d> {
    doc: &'d Document,
    plan: Plan,
    footnotes: u32,
    endnotes: u32,
    instance: u32,
    /// How the page numbers of the section being written read (hwpfields.rs).
    page_format: u32,
}

pub fn write(doc: &Document) -> util::Result<Vec<u8>> {
    let mut w = Writer { doc, plan: Plan::new(doc), footnotes: 0, endnotes: 0, instance: 0, page_format: 0 };
    let mut bodies = Vec::new();
    for (index, s) in hwpplan::sections(doc).iter().enumerate() {
        w.plan.set_width(s.page);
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
    let info = w.doc_info(bodies.len());

    let mut header = Buf::default();
    header.0.extend_from_slice(SIGNATURE);
    header.zeros(32 - SIGNATURE.len());
    // Version 5.1.0.0; compressed.
    header.u32(0x0501_0000).u32(0x1).zeros(256 - 40);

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
    if !w.plan.pictures.is_empty() {
        cfb.create_storage("/BinData").map_err(|e| e.to_string())?;
        for pic in &w.plan.pictures {
            put(&mut cfb, &format!("/BinData/BIN{:04X}.{}", pic.id, pic.ext), &deflate(&pic.bytes)?)?;
        }
    }
    let preview: Vec<u8> = doc.plain_text().chars().take(1024).collect::<String>().encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    put(&mut cfb, "/PrvText", &preview)?;
    cfb.flush().map_err(|e| e.to_string())?;
    Ok(cfb.into_inner().into_inner())
}

impl Writer<'_> {
    fn empty(&mut self, style: &str, page_break: bool) -> ParaSpec {
        ParaSpec { para: self.plan.style_para(style), style: self.plan.style(style), style_chars: self.plan.style_chars(style), page_break, pieces: Vec::new() }
    }

    fn blocks(&mut self, blocks: &[Block]) -> Vec<ParaSpec> {
        let mut out = Vec::new();
        let mut page_break = false;
        let mut counter = super::ListCounter::default();
        for block in blocks {
            match block {
                Block::Paragraph(p) => {
                    let n = counter.next(p.list.as_ref());
                    let spec = self.paragraph(p, page_break || p.page_break_before, n);
                    out.push(spec);
                    page_break = false;
                    for caption in hwpplan::image_captions(p) {
                        out.push(self.paragraph(&Paragraph::text("caption", caption), false, 0));
                    }
                }
                Block::Table(table) => {
                    counter.next(None);
                    let recs = self.table(table);
                    let mut spec = self.empty("p", page_break);
                    spec.pieces.push(Piece::Ctrl(11, ctrl_id(b"tbl "), recs, spec.style_chars));
                    out.push(spec);
                    page_break = false;
                    if !table.caption.is_empty() {
                        out.push(self.paragraph(&Paragraph::text("caption", &table.caption), false, 0));
                    }
                }
                Block::PageBreak | Block::SectionBreak { .. } => page_break = true,
                // No column break in the format's simple paragraphs: the text goes on.
                Block::ColumnBreak | Block::SubDoc(_) | Block::SubDocEnd => {}
                Block::Rule => {
                    out.push(self.empty("p", page_break));
                    page_break = false;
                }
                Block::Toc { levels, label } => {
                    for (level, text, _) in super::toc_entries(self.doc, *levels, label) {
                        let mut p = Paragraph::text("p", &text);
                        p.indent_left = 10.0 * f32::from(level.saturating_sub(1));
                        p.space_after = Some(0.0);
                        out.push(self.paragraph(&p, page_break, 0));
                        page_break = false;
                    }
                }
            }
        }
        if page_break {
            out.push(self.empty("p", true));
        }
        out
    }

    fn paragraph(&mut self, p: &Paragraph, page_break: bool, number: u32) -> ParaSpec {
        // Lists: a marker in front and the indent of the level.
        let mut plain = p.clone();
        let mut marker = String::new();
        if let Some(list) = &p.list {
            marker = if let Some(checked) = list.checked {
                if checked { "☑ ".into() } else { "☐ ".into() }
            } else if list.ordered {
                format!("{} ", util::list_marker(&list.format, true, number))
            } else {
                format!("{} ", hwpplan::bullet_char(&list.format))
            };
            plain.list = None;
            if plain.indent_left == 0.0 {
                plain.indent_left = 18.0 * f32::from(list.level + 1);
                plain.indent_first = -18.0;
            }
        }
        let mut spec = ParaSpec {
            para: self.plan.para(&plain),
            style: self.plan.style(&p.style),
            style_chars: self.plan.style_chars(&p.style),
            page_break,
            pieces: Vec::new(),
        };
        let mut last = spec.style_chars;
        if !marker.is_empty() {
            let chars = p.inlines.iter().find_map(|i| if let Inline::Text(r) = i { Some(self.plan.chars(&r.marks, &p.style)) } else { None }).unwrap_or(last);
            spec.pieces.push(Piece::Text(marker, chars));
        }
        let mut field: Option<&Control> = None;
        for (index, inline) in p.inlines.iter().enumerate() {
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
                    if run.marks.del.is_some() {
                        continue;
                    }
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
                Inline::Image(image) => {
                    if let Some(recs) = self.picture(image) {
                        spec.pieces.push(Piece::Ctrl(11, ctrl_id(b"gso "), recs, last));
                    }
                }
                Inline::Note { id, endnote } => {
                    let recs = self.note(id, *endnote);
                    spec.pieces.push(Piece::Ctrl(17, ctrl_id(if *endnote { b"en  " } else { b"fn  " }), recs, last));
                }
                Inline::Field { field } if field == "page" => {
                    let mut b = Buf::default();
                    b.u32(ctrl_id(b"atno")).u32(self.page_format << 4).u16(1).u16(0).u16(0).u16(0);
                    spec.pieces.push(Piece::Ctrl(18, ctrl_id(b"atno"), vec![(CTRL_HEADER, 0, b.take())], last));
                }
                Inline::Field { field } if hwpplan::page_mark(field).is_some() => {
                    let mut b = Buf::default();
                    let id = match hwpplan::page_mark(field) {
                        Some(hwpplan::PageMark::Number(n)) => {
                            b.u32(ctrl_id(b"nwno")).u32(0).u16(n.min(65535) as u16);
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
                Inline::Equation { tex, .. } => spec.pieces.push(Piece::Text(tex.clone(), last)),
                Inline::Shape(shape) => spec.pieces.push(Piece::Text(shape.text.clone(), last)),
            }
        }
        if field.is_some() {
            spec.pieces.push(Piece::FieldEnd(ctrl_id(b"%clk"), last));
        }
        spec
    }

    /// The paragraphs of a list (cell, header, note) as records at `level`.
    fn emit(&mut self, out: &mut Recs, paras: &[ParaSpec], level: u16, section: bool) {
        for (index, p) in paras.iter().enumerate() {
            let mut units: Vec<u16> = Vec::new();
            let mut shapes: Vec<(u32, u32)> = Vec::new();
            let mut mask = 0u32;
            let mut ctrls: Vec<&Recs> = Vec::new();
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
            units.push(13);
            let last = index + 1 == paras.len();
            let mut head = Buf::default();
            head.u32(units.len() as u32 | if last { 0x8000_0000 } else { 0 })
                .u32(mask)
                .u16(p.para as u16)
                .u8(p.style as u8)
                .u8(if section && index == 0 { 0x03 } else if p.page_break { 0x04 } else { 0 })
                .u16(shapes.len() as u16)
                .u16(0)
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
            seg.u32(0).i32(0).i32(height).i32(height).i32(height * 85 / 100).i32(height * (line - 100).max(0) / 100).i32(0).i32(self.plan.text_width as i32).u32(0x0006_0000);
            out.push((PARA_LINE_SEG, level + 1, seg.take()));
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

    /// The shared object properties of tables and drawing objects (CTRL_HEADER).
    fn object(&mut self, id: &[u8; 4], prop: u32, (width, height): (i64, i64), margin: i16, offset: (i64, i64), description: &str) -> Vec<u8> {
        let mut b = Buf::default();
        let instance = self.next_instance();
        b.u32(ctrl_id(id)).u32(prop).i32(offset.1 as i32).i32(offset.0 as i32).u32(width as u32).u32(height as u32).i32(0);
        for _ in 0..4 {
            b.u16(margin as u16);
        }
        b.u32(instance).i32(0).string(description);
        b.take()
    }

    fn table(&mut self, table: &Table) -> Recs {
        let grid = table.grid();
        let rows = grid.len();
        let cols = grid.first().map(|r| r.len()).unwrap_or(0);
        let widths = column_widths(table, cols, self.plan.text_width);
        let heights: Vec<i64> = table.rows.iter().map(|r| hwpplan::unit(r.height).max(1000)).collect();
        let borders = table.borders != "none";
        let table_fill: u16 = if borders { 3 } else { 2 };
        // Wrap top and bottom, relative to the paragraph and column; numbered as a table.
        let align = match table.align.as_str() {
            "center" => 1u32,
            "right" => 2,
            _ => 0,
        };
        let prop = 0x082A_2210 | (align << 10);
        let mut out: Recs = vec![(CTRL_HEADER, 0, self.object(b"tbl ", prop, (widths.iter().sum(), heights.iter().sum()), 283, (0, 0), ""))];
        let mut t = Buf::default();
        let repeat = if table.header_rows > 0 && rows > 1 { 0x4 } else { 0 };
        let ([l, r, top, b], _) = hwpplan::cell_margin(&[], &table.x.margins);
        let split = if table.x.keep_rows { 1 } else { 2 };
        t.u32(0x0400_0000 | split | repeat).u16(rows as u16).u16(cols as u16).u16(hwpplan::unit(table.x.spacing) as u16).u16(l as u16).u16(r as u16).u16(top as u16).u16(b as u16);
        for line in &grid {
            t.u16(line.iter().filter(|c| c.is_some()).count() as u16);
        }
        t.u16(table_fill).u16(0);
        out.push((TABLE, 1, t.take()));
        for (r, line) in grid.iter().enumerate() {
            for (c, slot) in line.iter().enumerate() {
                let Some(cell) = slot else { continue };
                let colspan = (cell.colspan.max(1) as usize).min(cols - c);
                let rowspan = (cell.rowspan.max(1) as usize).min(rows - r);
                let width: i64 = widths[c..c + colspan].iter().sum();
                let height: i64 = heights.get(r..r + rowspan).map(|h| h.iter().sum()).unwrap_or(1000);
                let diagonals = [cell.x.diagonal_down.clone(), cell.x.diagonal_up.clone()];
                let fill = match util::rgb(&util::normalize_color(&cell.shading)) {
                    color if color.is_some() || cell.borders.iter().chain(&diagonals).any(|b| !b.is_empty()) => self.plan.fill_all(hwpplan::FillPr { borders, color, sides: cell.borders.clone(), diagonals }) as u16,
                    _ => table_fill,
                };
                let valign = match cell.valign.as_str() {
                    "middle" => 1u32,
                    "bottom" => 2,
                    _ => 0,
                };
                let mut h = Buf::default();
                let ([ml, mr, mt, mb], own) = hwpplan::cell_margin(&cell.x.margins, &table.x.margins);
                let turned = u32::from(!cell.x.direction.is_empty()) | (u32::from(cell.x.no_wrap) << 3);
                h.u16(1).u16(0).u32(valign << 5 | turned | (u32::from(own) << 16)).u16(c as u16).u16(r as u16).u16(colspan as u16).u16(rowspan as u16).u32(width as u32).u32(height as u32).u16(ml as u16).u16(mr as u16).u16(mt as u16).u16(mb as u16).u16(fill).u32(width as u32).zeros(9);
                out.extend(self.list_recs(&cell.blocks, h.take()));
            }
        }
        out
    }

    fn picture(&mut self, image: &Image) -> Option<Recs> {
        let (bin, w, h) = self.plan.picture(image)?;
        let (wrap, align) = image.placement();
        let wrap_bits: u32 = match wrap {
            "square" => 0,
            "behind" => 2,
            "front" => 3,
            _ => 1,
        };
        let horz: u32 = match align {
            "center" => 1,
            "right" => 2,
            _ => 0,
        };
        let inline = u32::from(wrap == "inline");
        // Relative to the paragraph and column, numbered as a picture.
        let prop = 0x040A_2210 | inline | (wrap_bits << 21) | (horz << 10);
        let offset = if matches!(wrap, "behind" | "front") { (hwpplan::unit(image.x), hwpplan::unit(image.y)) } else { (0, 0) };
        let margin = hwpplan::unit(image.dist) as i16;
        let mut out: Recs = vec![(CTRL_HEADER, 0, self.object(b"gso ", prop, (w, h), margin, offset, &image.alt))];
        let (w32, h32) = (w as i32, h as i32);
        let fx = &image.fx;
        let ([dw, dh], [cl, ct, cr, cb]) = hwpplan::clip(fx, w, h);
        let effect = match fx.tone.as_str() {
            "gray" | "sepia" => 1,
            "black" => 2,
            _ => 0,
        };
        let pic = ctrl_id(b"$pic");
        let mut s = Buf::default();
        s.u32(pic).u32(pic).i32(0).i32(0).u16(0).u16(1).i32(w32).i32(h32).i32(w32).i32(h32).u32(0x2408_0000 | u32::from(fx.flip_h) | (u32::from(fx.flip_v) << 1)).u16(fx.rotate.round() as u16).i32(w32 / 2).i32(h32 / 2).u16(1);
        let (sin, cos) = f64::from(fx.rotate).to_radians().sin_cos();
        let same = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
        for matrix in [same, same, [cos, -sin, 0.0, sin, cos, 0.0]] {
            for v in matrix {
                s.f64(v);
            }
        }
        out.push((SHAPE_COMPONENT, 1, s.take()));
        let mut p = Buf::default();
        p.u32(0).i32(0).u32(0);
        for (x, y) in [(0, 0), (w32, 0), (w32, h32), (0, h32)] {
            p.i32(x).i32(y);
        }
        p.i32(cl as i32).i32(ct as i32).i32(cr as i32).i32(cb as i32).zeros(8);
        p.u8(fx.brightness.round() as i8 as u8).u8(fx.contrast.round() as i8 as u8).u8(effect).u16(bin as u16).u8((fx.transparency * 2.55).round() as u8).u32(0).u32(0).i32(dw as i32).i32(dh as i32).u8(0);
        out.push((SHAPE_COMPONENT_PICTURE, 2, p.take()));
        Some(out)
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
        atno.u32(ctrl_id(b"atno")).u32(if endnote { 2 } else { 1 }).u16(number as u16).u16(0).u16(0).u16(0x29);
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
        let color = util::rgb(&util::normalize_color(&doc.look.page_color));
        let page_fill = if sides.is_empty() && color.is_none() { 1 } else { self.plan.fill_sides(false, color, &sides) };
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
        let outline = u16::from(!self.plan.outline.is_empty());
        let chars = self.plan.style_chars("p");
        let gap = mm_unit(page.column_gap.max(0.0)) as u16;
        let mut sec = Buf::default();
        sec.u32(ctrl_id(b"secd")).u32(u32::from(page.vertical) << 16 | starts | hidden).u16(gap).u16(0).u16(0).u32(8000).u16(outline).u16(start).zeros(16);
        let mut recs: Recs = vec![(CTRL_HEADER, 0, sec.take())];
        let split = |margin: f32, distance: f32| {
            let (margin, distance) = (mm_unit(margin), mm_unit(distance));
            if distance > 0 && distance < margin {
                (distance, margin - distance)
            } else {
                (margin, 0)
            }
        };
        let (top, header) = split(page.margin_top, page.header_distance);
        let (bottom, footer) = split(page.margin_bottom, page.footer_distance);
        let mut def = Buf::default();
        def.u32(mm_unit(page.width.min(page.height)) as u32).u32(mm_unit(page.width.max(page.height)) as u32);
        for v in [mm_unit(page.margin_left), mm_unit(page.margin_right), top, bottom, header, footer, mm_unit(x.gutter)] {
            def.u32(v as u32);
        }
        def.u32(u32::from(page.landscape()) | if x.gutter_top { 2 << 1 } else if x.facing { 1 << 1 } else { 0 });
        recs.push((PAGE_DEF, 1, def.take()));
        recs.push((FOOTNOTE_SHAPE, 1, vec![0, 0, 0, 0, 0, 0, 0, 0, 0x29, 0, 1, 0, 0xFF, 0xFF, 0x52, 0x03, 0, 0, 0x37, 0x02, 0x1B, 0x01, 1, 1, 0, 0, 0, 0]));
        recs.push((FOOTNOTE_SHAPE, 1, vec![0, 0, 0, 0, 0, 0, 0, 0, 0x29, 0, 1, 0, 0xF8, 0x2F, 0x52, 0x03, 0, 0, 0x37, 0x02, 0x1B, 0x01, 1, 1, 0, 0, 0, 0]));
        for _ in 0..3 {
            let mut b = Buf::default();
            b.u32(u32::from(!x.border_text)).u16(space).u16(space).u16(space).u16(space).u16(page_fill as u16);
            recs.push((PAGE_BORDER_FILL, 1, b.take()));
        }
        let mut out = vec![Piece::Ctrl(2, ctrl_id(b"secd"), recs, chars)];
        out.push(self.columns(page));
        for (is_footer, apply, blocks) in hwpplan::section_bands(doc, page, first) {
            let (id, height) = if is_footer { (b"foot", footer) } else { (b"head", header) };
            let mut head = Buf::default();
            head.u32(ctrl_id(id)).u32(apply).u32(0);
            let mut recs: Recs = vec![(CTRL_HEADER, 0, head.take())];
            let mut list = Buf::default();
            let valign = if id == b"foot" { 2u32 << 5 } else { 0 };
            list.u16(0).u16(0).u32(valign).u32(self.plan.text_width as u32).u32(height as u32).zeros(18);
            recs.extend(self.list_recs(blocks, list.take()));
            out.push(Piece::Ctrl(16, ctrl_id(id), recs, chars));
        }
        out
    }

    /// The columns from here on.
    fn columns(&mut self, page: &PageSetup) -> Piece {
        let n = u16::from(page.columns.max(1));
        let own = page.x.columns.len() == usize::from(n) && n > 1;
        let mut col = Buf::default();
        col.u32(ctrl_id(b"cold")).u16((n << 2) | if own { 0 } else { 0x1000 });
        if own {
            col.u16(0);
            for c in &page.x.columns {
                col.u16(mm_unit(c[0]) as u16).u16(mm_unit(c[1]) as u16);
            }
        } else {
            col.u16(mm_unit(page.column_gap.max(0.0)) as u16).u16(0);
        }
        // The line between them: kind, width, colour.
        col.u8(u8::from(page.column_line && n > 1)).u8(1).u32(0);
        Piece::Ctrl(2, ctrl_id(b"cold"), vec![(CTRL_HEADER, 0, col.take())], self.plan.style_chars("p"))
    }

    fn doc_info(&self, sections: usize) -> Vec<u8> {
        let plan = &self.plan;
        let mut out = Vec::new();
        let mut b = Buf::default();
        b.u16(sections as u16).u16(1).u16(1).u16(1).u16(1).u16(1).u16(1).u32(0).u32(0).u32(0);
        record(&mut out, DOCUMENT_PROPERTIES, 0, &b.take());
        let fonts = plan.fonts.len() as i32;
        let counts = [plan.pictures.len() as i32, fonts, fonts, fonts, fonts, fonts, fonts, fonts, plan.fills.len() as i32, plan.chars.len() as i32, 1, i32::from(!plan.outline.is_empty()), 0, plan.paras.len() as i32, plan.styles.len() as i32, 0, 0, 0];
        for c in counts {
            b.i32(c);
        }
        record(&mut out, ID_MAPPINGS, 0, &b.take());
        for pic in &plan.pictures {
            b.u16(0x0101).u16(pic.id as u16).string(&pic.ext);
            record(&mut out, BIN_DATA, 1, &b.take());
        }
        for _ in 0..7 {
            for font in &plan.fonts {
                b.u8(0x01).string(font);
                record(&mut out, FACE_NAME, 1, &b.take());
            }
        }
        for fill in &plan.fills {
            let [down, up] = fill.diagonals.each_ref().map(|d| crate::cellborders::parts(d));
            // (The shapes of the two diagonals: 2 is a line through the middle.)
            b.u16(if up.is_some() { 2 << 2 } else { 0 } | if down.is_some() { 2 << 5 } else { 0 });
            for side in [crate::cellborders::LEFT, crate::cellborders::RIGHT, crate::cellborders::TOP, crate::cellborders::BOTTOM] {
                match fill.sides.get(side).filter(|s| !s.is_empty()) {
                    None => b.u8(u8::from(fill.borders)).u8(1).u32(0),
                    Some(s) => match crate::cellborders::parts(s) {
                        None => b.u8(0).u8(1).u32(0),
                        Some((w, style, color)) => b.u8(crate::hwpfields::line_number(style)).u8(crate::hwpfields::width_number(w) as u8).u32(util::rgb(&color).map_or(0, colorref)),
                    },
                };
            }
            match down.or(up) {
                Some((w, style, color)) => b.u8(crate::hwpfields::line_number(style)).u8(crate::hwpfields::width_number(w) as u8).u32(util::rgb(&color).map_or(0, colorref)),
                None => b.u8(1).u8(0).u32(0),
            };
            match fill.color {
                Some(c) => {
                    b.u32(1).u32(colorref(c)).u32(0x0099_9999).i32(-1).u32(1).u8(0);
                }
                None => {
                    b.u32(0).u32(0);
                }
            }
            record(&mut out, BORDER_FILL, 1, &b.take());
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
        b.u32(0).i32(0);
        record(&mut out, TAB_DEF, 1, &b.take());
        if !plan.outline.is_empty() {
            for k in 0..7 {
                let l = plan.outline.get(k).cloned().unwrap_or_default();
                // Left, as wide as it is, indented by itself; the number's format.
                b.u32(0xC | (crate::hwpfields::number_code(&l.format) << 5)).u16(0).u16(50).u32(u32::MAX).string(&crate::hwpfields::level_text(&l.text));
            }
            b.u16(0);
            for k in 0..7 {
                b.u32(plan.outline.get(k).map_or(1, |l| l.start.max(1)));
            }
            record(&mut out, NUMBERING, 1, &b.take());
        }
        for p in &plan.paras {
            let align: u32 = match p.align {
                "left" => 1,
                "right" => 2,
                "center" => 3,
                "distribute" => 4,
                _ => 0,
            };
            let outline = if let hwpplan::Head::Outline(level) = p.head { (1 << 23) | (u32::from(level) << 25) } else { 0 };
            let letters = if p.letters == Some(false) { 0 } else { 0x80 };
            let kind = if p.fixed { 1 } else if p.at_least { 3 } else { 0 };
            let prop = 0x100 | letters | outline | (u32::from(p.widows) << 16) | (u32::from(p.valign) << 20) | if p.at_least { 0 } else { kind } | (align << 2) | (u32::from(p.keep_with_next) << 17) | (u32::from(p.keep_lines) << 18);
            b.u32(prop).i32(p.left).i32(p.right).i32(p.indent).i32(p.prev).i32(p.next).i32(p.line).u16(0).u16(0).u16(p.fill as u16).u16(p.pad as u16).u16(p.pad as u16).u16(p.pad as u16).u16(p.pad as u16).u32(0).u32(kind).u32(p.line as u32).u32(0);
            record(&mut out, PARA_SHAPE, 1, &b.take());
        }
        for s in &plan.styles {
            b.string(s.name).string(s.eng).u8(0).u8(0).u16(0x0412).u16(s.para as u16).u16(s.chars as u16).u16(0);
            record(&mut out, STYLE, 1, &b.take());
        }
        record(&mut out, COMPATIBLE_DOCUMENT, 0, &[0, 0, 0, 0]);
        record(&mut out, LAYOUT_COMPATIBILITY, 1, &[0; 20]);
        out
    }
}
