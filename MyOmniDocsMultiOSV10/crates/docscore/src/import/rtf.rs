//! Rich Text Format (.rtf): WordPad, TextEdit, Word, LibreOffice and clipboard RTF.

#[path = "rtf_object.rs"]
mod object;

use super::{merge_runs, push_text, style_from_name};
use crate::model::*;
use crate::rtfx::{self, Line, Place};
use crate::util;
use std::collections::HashMap;

#[derive(Clone, Default, PartialEq)]
enum Dest {
    #[default]
    Text,
    Skip,
    FontTable,
    ColorTable,
    StyleSheet,
    Info(String),
    Pict,
    Field,
    FieldInstruction,
    FieldResult,
    ListText,
    Footnote,
    Header(u8),
    /// Revision authors.
    RevTable,
    /// Text kept for a moment: comment range ids, comment author and initials.
    AtrfStart,
    AtrfEnd,
    AtnId,
    AtnAuthor,
    AtnRef,
    AtnDate,
    AtnParent,
    AtnDone,
    /// A comment's text.
    Annotation,
    /// A drawn object and its properties (rtf_object.rs).
    Shape,
    ShapeData,
    ShapeText,
    PictureLook,
    PropertyName,
    PropertyValue,
    /// What our own writer keeps of an object, and the object as others read it.
    OwnData,
    OwnShown,
}

#[derive(Clone, Default)]
struct State {
    dest: Dest,
    marks: Marks,
    font: i32,
    uc: usize,
    /// Paragraph properties.
    style: i32,
    align: String,
    indent_left: f32,
    indent_right: f32,
    indent_first: f32,
    space_before: Option<f32>,
    /// Kept with the next paragraph, kept on one page, on a new page.
    kept: [bool; 3],
    space_after: Option<f32>,
    line_height: Option<f32>,
    in_table: bool,
    /// How deep the paragraph stands in tables (0: not said; 2: in a table in a cell).
    depth: usize,
    list_level: Option<u8>,
    shading: String,
    x: crate::fmtx::ParaX,
    /// Its border lines, and the one the words that come are about.
    lines: [Line; 4],
    place: Place,
    letters_line: Line,
    /// The font that comes is the one of East Asian letters.
    east: bool,
}

#[derive(Default)]
struct Pict {
    hex: String,
    width: f32,
    height: f32,
    goal_w: f32,
    goal_h: f32,
    scale_x: f32,
    scale_y: f32,
    kind: &'static str,
    /// Said as bytes, not as letters.
    raw: Vec<u8>,
    /// Cut away at the top, right, bottom, left (pt).
    cut: [f32; 4],
    look: crate::officeart::Props,
    of_shape: bool,
}

/// Where text goes: the body, a footnote, a header or footer.
#[derive(Default)]
struct Flow {
    blocks: Vec<Block>,
    inlines: Vec<Inline>,
    // Table being read.
    table: Option<Table>,
    row: Row,
    cell: Vec<Block>,
    cell_defs: Vec<CellDef>,
    /// The row being said: a heading, kept on one page, its table's side.
    row_is: (bool, bool, &'static str),
    /// The tables round the one being read (a table in a cell of theirs).
    outer: Vec<Level>,
}

/// A table being read, set aside while the one in a cell of it is read.
#[derive(Default)]
struct Level {
    table: Option<Table>,
    row: Row,
    cell: Vec<Block>,
    cell_defs: Vec<CellDef>,
    row_is: (bool, bool, &'static str),
}

impl Flow {
    /// Reads on at the depth `deep` (1: a table of the text): inner tables end, or begin.
    fn at_depth(&mut self, deep: usize) {
        while self.outer.len() + 1 < deep {
            let level = Level {
                table: self.table.take(),
                row: std::mem::take(&mut self.row),
                cell: std::mem::take(&mut self.cell),
                cell_defs: std::mem::take(&mut self.cell_defs),
                row_is: std::mem::take(&mut self.row_is),
            };
            self.outer.push(level);
        }
        while self.outer.len() + 1 > deep.max(1) {
            let inner = self.table.take();
            let rest = std::mem::take(&mut self.cell);
            let Some(level) = self.outer.pop() else { break };
            (self.table, self.row, self.cell, self.cell_defs, self.row_is) = (level.table, level.row, level.cell, level.cell_defs, level.row_is);
            self.cell.extend(inner.map(|t| Block::Table(finished(t))));
            self.cell.extend(rest);
        }
    }
}

/// A table whose last row was read.
fn finished(mut table: Table) -> Table {
    // (Files that name no line at all have a table without any; but this program's older ones, which named all.)
    let lines: Vec<&String> = table.rows.iter().flat_map(|r| &r.cells).flat_map(|c| &c.borders).filter(|b| !b.is_empty()).collect();
    if !lines.is_empty() {
        if lines.iter().all(|b| *b == "none") {
            table.borders = "none".into();
        }
        crate::cellborders::settle(&mut table);
    }
    crate::tablefx::share_margins(&mut table);
    table
}

#[derive(Clone, Default)]
struct CellDef {
    right: f32,
    hmerge_first: bool,
    hmerge: bool,
    vmerge_first: bool,
    vmerge: bool,
    shading: i32,
    ink: i32,
    lines: [Option<Line>; 4],
    valign: &'static str,
    x: crate::objx::CellX,
}

struct Reader<'a> {
    text: &'a [u8],
    pos: usize,
    stack: Vec<State>,
    state: State,
    fonts: HashMap<i32, (String, &'static encoding_rs::Encoding)>,
    font_entry: (i32, String, i32),
    colors: Vec<String>,
    color_entry: (u8, u8, u8, bool),
    styles: HashMap<i32, String>,
    /// The space above and below that the styles give.
    style_spaces: HashMap<i32, [f32; 2]>,
    style_entry: (i32, String),
    var_part: usize,
    encoding: &'static encoding_rs::Encoding,
    bytes: Vec<u8>,
    skip: usize,
    flows: Vec<Flow>,
    doc: Document,
    pict: Option<Pict>,
    objects: object::Objects,
    field_instr: String,
    field_kind: Vec<Option<String>>,
    list_text: String,
    note_count: u32,
    header_kind: u8,
    pending_list: Option<ListInfo>,
    pending_cell: Option<CellDef>,
    authors: Vec<String>,
    author_entry: String,
    capture: String,
    /// Comments whose range is open (their ids).
    open_comments: Vec<String>,
    atn_author: String,
    atn_initials: String,
    atn_ref: String,
    atn_date: String,
    /// The comment being read answers the one that many before it.
    atn_parent: i32,
    atn_done: bool,
    /// The comments in the order of the file, with the thread each is in; the numbers of answers with their threads'.
    atn_seen: Vec<usize>,
    atn_moved: HashMap<String, String>,
    note_is_endnote: bool,
    /// The setup every section starts from, and the lines round the pages of the one being read.
    usual_page: Option<PageSetup>,
    page_lines: [Line; 4],
    facing: bool,
    /// The last \\sl and whether it is a multiple of the line.
    line: i32,
}

pub fn read(text: &str) -> util::Result<Document> {
    let mut reader = Reader {
        text: text.as_bytes(),
        pos: 0,
        stack: Vec::new(),
        state: State { uc: 1, ..Default::default() },
        fonts: HashMap::new(),
        font_entry: (0, String::new(), 0),
        colors: Vec::new(),
        color_entry: (0, 0, 0, false),
        styles: HashMap::new(),
        style_spaces: HashMap::new(),
        style_entry: (0, String::new()),
        var_part: 0,
        encoding: encoding_rs::WINDOWS_1252,
        bytes: Vec::new(),
        skip: 0,
        flows: vec![Flow::default()],
        doc: Document::new(),
        pict: None,
        objects: Default::default(),
        field_instr: String::new(),
        field_kind: Vec::new(),
        list_text: String::new(),
        note_count: 0,
        header_kind: 0,
        pending_list: None,
        pending_cell: None,
        authors: Vec::new(),
        author_entry: String::new(),
        capture: String::new(),
        open_comments: Vec::new(),
        atn_author: String::new(),
        atn_initials: String::new(),
        atn_ref: String::new(),
            atn_date: String::new(),
            atn_parent: 0,
            atn_done: false,
            atn_seen: Vec::new(),
            atn_moved: HashMap::new(),
        note_is_endnote: false,
        usual_page: None,
        page_lines: Default::default(),
        facing: false,
        line: 0,
    };
    reader.run();
    reader.end_paragraph(false);
    reader.end_table();
    let mut doc = reader.doc;
    let flow = reader.flows.remove(0);
    doc.blocks = flow.blocks;
    // (Some programs end the last section too.)
    if let Some(Block::SectionBreak { page }) = doc.blocks.last() {
        doc.page = page.clone();
        doc.blocks.pop();
    }
    if !reader.atn_moved.is_empty() {
        doc.for_each_inline_mut(&mut |i| {
            if let Inline::Text(r) = i {
                if let Some(thread) = reader.atn_moved.get(&r.marks.comment) {
                    r.marks.comment.clone_from(thread);
                }
            }
        });
    }
    crate::pagex::settle(&mut doc);
    doc.different_odd_even = reader.facing && !(doc.even_header.is_empty() && doc.even_footer.is_empty());
    if !doc.different_odd_even {
        (doc.even_header, doc.even_footer) = Default::default();
    }
    if doc.blocks.is_empty() {
        doc.blocks.push(Block::para("p", ""));
    }
    normalize(&mut doc);
    Ok(doc)
}

/// RTF repeats the look on every run: the body size becomes the document's size, and the
/// formatting a heading style already gives is not kept as text formatting.
fn normalize(doc: &mut Document) {
    let mut sizes: HashMap<u32, usize> = HashMap::new();
    for p in doc.paragraphs() {
        if p.style == "p" {
            for inline in &p.inlines {
                if let Inline::Text(run) = inline {
                    *sizes.entry((run.marks.size * 10.0) as u32).or_default() += run.text.chars().count();
                }
            }
        }
    }
    let body = sizes.into_iter().max_by_key(|(_, n)| *n).map(|(s, _)| s as f32 / 10.0).unwrap_or(0.0);
    if body > 0.0 {
        doc.look.font_size = body;
    }
    fn strip(blocks: &mut [Block], body: f32) {
        for block in blocks {
            match block {
                Block::Paragraph(p) => {
                    let (bold, italic, size): (bool, bool, f32) = match p.style.as_str() {
                        "h1" => (true, false, 20.0),
                        "h2" => (true, false, 16.0),
                        "h3" => (true, false, 14.0),
                        "h4" => (true, true, 12.0),
                        "h5" | "h6" => (true, false, 11.0),
                        "title" => (false, false, 28.0),
                        "subtitle" => (false, false, 15.0),
                        "quote" | "intense" => (false, true, 0.0),
                        "code" => (false, false, 10.0),
                        "caption" => (false, true, 9.0),
                        _ => (false, false, body),
                    };
                    let styled = p.style != "p";
                    for inline in &mut p.inlines {
                        if let Inline::Text(run) = inline {
                            // (Some programs name both fonts on every run: the one it needs stays.)
                            let m = &mut run.marks;
                            if !m.x.asian_font.is_empty() {
                                let east = run.text.chars().any(|c| c >= '\u{1100}');
                                if east && !run.text.chars().any(|c| c.is_ascii_alphanumeric()) {
                                    m.font = std::mem::take(&mut m.x.asian_font);
                                } else if !east || m.x.asian_font == m.font {
                                    m.x.asian_font.clear();
                                }
                            }
                            if size > 0.0 && (run.marks.size - size).abs() < 0.01 {
                                run.marks.size = 0.0;
                            }
                            if styled && bold {
                                run.marks.bold = false;
                            }
                            if styled && italic {
                                run.marks.italic = false;
                            }
                            if p.style == "code" && run.marks.font == "Consolas" {
                                run.marks.font.clear();
                            }
                        }
                    }
                    p.inlines = merge_runs(std::mem::take(&mut p.inlines));
                    if styled {
                        if matches!(p.style.as_str(), "quote" | "intense") && p.align == "center" {
                            p.align.clear();
                        }
                        p.indent_left = if matches!(p.style.as_str(), "quote" | "intense") { 0.0 } else { p.indent_left };
                        p.indent_right = if matches!(p.style.as_str(), "quote" | "intense") { 0.0 } else { p.indent_right };
                    }
                    if p.list.is_some() {
                        p.indent_left = 0.0;
                        p.indent_first = 0.0;
                    }
                }
                Block::Table(t) => {
                    for row in &mut t.rows {
                        for cell in &mut row.cells {
                            strip(&mut cell.blocks, body);
                        }
                    }
                }
                _ => {}
            }
        }
    }
    crate::ownstyles::for_each_story(doc, &mut |blocks| strip(blocks, body));
}

fn codepage(cp: i32) -> &'static encoding_rs::Encoding {
    match cp {
        949 | 51949 => encoding_rs::EUC_KR,
        932 => encoding_rs::SHIFT_JIS,
        936 => encoding_rs::GBK,
        950 => encoding_rs::BIG5,
        1250 => encoding_rs::WINDOWS_1250,
        1251 => encoding_rs::WINDOWS_1251,
        1253 => encoding_rs::WINDOWS_1253,
        1254 => encoding_rs::WINDOWS_1254,
        1255 => encoding_rs::WINDOWS_1255,
        1256 => encoding_rs::WINDOWS_1256,
        65001 => encoding_rs::UTF_8,
        _ => encoding_rs::WINDOWS_1252,
    }
}

fn charset_encoding(charset: i32) -> Option<&'static encoding_rs::Encoding> {
    Some(match charset {
        129 | 130 => encoding_rs::EUC_KR,
        128 => encoding_rs::SHIFT_JIS,
        134 => encoding_rs::GBK,
        136 => encoding_rs::BIG5,
        204 => encoding_rs::WINDOWS_1251,
        238 => encoding_rs::WINDOWS_1250,
        161 => encoding_rs::WINDOWS_1253,
        162 => encoding_rs::WINDOWS_1254,
        177 => encoding_rs::WINDOWS_1255,
        178 => encoding_rs::WINDOWS_1256,
        _ => return None,
    })
}

impl Reader<'_> {
    fn flow(&mut self) -> &mut Flow {
        self.flows.last_mut().expect("body flow")
    }

    fn run(&mut self) {
        while self.pos < self.text.len() {
            let c = self.text[self.pos];
            match c {
                b'{' => {
                    self.flush_bytes();
                    self.pos += 1;
                    self.stack.push(self.state.clone());
                    if matches!(&self.state.dest, Dest::Info(x) if x == "docvar") {
                        self.var_part += 1;
                    }
                }
                b'}' => {
                    self.flush_bytes();
                    self.pos += 1;
                    self.close_group();
                }
                b'\\' => self.control(),
                b'\r' | b'\n' => self.pos += 1,
                _ => {
                    self.pos += 1;
                    if self.skip > 0 {
                        self.skip -= 1;
                        continue;
                    }
                    if c < 0x80 {
                        self.flush_bytes();
                        self.text_char(c as char);
                    } else {
                        // Raw 8-bit text (rare): decode with the document code page.
                        self.bytes.push(c);
                    }
                }
            }
        }
        self.flush_bytes();
    }

    fn close_group(&mut self) {
        let closing = self.state.dest.clone();
        let Some(previous) = self.stack.pop() else { return };
        let parent_dest = previous.dest.clone();
        if closing != parent_dest {
            self.end_destination(&closing);
        }
        self.state = previous;
    }

    fn end_destination(&mut self, dest: &Dest) {
        match dest {
            Dest::FontTable => {}
            Dest::Field => {
                self.field_kind.pop();
            }
            Dest::Pict => {
                if let Some(pict) = self.pict.take() {
                    self.add_picture(pict);
                }
            }
            Dest::FieldInstruction => {
                let instr = std::mem::take(&mut self.field_instr);
                let word = instr.split_whitespace().next().unwrap_or("").to_ascii_uppercase();
                let kind = match word.as_str() {
                    "PAGE" => Some("page".to_string()),
                    "NUMPAGES" => Some("pages".to_string()),
                    "DATE" => Some("date".to_string()),
                    "TIME" => Some("time".to_string()),
                    _ if word.starts_with('=') || word == "DOCVARIABLE" => crate::import::docx::field_kind(&instr),
                    "HYPERLINK" => Some(format!("link:{}", instr.split('"').nth(1).unwrap_or("").trim())),
                    _ => None,
                };
                if let Some(field) = kind.as_ref().filter(|k| !k.starts_with("link:")) {
                    let field = field.clone();
                    self.flow().inlines.push(Inline::Field { field });
                }
                if let Some(slot) = self.field_kind.last_mut() {
                    *slot = kind;
                }
            }
            Dest::ListText => {
                let marker = std::mem::take(&mut self.list_text);
                let first = marker.trim().chars().next().unwrap_or('•');
                let ordered = first.is_ascii_alphanumeric();
                let format = if first.is_ascii_digit() {
                    "decimal"
                } else if first.is_ascii_lowercase() {
                    if marker.trim().trim_end_matches(['.', ')']).chars().all(|c| "ivxl".contains(c)) && marker.trim().len() > 1 {
                        "lower-roman"
                    } else {
                        "lower-alpha"
                    }
                } else if first.is_ascii_uppercase() {
                    "upper-alpha"
                } else if first == 'o' || first == '◦' {
                    "circle"
                } else if first == '§' || first == '▪' {
                    "square"
                } else {
                    "disc"
                };
                self.pending_list = Some(ListInfo { ordered, level: self.state.list_level.unwrap_or(0), format: format.into(), start: 1, checked: None });
            }
            Dest::Footnote => {
                self.end_paragraph(false);
                self.end_table();
                let flow = self.flows.pop().unwrap_or_default();
                let endnote = std::mem::take(&mut self.note_is_endnote);
                let notes = if endnote { &mut self.doc.endnotes } else { &mut self.doc.footnotes };
                let id = (notes.len() + 1).to_string();
                notes.push(Note { id: id.clone(), blocks: flow.blocks });
                self.note_count += 1;
                let inlines = &mut self.flow().inlines;
                inlines.push(Inline::Note { id, endnote });
            }
            Dest::AtrfStart => {
                let id = std::mem::take(&mut self.capture).trim().to_string();
                self.open_comments.push(id);
            }
            Dest::AtrfEnd => {
                let id = std::mem::take(&mut self.capture).trim().to_string();
                self.open_comments.retain(|c| *c != id);
            }
            Dest::AtnId => self.atn_initials = std::mem::take(&mut self.capture).trim().to_string(),
            Dest::AtnAuthor => self.atn_author = std::mem::take(&mut self.capture).trim().to_string(),
            Dest::AtnRef => self.atn_ref = std::mem::take(&mut self.capture).trim().to_string(),
            Dest::AtnDate => self.atn_date = super::doc::dttm_text(std::mem::take(&mut self.capture).trim().parse::<i64>().unwrap_or(0) as u32),
            Dest::AtnParent => self.atn_parent = std::mem::take(&mut self.capture).trim().parse().unwrap_or(0),
            Dest::AtnDone => self.atn_done = std::mem::take(&mut self.capture).trim() == "1",
            Dest::Annotation => {
                self.end_paragraph(false);
                let flow = self.flows.pop().unwrap_or_default();
                let mut text = String::new();
                for block in &flow.blocks {
                    if let Block::Paragraph(p) = block {
                        if !text.is_empty() {
                            text.push('\n');
                        }
                        text.push_str(p.plain().trim());
                    }
                }
                let id = if self.atn_ref.is_empty() { self.doc.comments.len().to_string() } else { std::mem::take(&mut self.atn_ref) };
                let author = if self.atn_author.is_empty() { std::mem::take(&mut self.atn_initials) } else { std::mem::take(&mut self.atn_author) };
                // A comment without a range marks the character before it.
                let date = std::mem::take(&mut self.atn_date);
                let back = std::mem::take(&mut self.atn_parent).unsigned_abs() as usize;
                let done = std::mem::take(&mut self.atn_done);
                let thread = self.atn_seen.len().checked_sub(back).filter(|_| back > 0).map(|k| self.atn_seen[k]);
                if let Some(thread) = thread {
                    self.atn_seen.push(thread);
                    self.atn_moved.insert(id, self.doc.comments[thread].id.clone());
                    self.doc.comments[thread].replies.push(Comment { author, date, text, ..Default::default() });
                } else if !self.doc.comments.iter().any(|c| c.id == id) {
                    self.atn_seen.push(self.doc.comments.len());
                    self.doc.comments.push(Comment { id, author, date, text, done, ..Default::default() });
                }
            }
            Dest::Header(kind) => {
                self.end_paragraph(false);
                self.end_table();
                let flow = self.flows.pop().unwrap_or_default();
                let name = ["header", "footer", "firstHeader", "firstFooter", "evenHeader", "evenFooter"][usize::from(*kind).min(5)];
                if let Some(slot) = self.doc.page.x.own.get_or_insert_with(Default::default).slot(name) {
                    *slot = Some(flow.blocks);
                }
            }
            other => self.end_object(other),
        }
    }

    fn control(&mut self) {
        self.pos += 1;
        let Some(&c) = self.text.get(self.pos) else { return };
        if !c.is_ascii_alphabetic() {
            self.pos += 1;
            match c {
                b'\'' => {
                    let hex = std::str::from_utf8(self.text.get(self.pos..self.pos + 2).unwrap_or(b"00")).unwrap_or("00");
                    self.pos += 2;
                    if self.skip > 0 {
                        self.skip -= 1;
                        return;
                    }
                    if let Ok(byte) = u8::from_str_radix(hex, 16) {
                        self.bytes.push(byte);
                    }
                }
                b'*' => {
                    if matches!(self.state.dest, Dest::Text | Dest::FieldResult | Dest::Footnote | Dest::Header(_) | Dest::ShapeText) {
                        self.state.dest = Dest::Skip;
                    }
                }
                b'~' => self.text_str("\u{a0}"),
                b'-' => self.text_str("\u{ad}"),
                b'_' => self.text_str("\u{2011}"),
                b'\n' | b'\r' => {
                    self.flush_bytes();
                    self.end_paragraph(true);
                }
                b'\\' | b'{' | b'}' => {
                    self.flush_bytes();
                    self.text_char(c as char);
                }
                b'\t' => self.inline(Inline::Tab),
                _ => {}
            }
            return;
        }
        let start = self.pos;
        while self.pos < self.text.len() && self.text[self.pos].is_ascii_alphabetic() {
            self.pos += 1;
        }
        let word = std::str::from_utf8(&self.text[start..self.pos]).unwrap_or("").to_string();
        let num_start = self.pos;
        if self.pos < self.text.len() && (self.text[self.pos] == b'-' || self.text[self.pos].is_ascii_digit()) {
            self.pos += 1;
            while self.pos < self.text.len() && self.text[self.pos].is_ascii_digit() {
                self.pos += 1;
            }
        }
        let param: Option<i32> = std::str::from_utf8(&self.text[num_start..self.pos]).ok().and_then(|s| s.parse().ok());
        if self.text.get(self.pos) == Some(&b' ') {
            self.pos += 1;
        }
        if word != "u" && word != "bin" {
            self.flush_bytes();
        }
        self.word(&word, param);
    }

    fn word(&mut self, word: &str, param: Option<i32>) {
        let n = param.unwrap_or(1);
        let on = param != Some(0);
        let s = &mut self.state;
        // Borders: a word that says where, then the ones that say how.
        if let Some(place) = rtfx::place(word) {
            s.place = place;
            match place {
                Place::Letters => s.letters_line = Line::default(),
                Place::Paragraph(k) => s.lines[k] = Line::default(),
                Place::Page(k) => self.page_lines[k] = Line::default(),
                Place::Cell(k) => self.cell_def().lines[k] = Some(Line::default()),
                _ => {}
            }
            return;
        }
        if word.starts_with("br") {
            let colors = &self.colors;
            match s.place {
                Place::None => {}
                Place::Letters => {
                    if s.letters_line.word(word, n, colors) {
                        s.marks.x.border = s.letters_line.css();
                        return;
                    }
                }
                Place::Paragraph(k) => {
                    if s.lines[k].word(word, n, colors) {
                        return;
                    }
                }
                Place::Box => {
                    if s.lines.iter_mut().fold(false, |done, l| l.word(word, n, colors) || done) {
                        return;
                    }
                }
                Place::Page(k) => {
                    if self.page_lines[k].word(word, n, colors) {
                        rtfx::set_page(&mut self.doc.page, &self.page_lines);
                        return;
                    }
                }
                Place::Cell(k) => {
                    let def = self.pending_cell.get_or_insert_with(CellDef::default);
                    if def.lines[k].get_or_insert_with(Line::default).word(word, n, colors) {
                        return;
                    }
                }
            }
        }
        if rtfx::letters_word(&mut s.marks.x, word, param, &self.colors) || rtfx::paragraph_word(&mut s.x, word, param) {
            return;
        }
        if matches!(s.dest, Dest::Text) && rtfx::section_word(&mut self.doc.page, word, n) {
            return;
        }
        if self.object_word(word, n) {
            return;
        }
        let s = &mut self.state;
        match word {
            "loch" | "hich" => s.east = false,
            "dbch" => s.east = true,
            "af" if s.east => {
                if let Some((name, _)) = self.fonts.get(&n) {
                    s.marks.x.asian_font = name.clone();
                }
            }
            // Destinations.
            "fonttbl" => s.dest = Dest::FontTable,
            "colortbl" => s.dest = Dest::ColorTable,
            "stylesheet" => s.dest = Dest::StyleSheet,
            "info" => s.dest = Dest::Info(String::new()),
            // A document variable: its name and its value, in a group each.
            "docvar" => {
                s.dest = Dest::Info("docvar".into());
                self.doc.meta.variables.push(Default::default());
                self.var_part = 0;
            }
            "title" | "author" | "subject" | "keywords" | "doccomm" if matches!(s.dest, Dest::Info(_)) => s.dest = Dest::Info(word.into()),
            "pict" => {
                let of_shape = self.in_value();
                self.state.dest = Dest::Pict;
                self.pict = Some(Pict { scale_x: 100.0, scale_y: 100.0, of_shape, ..Default::default() });
            }
            "fldinst" => {
                s.dest = Dest::FieldInstruction;
                self.field_instr.clear();
            }
            "fldrslt" => s.dest = Dest::FieldResult,
            "field" => {
                s.dest = Dest::Field;
                self.field_kind.push(None);
            }
            "listtext" | "pntext" => {
                s.dest = Dest::ListText;
                self.list_text.clear();
            }
            "footnote" => {
                self.state.dest = Dest::Footnote;
                self.flows.push(Flow::default());
                self.state.marks = Marks::default();
            }
            "header" | "headerr" | "headerl" | "footer" | "footerr" | "footerl" | "headerf" | "footerf" => {
                let kind = match word {
                    "headerf" => 2,
                    "footerf" => 3,
                    "headerl" => 4,
                    "footerl" => 5,
                    w if w.starts_with("footer") => 1,
                    _ => 0,
                };
                self.header_kind = kind;
                self.state.dest = Dest::Header(kind);
                self.flows.push(Flow::default());
            }
            "sectd" => {
                let usual = self.usual_page.get_or_insert_with(|| self.doc.page.clone()).clone();
                // (Headers may come before \\sectd.)
                let own = self.doc.page.x.own.take();
                self.doc.page = usual;
                self.doc.page.x.own = own;
                self.page_lines = Default::default();
            }
            "facingp" => self.facing = true,
            "ftnalt" if s.dest == Dest::Footnote => self.note_is_endnote = true,
            "revtbl" => s.dest = Dest::RevTable,
            "atrfstart" => {
                s.dest = Dest::AtrfStart;
                self.capture.clear();
            }
            "atrfend" => {
                s.dest = Dest::AtrfEnd;
                self.capture.clear();
            }
            "atnid" => {
                s.dest = Dest::AtnId;
                self.capture.clear();
            }
            "atnauthor" => {
                s.dest = Dest::AtnAuthor;
                self.capture.clear();
            }
            "atnref" => {
                s.dest = Dest::AtnRef;
                self.capture.clear();
            }
            "annotation" => {
                self.state.dest = Dest::Annotation;
                self.state.marks = Marks::default();
                self.flows.push(Flow::default());
            }
            "atndate" => {
                s.dest = Dest::AtnDate;
                self.capture.clear();
            }
            "atnparent" => {
                s.dest = Dest::AtnParent;
                self.capture.clear();
            }
            "atnresolved" => {
                s.dest = Dest::AtnDone;
                self.capture.clear();
            }
            "atntime" | "atnicn" => s.dest = Dest::Skip,
            "revdttm" => {
                if let Some(change) = self.state.marks.ins.as_mut() {
                    change.date = super::doc::dttm_text(n as u32);
                }
            }
            "revdttmdel" => {
                if let Some(change) = self.state.marks.del.as_mut() {
                    change.date = super::doc::dttm_text(n as u32);
                }
            }
            "revised" => s.marks.ins = on.then(|| Change { author: self.authors.first().cloned().unwrap_or_default(), date: String::new() }),
            "deleted" => s.marks.del = on.then(|| Change { author: self.authors.first().cloned().unwrap_or_default(), date: String::new() }),
            "revauth" => {
                let author = self.authors.get(n.max(0) as usize).cloned().unwrap_or_default();
                if let Some(change) = self.state.marks.ins.as_mut() {
                    change.author = author;
                }
            }
            "revauthdel" => {
                let author = self.authors.get(n.max(0) as usize).cloned().unwrap_or_default();
                if let Some(change) = self.state.marks.del.as_mut() {
                    change.author = author;
                }
            }
            "xe" | "tc" | "bkmkstart" | "bkmkend" | "themedata" | "colorschememapping" | "latentstyles" | "datastore" | "generator" | "listtable" | "listoverridetable"
            | "rsidtbl" | "mmathPr" | "xmlnstbl" | "operator" | "category" | "manager" | "company" | "creatim" | "revtim" | "printim" | "buptim" | "nonshppict"
            | "fftype" | "ffname" | "nonesttables" | "pgdsctbl" | "objdata" | "panose" => s.dest = Dest::Skip,
            // Document.
            "ansicpg" => self.encoding = codepage(n),
            "uc" => s.uc = n.max(0) as usize,
            "u" => {
                let code = if n < 0 { n + 65536 } else { n } as u32;
                if let Some(ch) = char::from_u32(code) {
                    self.text_char(ch);
                }
                self.skip = self.state.uc;
            }
            // Fonts, colours, styles (tables).
            "f" => {
                if s.dest == Dest::FontTable {
                    self.font_entry = (n, String::new(), 0);
                } else {
                    s.font = n;
                    if let Some((name, _)) = self.fonts.get(&n) {
                        s.marks.font = name.clone();
                    }
                }
            }
            "fcharset" if s.dest == Dest::FontTable => self.font_entry.2 = n,
            "red" if s.dest == Dest::ColorTable => self.color_entry = (n as u8, self.color_entry.1, self.color_entry.2, true),
            "green" if s.dest == Dest::ColorTable => self.color_entry.1 = n as u8,
            "blue" if s.dest == Dest::ColorTable => self.color_entry.2 = n as u8,
            "s" if s.dest == Dest::StyleSheet => self.style_entry = (n, String::new()),
            "s" => s.style = n,
            // Character formatting.
            "plain" => {
                s.marks = Marks::default();
                if let Some((name, _)) = self.fonts.get(&0) {
                    let _ = name;
                }
            }
            "b" => s.marks.bold = on,
            "i" => s.marks.italic = on,
            "ul" => s.marks.underline = if on { "single".into() } else { String::new() },
            "uldb" => s.marks.underline = "double".into(),
            "uld" => s.marks.underline = "dotted".into(),
            "uldash" => s.marks.underline = "dashed".into(),
            "ulwave" => s.marks.underline = "wavy".into(),
            "ulnone" => s.marks.underline.clear(),
            "strike" => s.marks.strike = on,
            "striked" => (s.marks.strike, s.marks.x.double_strike) = (on, on),
            "outl" if on && !s.marks.effect.contains("outline") => s.marks.effect = crate::effects::joined(&s.marks.effect, "outline:#000000:0.5"),
            "shad" if on && !s.marks.effect.contains("shadow") => s.marks.effect = crate::effects::joined(&s.marks.effect, "shadow:#808080:1:1:1"),
            "super" => {
                s.marks.sup = on;
                s.marks.sub = false;
            }
            "sub" => {
                s.marks.sub = on;
                s.marks.sup = false;
            }
            "nosupersub" => {
                s.marks.sup = false;
                s.marks.sub = false;
            }
            "scaps" => s.marks.small_caps = on,
            "caps" => s.marks.caps = on,
            "fs" => s.marks.size = n as f32 / 2.0,
            "expndtw" => s.marks.spacing = util::twips_to_pt(n as f32),
            "cf" => s.marks.color = if n > 0 { self.colors.get(n as usize).cloned().unwrap_or_default() } else { String::new() },
            "highlight" | "cb" | "chcbpat" => s.marks.highlight = if n > 0 { self.colors.get(n as usize).cloned().unwrap_or_default() } else { String::new() },
            // Paragraph formatting.
            "pard" => {
                s.style = 0;
                s.align.clear();
                s.indent_left = 0.0;
                s.indent_right = 0.0;
                s.indent_first = 0.0;
                s.space_before = None;
                s.space_after = None;
                s.line_height = None;
                s.in_table = false;
                s.depth = 0;
                s.list_level = None;
                s.shading.clear();
                (s.x, s.lines, s.place, s.kept) = Default::default();
            }
            "ql" => s.align.clear(),
            "qc" => s.align = "center".into(),
            "qr" => s.align = "right".into(),
            "qj" => s.align = "justify".into(),
            "qd" => s.align = "distribute".into(),
            "li" => s.indent_left = util::twips_to_pt(n as f32),
            "ri" => s.indent_right = util::twips_to_pt(n as f32),
            "fi" => s.indent_first = util::twips_to_pt(n as f32),
            "keepn" => s.kept[0] = param != Some(0),
            "keep" => s.kept[1] = param != Some(0),
            "pagebb" => s.kept[2] = param != Some(0),
            "sb" => s.space_before = Some(util::twips_to_pt(n as f32)),
            "sa" => s.space_after = Some(util::twips_to_pt(n as f32)),
            "sl" => {
                self.line = n;
                let s = &mut self.state;
                (s.x.line_rule, s.x.line_pt, s.line_height) = Default::default();
                if n < 0 {
                    (s.x.line_rule, s.x.line_pt) = ("exact".into(), util::twips_to_pt(-n as f32));
                } else if n > 0 {
                    s.line_height = Some(util::round2(n as f32 / 240.0));
                }
            }
            // (At least that much, unless a multiple of the line.)
            "slmult" if n == 0 && self.line > 0 => (s.x.line_rule, s.x.line_pt, s.line_height) = ("atLeast".into(), util::twips_to_pt(self.line as f32), None),
            "ilvl" => s.list_level = Some(n.clamp(0, 8) as u8),
            "ls" => {
                if s.list_level.is_none() {
                    s.list_level = Some(0);
                }
            }
            "intbl" => s.in_table = true,
            "itap" => {
                s.depth = n.clamp(0, 30) as usize;
                s.in_table = n > 0;
            }
            "cbpat" => s.shading = self.colors.get(n as usize).cloned().unwrap_or_default(),
            // Text.
            "par" | "line" | "tab" if matches!(s.dest, Dest::Info(_)) => self.text_char(if word == "tab" { '\t' } else { '\n' }),
            "par" => self.end_paragraph(true),
            "line" => self.inline(Inline::Break),
            "tab" => self.inline(Inline::Tab),
            "page" => {
                self.end_paragraph(false);
                self.flow().blocks.push(Block::PageBreak);
            }
            "column" => {
                self.end_paragraph(false);
                self.flow().blocks.push(Block::ColumnBreak);
            }
            "sect" => {
                self.end_paragraph(false);
                self.end_table();
                let page = self.doc.page.clone();
                self.doc.page.x.own = None;
                self.flow().blocks.push(Block::SectionBreak { page });
            }
            "emdash" => self.text_str("—"),
            "endash" => self.text_str("–"),
            "bullet" => self.text_str("•"),
            "lquote" => self.text_str("‘"),
            "rquote" => self.text_str("’"),
            "ldblquote" => self.text_str("“"),
            "rdblquote" => self.text_str("”"),
            "chpgn" => self.inline(Inline::Field { field: "page".into() }),
            "chdate" => self.inline(Inline::Field { field: "date".into() }),
            // Tables.
            "trowd" => {
                self.pending_cell = None;
                let flow = self.flow();
                flow.cell_defs.clear();
                flow.row = Row { cells: std::mem::take(&mut flow.row.cells), ..Default::default() };
                flow.row_is = (false, false, "");
            }
            "trrh" => self.flow().row.height = util::twips_to_pt(n.abs() as f32),
            "trhdr" => self.flow().row_is.0 = true,
            "trkeep" => self.flow().row_is.1 = true,
            "trqc" => self.flow().row_is.2 = "center",
            "trqr" => self.flow().row_is.2 = "right",
            "clvertalc" => self.cell_def().valign = "middle",
            "clvertalb" => self.cell_def().valign = "bottom",
            "cltxtbrl" => self.cell_def().x.direction = "down".into(),
            "cltxbtlr" => self.cell_def().x.direction = "up".into(),
            "cltxtbrlv" => self.cell_def().x.direction = "vertical".into(),
            "clNoWrap" => self.cell_def().x.no_wrap = true,
            "clcfpat" => self.cell_def().ink = n,
            "clpadt" | "clpadl" | "clpadb" | "clpadr" => {
                let x = &mut self.cell_def().x;
                if x.margins.is_empty() {
                    x.margins = vec![0.0, 5.4, 0.0, 5.4];
                }
                // (The words for the left and the top stand for each other.)
                let side = match word {
                    "clpadt" => 3,
                    "clpadl" => 0,
                    "clpadb" => 2,
                    _ => 1,
                };
                x.margins[side] = util::twips_to_pt(n as f32);
            }
            _ if word.starts_with("clbg") || word == "clshdng" => {
                if let Some(pattern) = crate::tablefx::shade_of_word(word, n) {
                    self.cell_def().x.pattern = pattern.into();
                }
            }
            "clmgf" => self.cell_def().hmerge_first = true,
            "clmrg" => self.cell_def().hmerge = true,
            "clvmgf" => self.cell_def().vmerge_first = true,
            "clvmrg" => self.cell_def().vmerge = true,
            "clcbpat" => self.cell_def().shading = n,
            "cellx" => {
                let pending = self.pending_cell.take().unwrap_or_default();
                self.flow().cell_defs.push(CellDef { right: util::twips_to_pt(n as f32), ..pending });
            }
            "cell" => {
                if !self.flow().outer.is_empty() {
                    // (The words of the cell after its inner table are its own.)
                    let p = (!self.flow().inlines.is_empty()).then(|| self.make_paragraph());
                    self.flow().at_depth(1);
                    self.flow().cell.extend(p.map(Block::Paragraph));
                }
                self.end_cell();
            }
            "row" => {
                self.flow().at_depth(1);
                self.end_row();
            }
            "nestcell" => {
                let deep = self.state.depth.max(2);
                let p = (!self.flow().inlines.is_empty()).then(|| self.make_paragraph());
                self.flow().at_depth(deep);
                self.flow().cell.extend(p.map(Block::Paragraph));
                self.end_cell();
            }
            "nestrow" => self.end_row(),
            // (The inner table's row stands in a group of its own, its paragraph mark for older readers is left out.)
            "nesttableprops" => self.state.dest = self.stack.last().map_or(Dest::Text, |s| s.dest.clone()),
            // Pictures.
            "pngblip" => self.pict_kind("png"),
            "jpegblip" => self.pict_kind("jpeg"),
            "emfblip" => self.pict_kind("emf"),
            "wmetafile" => self.pict_kind("wmf"),
            "picw" => self.with_pict(|p| p.width = n as f32),
            "pich" => self.with_pict(|p| p.height = n as f32),
            "picwgoal" => self.with_pict(|p| p.goal_w = util::twips_to_pt(n as f32)),
            "pichgoal" => self.with_pict(|p| p.goal_h = util::twips_to_pt(n as f32)),
            "picscalex" => self.with_pict(|p| p.scale_x = n as f32),
            "picscaley" => self.with_pict(|p| p.scale_y = n as f32),
            "dibitmap" => self.pict_kind("dib"),
            "piccropt" => self.with_pict(|p| p.cut[0] = util::twips_to_pt(n as f32)),
            "piccropr" => self.with_pict(|p| p.cut[1] = util::twips_to_pt(n as f32)),
            "piccropb" => self.with_pict(|p| p.cut[2] = util::twips_to_pt(n as f32)),
            "piccropl" => self.with_pict(|p| p.cut[3] = util::twips_to_pt(n as f32)),
            "bin" => {
                // Data as bytes: a picture's, or what is not read.
                let end = (self.pos + n.max(0) as usize).min(self.text.len());
                let raw = self.text[self.pos..end].to_vec();
                if self.state.dest == Dest::Pict {
                    self.with_pict(|p| p.raw = raw);
                }
                self.pos = end;
            }
            _ => {}
        }
    }

    fn cell_def(&mut self) -> &mut CellDef {
        self.pending_cell.get_or_insert_with(CellDef::default)
    }

    fn pict_kind(&mut self, kind: &'static str) {
        self.with_pict(|p| p.kind = kind);
    }

    fn with_pict(&mut self, change: impl FnOnce(&mut Pict)) {
        if let Some(p) = self.pict.as_mut() {
            change(p);
        }
    }

    fn flush_bytes(&mut self) {
        if self.bytes.is_empty() {
            return;
        }
        let bytes = std::mem::take(&mut self.bytes);
        let encoding = self.fonts.get(&self.state.font).map(|(_, e)| *e).filter(|e| *e != encoding_rs::WINDOWS_1252).unwrap_or(self.encoding);
        let text = encoding.decode_without_bom_handling(&bytes).0.into_owned();
        self.text_str(&text);
    }

    fn text_str(&mut self, text: &str) {
        for c in text.chars() {
            self.text_char(c);
        }
    }

    fn text_char(&mut self, c: char) {
        if self.object_char(c) {
            return;
        }
        match self.state.dest.clone() {
            Dest::RevTable => {
                if c == ';' {
                    let name = std::mem::take(&mut self.author_entry).trim().to_string();
                    self.authors.push(name);
                } else {
                    self.author_entry.push(c);
                }
            }
            Dest::AtrfStart | Dest::AtrfEnd | Dest::AtnId | Dest::AtnAuthor | Dest::AtnRef | Dest::AtnDate | Dest::AtnParent | Dest::AtnDone => self.capture.push(c),
            Dest::Text | Dest::FieldResult | Dest::Footnote | Dest::Header(_) | Dest::Annotation | Dest::ShapeText => {
                if self.state.dest == Dest::FieldResult {
                    match self.field_kind.last().cloned().flatten() {
                        Some(kind) if kind.starts_with("calc:") => {
                            // What a formula shows is kept with it.
                            if let Some(Inline::Field { field }) = self.flows.last_mut().and_then(|f| f.inlines.last_mut()) {
                                if let Some(at) = field.find('|').filter(|_| c != '|' && field.starts_with("calc:")) {
                                    field.insert(at, c);
                                }
                            }
                            return;
                        }
                        Some(kind) if !kind.starts_with("link:") => return,
                        _ => {}
                    }
                }
                let mut marks = self.state.marks.clone();
                if matches!(self.state.dest, Dest::Text | Dest::FieldResult) {
                    if let Some(id) = self.open_comments.last() {
                        marks.comment = id.clone();
                    }
                }
                if let Some(Some(kind)) = self.field_kind.last() {
                    if let Some(link) = kind.strip_prefix("link:") {
                        marks.link = link.to_string();
                    }
                }
                let flow = self.flows.last_mut().expect("flow");
                let mut buffer = [0u8; 4];
                push_text(&mut flow.inlines, c.encode_utf8(&mut buffer), &marks);
            }
            Dest::FontTable => {
                if c == ';' {
                    let (id, name, charset) = std::mem::take(&mut self.font_entry);
                    let encoding = charset_encoding(charset).unwrap_or(encoding_rs::WINDOWS_1252);
                    self.fonts.insert(id, (name.trim().to_string(), encoding));
                } else {
                    self.font_entry.1.push(c);
                }
            }
            Dest::ColorTable => {
                if c == ';' {
                    let (r, g, b, set) = std::mem::take(&mut self.color_entry);
                    self.colors.push(if set { format!("#{r:02x}{g:02x}{b:02x}") } else { String::new() });
                }
            }
            Dest::StyleSheet => {
                if c == ';' {
                    let (id, name) = std::mem::take(&mut self.style_entry);
                    self.styles.insert(id, name.trim().to_string());
                    self.style_spaces.insert(id, [self.state.space_before.unwrap_or(0.0), self.state.space_after.unwrap_or(0.0)]);
                } else {
                    self.style_entry.1.push(c);
                }
            }
            Dest::Info(field) => {
                let target = match field.as_str() {
                    "title" => &mut self.doc.meta.title,
                    "author" => &mut self.doc.meta.author,
                    "subject" => &mut self.doc.meta.subject,
                    "keywords" => &mut self.doc.meta.keywords,
                    "doccomm" => &mut self.doc.meta.description,
                    "docvar" if matches!(self.var_part, 1 | 2) => match self.doc.meta.variables.last_mut() {
                        Some(v) => &mut v[self.var_part - 1],
                        None => return,
                    },
                    _ => return,
                };
                target.push(c);
            }
            Dest::Pict => {
                if let Some(p) = self.pict.as_mut() {
                    if c.is_ascii_hexdigit() {
                        p.hex.push(c);
                    }
                }
            }
            Dest::FieldInstruction => self.field_instr.push(c),
            Dest::ListText => self.list_text.push(c),
            _ => {}
        }
    }

    fn inline(&mut self, inline: Inline) {
        if matches!(self.state.dest, Dest::Text | Dest::FieldResult | Dest::Footnote | Dest::Header(_) | Dest::ShapeText) {
            self.flow().inlines.push(inline);
        }
    }

    fn make_paragraph(&mut self) -> Paragraph {
        let s = &self.state;
        let mut p = Paragraph {
            style: "p".into(),
            align: s.align.clone(),
            indent_left: s.indent_left,
            indent_right: s.indent_right,
            indent_first: s.indent_first,
            space_before: s.space_before,
            space_after: s.space_after,
            line_height: s.line_height,
            shading: s.shading.clone(),
            ..Default::default()
        };
        p.x = s.x.clone();
        rtfx::set_paragraph(&mut p, &s.lines);
        [p.keep_with_next, p.keep_lines, p.page_break_before] = s.kept;
        if let Some(name) = self.styles.get(&s.style) {
            if let Some(mapped) = style_from_name(name) {
                p.style = mapped.into();
                if p.heading_level().is_some() {
                    p.x.outline = 0;
                }
                // (What the style says too is none of its own.)
                let usual = self.style_spaces.get(&s.style).copied().unwrap_or_default();
                p.space_before = p.space_before.filter(|v| (v - usual[0]).abs() > 0.05);
                p.space_after = p.space_after.filter(|v| (v - usual[1]).abs() > 0.05);
            }
        }
        if p.heading_level().is_some() {
            (p.keep_with_next, p.x.loose) = (false, !p.keep_with_next);
        }
        let level = s.list_level;
        if let Some(mut list) = self.pending_list.take().or_else(|| level.map(|_| ListInfo { ordered: false, level: 0, format: "disc".into(), start: 1, checked: None })) {
            list.level = level.unwrap_or(0);
            p.list = Some(list);
            p.indent_left = 0.0;
            p.indent_first = 0.0;
        }
        p.inlines = merge_runs(std::mem::take(&mut self.flow().inlines));
        super::take_task_box(&mut p);
        p
    }

    fn end_paragraph(&mut self, always: bool) {
        if !matches!(self.state.dest, Dest::Text | Dest::FieldResult | Dest::Footnote | Dest::Header(_) | Dest::Annotation | Dest::ShapeText) && always {
            return;
        }
        if !always && self.flow().inlines.is_empty() && self.pending_list.is_none() {
            return;
        }
        let p = self.make_paragraph();
        if self.state.in_table {
            let deep = self.state.depth.max(1);
            self.flow().at_depth(deep);
            self.flow().cell.push(Block::Paragraph(p));
        } else {
            self.end_table();
            self.flow().blocks.push(Block::Paragraph(p));
        }
    }

    fn end_cell(&mut self) {
        let has_text = !self.flow().inlines.is_empty();
        if has_text || self.flow().cell.is_empty() {
            let p = self.make_paragraph();
            self.flow().cell.push(Block::Paragraph(p));
        }
        let flow = self.flow();
        let blocks = std::mem::take(&mut flow.cell);
        flow.row.cells.push(Cell { blocks, ..Default::default() });
    }

    fn end_row(&mut self) {
        let colors = self.colors.clone();
        let flow = self.flow();
        let cells = std::mem::take(&mut flow.row.cells);
        let defs = flow.cell_defs.clone();
        let (head, keep, align) = flow.row_is;
        let height = flow.row.height;
        let table = flow.table.get_or_insert_with(|| Table { borders: "grid".into(), align: align.into(), ..Default::default() });
        if head && table.header_rows as usize == table.rows.len() {
            table.header_rows += 1;
        }
        table.x.keep_rows |= keep;
        let mut row = Row { height: util::round2(height), ..Default::default() };
        let mut previous_right = 0.0;
        let mut widths = Vec::new();
        for (index, mut cell) in cells.into_iter().enumerate() {
            let def = defs.get(index).cloned().unwrap_or_default();
            widths.push(util::round2((def.right - previous_right).max(12.0)));
            previous_right = def.right;
            if def.shading > 0 {
                cell.shading = colors.get(def.shading as usize).cloned().unwrap_or_default();
            }
            if !def.x.pattern.is_empty() {
                cell.x.pattern_color = colors.get(def.ink.max(0) as usize).filter(|c| !c.is_empty()).cloned().unwrap_or_else(|| "#000000".into());
            }
            let color = std::mem::take(&mut cell.x.pattern_color);
            cell.x = crate::objx::CellX { pattern_color: color, ..def.x.clone() };
            cell.valign = def.valign.into();
            let css = |side: usize| def.lines[side].as_ref().map_or(String::new(), |l| Some(l.css()).filter(|c| !c.is_empty()).unwrap_or_else(|| "none".into()));
            if def.lines.iter().any(Option::is_some) {
                cell.borders = (0..4).map(css).collect();
            }
            if def.hmerge {
                if let Some(last) = row.cells.last_mut() {
                    last.colspan += 1;
                    if let Some(right) = cell.borders.get(1).filter(|b| !b.is_empty()).cloned() {
                        last.borders.resize(4, String::new());
                        last.borders[1] = right;
                    }
                }
                continue;
            }
            if def.vmerge {
                // Find the cell above in the same column and grow it.
                let column = index;
                for above in table.rows.iter_mut().rev() {
                    if let Some(target) = above.cells.get_mut(column) {
                        target.rowspan += 1;
                        break;
                    }
                }
                continue;
            }
            row.cells.push(cell);
        }
        if table.widths.is_empty() {
            table.widths = widths;
        }
        table.rows.push(row);
    }

    fn end_table(&mut self) {
        let flow = self.flow();
        flow.at_depth(1);
        if let Some(table) = flow.table.take() {
            flow.blocks.push(Block::Table(finished(table)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn basic_formatting_and_korean() {
        let rtf = r"{\rtf1\ansi\ansicpg949{\fonttbl{\f0\fnil\fcharset129 Malgun Gothic;}}{\colortbl ;\red255\green0\blue0;}{\info{\title Demo}}\f0\fs24 \b Bold\b0  \cf1 red\cf0  \'c7\'d1\'b1\'db \u54620?\par\pard\qc Center\par}";
        let doc = read(rtf).unwrap();
        assert_eq!(doc.meta.title, "Demo");
        let Block::Paragraph(p) = &doc.blocks[0] else { panic!() };
        assert_eq!(p.plain(), "Bold red 한글 한");
        assert!(matches!(&p.inlines[0], Inline::Text(r) if r.marks.bold && r.marks.size == 0.0));
        assert_eq!(doc.look.font_size, 12.0);
        assert!(p.inlines.iter().any(|i| matches!(i, Inline::Text(r) if r.marks.color == "#ff0000")));
        let Block::Paragraph(p2) = &doc.blocks[1] else { panic!() };
        assert_eq!(p2.align, "center");
    }

    #[test]
    fn tables() {
        let rtf = r"{\rtf1\ansi \trowd\cellx2000\cellx4000 \intbl A\cell B\cell\row \trowd\cellx2000\cellx4000\intbl C\cell D\cell\row\pard After\par}";
        let doc = read(rtf).unwrap();
        let Block::Table(t) = &doc.blocks[0] else { panic!("{:?}", doc.blocks) };
        assert_eq!(t.rows.len(), 2);
        assert_eq!(t.rows[1].cells.len(), 2);
        assert!(matches!(&doc.blocks[1], Block::Paragraph(p) if p.plain() == "After"));
    }
}
