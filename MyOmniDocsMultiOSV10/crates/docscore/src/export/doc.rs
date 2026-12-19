//! DOC (97–2003) binary documents (.doc): a compound file with the WordDocument stream (the file
//! information block, the text as UTF-16, the character and paragraph property pages), the 1Table
//! stream (style sheet, fonts, piece table, section table, headers and footers, notes, fields,
//! document properties) and the Data stream (pictures: a picture header and the picture's data
//! in a drawing record).
//!
//! Text, character formatting (font, size, bold, italic, underline, strike, caps, super/subscript,
//! colour, highlight, spacing), paragraph formatting (style, alignment, indents, spacing, line
//! height, keep, page break before, borders, shading), lists (written as their markers with a
//! hanging indent), tables (cell and row marks, widths, merged cells, shading), pictures (PNG and
//! JPEG), headers and footers (first page, even pages), footnotes, endnotes, fields (page, date,
//! merge fields, hyperlinks…), sections and page setup are written.

use super::ListCounter;
use crate::model::*;
use crate::util;
use std::collections::HashMap;
use std::io::Write;

pub mod sprm {
    // Character.
    pub const C_FRMARK_DEL: u16 = 0x0800;
    pub const C_FRMARK_INS: u16 = 0x0801;
    pub const C_IBST_RMARK: u16 = 0x4804;
    pub const C_DTTM_RMARK: u16 = 0x6805;
    pub const C_IBST_RMARK_DEL: u16 = 0x4863;
    pub const C_DTTM_RMARK_DEL: u16 = 0x6864;
    pub const C_PIC_LOCATION: u16 = 0x6A03;
    pub const C_HIGHLIGHT: u16 = 0x2A0C;
    pub const C_FDATA: u16 = 0x0806;
    pub const C_FSPEC: u16 = 0x0855;
    pub const C_FBOLD: u16 = 0x0835;
    pub const C_FITALIC: u16 = 0x0836;
    pub const C_FSTRIKE: u16 = 0x0837;
    pub const C_FOUTLINE: u16 = 0x0838;
    pub const C_FSHADOW: u16 = 0x0839;
    pub const C_FSMALLCAPS: u16 = 0x083A;
    pub const C_FCAPS: u16 = 0x083B;
    pub const C_KUL: u16 = 0x2A3E;
    pub const C_ICO: u16 = 0x2A42;
    pub const C_HPS: u16 = 0x4A43;
    pub const C_ISS: u16 = 0x2A48;
    pub const C_RGFTC0: u16 = 0x4A4F;
    pub const C_RGFTC1: u16 = 0x4A50;
    pub const C_RGFTC2: u16 = 0x4A51;
    pub const C_CV: u16 = 0x6870;
    pub const C_DXA_SPACE: u16 = 0x8840;
    pub const C_FTC_BI: u16 = 0x4A5E;
    // Paragraph.
    pub const P_JC80: u16 = 0x2403;
    pub const P_JC: u16 = 0x2461;
    pub const P_FKEEP: u16 = 0x2405;
    pub const P_FKEEP_FOLLOW: u16 = 0x2406;
    pub const P_FPAGE_BREAK_BEFORE: u16 = 0x2407;
    pub const P_DXA_RIGHT80: u16 = 0x840E;
    pub const P_DXA_LEFT80: u16 = 0x840F;
    pub const P_DXA_LEFT1_80: u16 = 0x8411;
    pub const P_DXA_RIGHT: u16 = 0x845D;
    pub const P_DXA_LEFT: u16 = 0x845E;
    pub const P_DXA_LEFT1: u16 = 0x8460;
    pub const P_DYA_LINE: u16 = 0x6412;
    pub const P_DYA_BEFORE: u16 = 0xA413;
    pub const P_DYA_AFTER: u16 = 0xA414;
    pub const P_FIN_TABLE: u16 = 0x2416;
    pub const P_FTTP: u16 = 0x2417;
    pub const P_ITAP: u16 = 0x6649;
    pub const P_BRC_TOP80: u16 = 0x6424;
    pub const P_BRC_LEFT80: u16 = 0x6425;
    pub const P_BRC_BOTTOM80: u16 = 0x6426;
    pub const P_BRC_RIGHT80: u16 = 0x6427;
    pub const P_SHD80: u16 = 0x442D;
    pub const P_OUT_LVL: u16 = 0x2640;
    pub const P_FBIDI: u16 = 0x2441;
    // Table.
    pub const T_DEF_TABLE: u16 = 0xD608;
    pub const T_DXA_GAP_HALF: u16 = 0x9602;
    pub const T_JC80: u16 = 0x5400;
    pub const T_DYA_ROW_HEIGHT: u16 = 0x9407;
    pub const T_TABLE_HEADER: u16 = 0x3404;
    pub const T_DEF_TABLE_SHD80: u16 = 0xD609;
    pub const T_TABLE_BORDERS80: u16 = 0xD605;
    // Section.
    pub const S_BKC: u16 = 0x3009;
    pub const S_FTITLE_PAGE: u16 = 0x300A;
    pub const S_CCOLUMNS: u16 = 0x500B;
    pub const S_DXA_COLUMNS: u16 = 0x900C;
    pub const S_L_BETWEEN: u16 = 0x3019;
    pub const S_FPGN_RESTART: u16 = 0x3011;
    pub const S_DYA_HDR_TOP: u16 = 0xB017;
    pub const S_DYA_HDR_BOTTOM: u16 = 0xB018;
    pub const S_PGN_START97: u16 = 0x501C;
    pub const S_BORIENTATION: u16 = 0x301D;
    pub const S_TEXT_FLOW: u16 = 0x5033;
    pub const S_XA_PAGE: u16 = 0xB01F;
    pub const S_YA_PAGE: u16 = 0xB020;
    pub const S_DXA_LEFT: u16 = 0xB021;
    pub const S_DXA_RIGHT: u16 = 0xB022;
    pub const S_DYA_TOP: u16 = 0x9023;
    pub const S_DYA_BOTTOM: u16 = 0x9024;

    /// The operand size of a sprm (the bytes after the 2-byte code); None: variable (the first byte, or
    /// for table definitions the first two bytes, give it).
    pub fn operand_size(sprm: u16) -> Option<usize> {
        match sprm >> 13 {
            0 | 1 => Some(1),
            2 | 4 | 5 => Some(2),
            3 => Some(4),
            7 => Some(3),
            _ => None,
        }
    }

    /// The sprms of a grpprl: (code, operand).
    pub fn parse(grpprl: &[u8]) -> Vec<(u16, &[u8])> {
        let mut out = Vec::new();
        let mut i = 0;
        while i + 2 <= grpprl.len() {
            let code = u16::from_le_bytes([grpprl[i], grpprl[i + 1]]);
            i += 2;
            let (start, len) = match operand_size(code) {
                Some(n) => (i, n),
                None if code == T_DEF_TABLE || code == 0xD606 => {
                    let n = grpprl.get(i..i + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize).unwrap_or(0);
                    (i + 2, n.saturating_sub(1))
                }
                None => {
                    let n = grpprl.get(i).copied().unwrap_or(0) as usize;
                    (i + 1, n)
                }
            };
            let end = (start + len).min(grpprl.len());
            out.push((code, &grpprl[start.min(end)..end]));
            i = end;
        }
        out
    }
}

/// The built-in paragraph styles: (style id, istd, sti, name). User styles get sti 0x0FFE.
pub const STYLES: [(&str, u16, u16, &str); 16] = [
    ("p", 0, 0, "Normal"),
    ("h1", 1, 1, "heading 1"),
    ("h2", 2, 2, "heading 2"),
    ("h3", 3, 3, "heading 3"),
    ("h4", 4, 4, "heading 4"),
    ("h5", 5, 5, "heading 5"),
    ("h6", 6, 6, "heading 6"),
    ("title", 15, 62, "Title"),
    ("subtitle", 16, 74, "Subtitle"),
    ("quote", 17, 0x0FFE, "Quote"),
    ("intense", 18, 0x0FFE, "Intense Quote"),
    ("code", 19, 0x0FFE, "Code"),
    ("caption", 20, 34, "caption"),
    ("nospacing", 21, 0x0FFE, "No Spacing"),
    ("toc1", 22, 19, "toc 1"),
    ("toc2", 23, 20, "toc 2"),
];

pub fn istd_of(style: &str) -> u16 {
    STYLES.iter().find(|(id, ..)| *id == style).map(|(_, istd, ..)| *istd).unwrap_or(0)
}

/// The 16 colours of the old colour index (ico), for highlights.
pub const ICO: [&str; 17] = ["", "#000000", "#0000ff", "#00ffff", "#00ff00", "#ff00ff", "#ff0000", "#ffff00", "#ffffff", "#000080", "#008080", "#008000", "#800080", "#800000", "#808000", "#808080", "#c0c0c0"];

fn nearest_ico(color: &str) -> u8 {
    let Some((r, g, b)) = util::rgb(color) else { return 0 };
    let mut best = (u32::MAX, 0u8);
    for (i, c) in ICO.iter().enumerate().skip(1) {
        let (cr, cg, cb) = util::rgb(c).unwrap_or((0, 0, 0));
        let d = (i32::from(r) - i32::from(cr)).pow(2) + (i32::from(g) - i32::from(cg)).pow(2) + (i32::from(b) - i32::from(cb)).pow(2);
        if (d as u32) < best.0 {
            best = (d as u32, i as u8);
        }
    }
    best.1
}

/// A date as the format's packed DTTM (minutes, hours, day, month, years since 1900, weekday).
pub fn dttm(date: &str) -> u32 {
    let num = |range: std::ops::Range<usize>| date.get(range).and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
    let (year, month, day, hour, minute) = (num(0..4), num(5..7), num(8..10), num(11..13), num(14..16));
    if year < 1900 || month == 0 {
        return 0;
    }
    minute.min(59) | (hour.min(23) << 6) | (day.min(31) << 11) | (month.min(12) << 16) | ((year - 1900).min(511) << 20)
}

fn twips(pt: f32) -> i16 {
    (pt * 20.0).round().clamp(-31680.0, 31680.0) as i16
}

fn mm_twips(mm: f32) -> u16 {
    util::mm_to_twips(mm).clamp(0, 31680) as u16
}

struct Grp(Vec<u8>);

impl Grp {
    fn new() -> Self {
        Grp(Vec::new())
    }
    fn b(&mut self, sprm: u16, v: u8) -> &mut Self {
        self.0.extend(sprm.to_le_bytes());
        self.0.push(v);
        self
    }
    fn w(&mut self, sprm: u16, v: u16) -> &mut Self {
        self.0.extend(sprm.to_le_bytes());
        self.0.extend(v.to_le_bytes());
        self
    }
    fn d(&mut self, sprm: u16, v: u32) -> &mut Self {
        self.0.extend(sprm.to_le_bytes());
        self.0.extend(v.to_le_bytes());
        self
    }
}

/// A border as the 4-byte Brc80: width (eighths of a point), kind, colour index, spacing.
fn brc80(css: &str) -> u32 {
    let width = css.split_whitespace().find_map(util::parse_length).unwrap_or(0.5);
    let kind: u32 = if css.contains("double") { 3 } else if css.contains("dotted") { 6 } else if css.contains("dashed") { 7 } else { 1 };
    let color = css.split_whitespace().find(|w| w.starts_with('#')).map(nearest_ico).unwrap_or(1);
    ((width * 8.0).round().clamp(2.0, 96.0) as u32) | (kind << 8) | (u32::from(color) << 16)
}

/// A field being written: its code (flt) and instruction.
fn field_code(field: &str, doc: &Document) -> Option<(u8, String, String)> {
    let label = super::field_text(doc, field);
    let quote = |s: &str| if s.contains(' ') { format!("\"{}\"", s.replace('"', "")) } else { s.to_string() };
    Some(match field {
        "page" => (33, " PAGE ".into(), "1".into()),
        "pages" => (26, " NUMPAGES ".into(), "1".into()),
        "date" => (31, r#" DATE \@ "yyyy-MM-dd" "#.into(), label),
        "time" => (32, r#" TIME \@ "HH:mm" "#.into(), label),
        "title" => (15, " TITLE ".into(), label),
        "author" => (17, " AUTHOR ".into(), label),
        "filename" => (29, " FILENAME ".into(), label),
        "mergerec" => (44, " MERGEREC ".into(), label),
        "mergenext" => (41, " NEXT ".into(), String::new()),
        f if f.starts_with("merge:") => (59, format!(" MERGEFIELD {} ", quote(&f[6..])), label),
        f if f.starts_with("if:") => {
            let i = crate::merge::IfField::parse(f)?;
            let (op, value) = i.word_parts();
            (7, format!(" IF \u{2} MERGEFIELD {} \u{3} {} \"{}\" \"{}\" \"{}\" ", quote(&i.field), op, value.replace('"', ""), i.then.replace('"', "'"), i.otherwise.replace('"', "'")), i.then.clone())
        }
        f if super::seq_label(f).is_some() => (12, format!(r#" SEQ {} \* ARABIC "#, super::seq_label(f).unwrap_or("Figure")), super::seq_number(f)),
        f if f.starts_with("ta:") => {
            let (category, citation) = super::authority_entry(f)?;
            (74, format!(r#" TA \l "{}" \c {} "#, citation.replace('"', ""), category), String::new())
        }
        f if f.starts_with("xe:") => {
            let (main, sub) = super::index_entry(f)?;
            (4, format!(" XE \"{}\" ", if sub.is_empty() { main } else { format!("{main}:{sub}") }), String::new())
        }
        f if f.starts_with("cite:") => {
            let (tag, pages) = crate::citation::cite_field(f)?;
            (96, format!(" CITATION {}{} ", tag, if pages.is_empty() { String::new() } else { format!(r#" \p "{pages}""#) }), label)
        }
        _ => return None,
    })
}

#[derive(Default)]
struct Text {
    chars: Vec<u16>,
    /// Character runs: (first cp, grpprl).
    runs: Vec<(usize, Vec<u8>)>,
    /// Paragraphs: (cp after the mark, istd, grpprl).
    paras: Vec<(usize, u16, Vec<u8>)>,
    /// Fields: (cp, FLD bytes).
    fields: Vec<(usize, [u8; 2])>,
}

impl Text {
    fn cp(&self) -> usize {
        self.chars.len()
    }

    fn push(&mut self, text: &str, chp: &[u8]) {
        if text.is_empty() {
            return;
        }
        if self.runs.last().map(|(_, g)| g.as_slice()) != Some(chp) {
            self.runs.push((self.cp(), chp.to_vec()));
        }
        self.chars.extend(text.encode_utf16());
    }

    fn special(&mut self, c: u16, chp: &[u8]) {
        let mut g = chp.to_vec();
        g.extend(Grp::new().b(sprm::C_FSPEC, 1).0.iter());
        self.runs.push((self.cp(), g));
        self.chars.push(c);
        // The text after it starts a run of its own.
        self.runs.push((self.cp(), chp.to_vec()));
    }

    fn end_para(&mut self, mark: u16, istd: u16, pap: Vec<u8>) {
        self.push(&String::from_utf16_lossy(&[mark]), &[]);
        self.paras.push((self.cp(), istd, pap));
    }
}

struct Writer<'a> {
    doc: &'a Document,
    text: Text,
    fonts: Vec<String>,
    data: Vec<u8>,
    /// Footnote and endnote references: (cp in the main text, note id).
    footnote_refs: Vec<(usize, String)>,
    endnote_refs: Vec<(usize, String)>,
    /// Section ends: (cp after the section mark, setup).
    sections: Vec<(usize, PageSetup)>,
    blip_id: u32,
    /// Revision authors (the index is stored with each revision mark).
    authors: Vec<String>,
    /// Comments of the main text: (first cp of the commented text, cp of the reference mark, id).
    annotations: Vec<(usize, usize, String)>,
    /// The comment whose text is being written: (id, its first cp).
    open_annotation: Option<(String, usize)>,
    /// Writing the main text (comments are kept there only).
    in_main: bool,
}

impl Writer<'_> {
    fn font(&mut self, name: &str) -> u16 {
        if let Some(i) = self.fonts.iter().position(|f| f.eq_ignore_ascii_case(name)) {
            return i as u16;
        }
        self.fonts.push(name.to_string());
        (self.fonts.len() - 1) as u16
    }

    fn chp(&mut self, m: &Marks) -> Vec<u8> {
        let mut g = Grp::new();
        if m.bold {
            g.b(sprm::C_FBOLD, 1);
        }
        if m.italic {
            g.b(sprm::C_FITALIC, 1);
        }
        if m.strike {
            g.b(sprm::C_FSTRIKE, 1);
        }
        if !m.effect.is_empty() {
            let effect = crate::effects::Effect::parse(&m.effect);
            if effect.outline.is_some() {
                g.b(sprm::C_FOUTLINE, 1);
            }
            if effect.shadow.is_some() {
                g.b(sprm::C_FSHADOW, 1);
            }
        }
        if m.small_caps {
            g.b(sprm::C_FSMALLCAPS, 1);
        }
        if m.caps {
            g.b(sprm::C_FCAPS, 1);
        }
        if !m.underline.is_empty() {
            g.b(
                sprm::C_KUL,
                match m.underline.as_str() {
                    "double" => 3,
                    "dotted" => 4,
                    "dashed" => 7,
                    "wavy" => 11,
                    _ => 1,
                },
            );
        } else if !m.link.is_empty() {
            g.b(sprm::C_KUL, 1);
        }
        if m.sup {
            g.b(sprm::C_ISS, 1);
        } else if m.sub {
            g.b(sprm::C_ISS, 2);
        }
        if m.size > 0.0 {
            g.w(sprm::C_HPS, (m.size * 2.0).round().clamp(2.0, 3276.0) as u16);
        }
        let color = if !m.color.is_empty() { m.color.clone() } else if !m.link.is_empty() { "#0563c1".into() } else { String::new() };
        if let Some((r, gr, b)) = util::rgb(&color) {
            g.b(sprm::C_ICO, nearest_ico(&color));
            g.d(sprm::C_CV, u32::from(r) | (u32::from(gr) << 8) | (u32::from(b) << 16));
        }
        if !m.highlight.is_empty() {
            g.b(sprm::C_HIGHLIGHT, nearest_ico(&m.highlight));
        }
        let font = if m.code { "Consolas".to_string() } else { m.font.clone() };
        if !font.is_empty() {
            let f = self.font(&font);
            g.w(sprm::C_RGFTC0, f).w(sprm::C_RGFTC1, f).w(sprm::C_RGFTC2, f);
        }
        if m.spacing != 0.0 {
            g.w(sprm::C_DXA_SPACE, twips(m.spacing) as u16);
        }
        if let Some(c) = &m.ins {
            let author = self.author(&c.author);
            g.b(sprm::C_FRMARK_INS, 1).w(sprm::C_IBST_RMARK, author).d(sprm::C_DTTM_RMARK, dttm(&c.date));
        }
        if let Some(c) = &m.del {
            let author = self.author(&c.author);
            g.b(sprm::C_FRMARK_DEL, 1).w(sprm::C_IBST_RMARK_DEL, author).d(sprm::C_DTTM_RMARK_DEL, dttm(&c.date));
        }
        g.0
    }

    fn author(&mut self, name: &str) -> u16 {
        if let Some(i) = self.authors.iter().position(|a| a == name) {
            return i as u16;
        }
        self.authors.push(name.to_string());
        (self.authors.len() - 1) as u16
    }

    fn pap(&self, p: &Paragraph, in_table: bool, list_indent: f32) -> Vec<u8> {
        let mut g = Grp::new();
        let jc = match p.align.as_str() {
            "center" => 1,
            "right" => 2,
            "justify" => 3,
            _ => 0,
        };
        if jc != 0 {
            g.b(sprm::P_JC80, jc).b(sprm::P_JC, jc);
        }
        let left = p.indent_left + list_indent;
        let first = if list_indent > 0.0 && p.indent_first == 0.0 { -list_indent.min(18.0) } else { p.indent_first };
        if left != 0.0 {
            g.w(sprm::P_DXA_LEFT80, twips(left) as u16).w(sprm::P_DXA_LEFT, twips(left) as u16);
        }
        if p.indent_right != 0.0 {
            g.w(sprm::P_DXA_RIGHT80, twips(p.indent_right) as u16).w(sprm::P_DXA_RIGHT, twips(p.indent_right) as u16);
        }
        if first != 0.0 {
            g.w(sprm::P_DXA_LEFT1_80, twips(first) as u16).w(sprm::P_DXA_LEFT1, twips(first) as u16);
        }
        if let Some(v) = p.space_before {
            g.w(sprm::P_DYA_BEFORE, twips(v).max(0) as u16);
        }
        if let Some(v) = p.space_after {
            g.w(sprm::P_DYA_AFTER, twips(v).max(0) as u16);
        }
        if let Some(v) = p.line_height {
            // A multiple of single lines: 240 is one line.
            let line = (v / 1.15 * 240.0 * 1.15).round().clamp(60.0, 3000.0) as u16;
            g.d(sprm::P_DYA_LINE, u32::from(line) | (1 << 16));
        } else if let Some(v) = crate::pagestyle::exact_line(&self.doc.page).filter(|_| p.space_before == Some(0.0)) {
            // An exact height: negative twips.
            g.d(sprm::P_DYA_LINE, u32::from(-twips(v) as u16));
        }
        if p.keep_with_next || p.heading_level().is_some() {
            g.b(sprm::P_FKEEP_FOLLOW, 1);
        }
        if p.keep_lines {
            g.b(sprm::P_FKEEP, 1);
        }
        if p.page_break_before {
            g.b(sprm::P_FPAGE_BREAK_BEFORE, 1);
        }
        if p.rtl {
            g.b(sprm::P_FBIDI, 1);
        }
        if let Some(level) = p.heading_level() {
            g.b(sprm::P_OUT_LVL, level - 1);
        }
        if !p.border.is_empty() {
            let brc = brc80(&p.border);
            for code in [sprm::P_BRC_TOP80, sprm::P_BRC_LEFT80, sprm::P_BRC_BOTTOM80, sprm::P_BRC_RIGHT80] {
                g.d(code, brc);
            }
        }
        if !p.shading.is_empty() {
            // Shd80: foreground ico, background ico, pattern (solid = 1 with the fore colour).
            g.w(sprm::P_SHD80, u16::from(nearest_ico(&p.shading)) | (1 << 10));
        }
        if in_table {
            g.b(sprm::P_FIN_TABLE, 1).d(sprm::P_ITAP, 1);
        }
        g.0
    }

    fn blocks(&mut self, blocks: &[Block], in_table: bool, cell_end: bool) {
        let mut counter = ListCounter::default();
        let count = blocks.len();
        for (index, block) in blocks.iter().enumerate() {
            let last = cell_end && index + 1 == count;
            match block {
                Block::Paragraph(p) => self.paragraph(p, in_table, last, &mut counter),
                Block::Table(t) => {
                    counter.next(None);
                    if in_table {
                        // A table in a cell: its cells' paragraphs, one after another.
                        let mut inner: Vec<Block> = Vec::new();
                        for row in &t.rows {
                            for cell in &row.cells {
                                inner.extend(cell.blocks.iter().cloned());
                            }
                        }
                        self.blocks(&inner, true, last);
                    } else {
                        self.table(t);
                    }
                }
                Block::PageBreak => {
                    counter.next(None);
                    self.text.push("\u{c}", &[]);
                    self.text.end_para(13, 0, if in_table { self.pap(&Paragraph::default(), true, 0.0) } else { Vec::new() });
                }
                Block::SubDoc(_) | Block::SubDocEnd => {}
                Block::ColumnBreak => {
                    counter.next(None);
                    self.text.push("\u{e}", &[]);
                    self.text.end_para(13, 0, if in_table { self.pap(&Paragraph::default(), true, 0.0) } else { Vec::new() });
                }
                Block::SectionBreak { page } => {
                    counter.next(None);
                    self.text.end_para(12, 0, Vec::new());
                    self.sections.push((self.text.cp(), page.clone()));
                }
                Block::Rule => {
                    counter.next(None);
                    let mut g = Grp::new();
                    g.d(sprm::P_BRC_BOTTOM80, brc80("0.75pt solid #000000"));
                    if in_table {
                        g.b(sprm::P_FIN_TABLE, 1);
                    }
                    self.text.end_para(if last { 7 } else { 13 }, 0, g.0);
                }
                Block::Toc { levels, label } => {
                    counter.next(None);
                    // A field around the entries: TOC, INDEX or BIBLIOGRAPHY.
                    let instr = match label.as_str() {
                        "" => format!(r#" TOC \o "1-{levels}" \h \z \u "#),
                        super::INDEX => r#" INDEX \e "	" "#.to_string(),
                        crate::citation::BIBLIOGRAPHY => " BIBLIOGRAPHY ".to_string(),
                        super::AUTHORITIES => r#" TOA \h \c "1" \p "#.to_string(),
                        other => format!(r#" TOC \h \z \c "{other}" "#),
                    };
                    let flt = match label.as_str() {
                        super::INDEX => 8,
                        crate::citation::BIBLIOGRAPHY => 100,
                        super::AUTHORITIES => 73,
                        _ => 13,
                    };
                    self.text.fields.push((self.text.cp(), [0x13, flt]));
                    self.text.special(0x13, &[]);
                    self.text.push(&instr, &[]);
                    self.text.fields.push((self.text.cp(), [0x14, 0xFF]));
                    self.text.special(0x14, &[]);
                    for (level, text, _) in super::toc_entries(self.doc, *levels, label) {
                        let p = Paragraph { style: if level <= 1 { "toc1".into() } else { "toc2".into() }, indent_left: f32::from(level.saturating_sub(1)) * 12.0, inlines: vec![Inline::text(&text)], ..Default::default() };
                        let pap = self.pap(&p, in_table, 0.0);
                        self.text.push(&text, &[]);
                        self.text.end_para(13, istd_of(&p.style), pap);
                    }
                    self.text.fields.push((self.text.cp(), [0x15, 0x80]));
                    self.text.special(0x15, &[]);
                    self.text.end_para(13, 0, if in_table { self.pap(&Paragraph::default(), true, 0.0) } else { Vec::new() });
                    if last {
                        self.text.end_para(7, 0, self.pap(&Paragraph::default(), true, 0.0));
                    }
                }
            }
        }
        if cell_end && count == 0 {
            let pap = self.pap(&Paragraph::default(), true, 0.0);
            self.text.end_para(7, 0, pap);
        }
    }

    fn paragraph(&mut self, p: &Paragraph, in_table: bool, cell_end: bool, counter: &mut ListCounter) {
        let n = counter.next(p.list.as_ref());
        let mut list_indent = 0.0;
        if let Some(list) = &p.list {
            list_indent = 18.0 * (f32::from(list.level) + 1.0);
            let marker = match list.checked {
                Some(true) => "☑".to_string(),
                Some(false) => "☐".to_string(),
                None => util::list_marker(&list.format, list.ordered, n),
            };
            let chp = p.inlines.iter().find_map(|i| if let Inline::Text(r) = i { Some(r.marks.clone()) } else { None }).unwrap_or_default();
            let chp = self.chp(&Marks { link: String::new(), comment: String::new(), ins: None, del: None, ..chp });
            self.text.push(&format!("{marker}\t"), &chp);
        }
        if p.drop_cap > 0 {
            // Kept as a larger first letter (the frame does not come along).
        }
        for inline in &p.inlines {
            self.inline(inline);
        }
        let pap = self.pap(p, in_table, list_indent);
        self.text.end_para(if cell_end { 7 } else { 13 }, istd_of(&p.style), pap);
    }

    /// The text of a comment ends: its reference mark goes after it.
    fn close_annotation(&mut self) {
        if let Some((id, start)) = self.open_annotation.take() {
            let cp = self.text.cp();
            self.text.special(5, &[]);
            self.annotations.push((start, cp, id));
        }
    }

    fn inline(&mut self, inline: &Inline) {
        if self.in_main {
            let comment = match inline {
                Inline::Text(run) if self.doc.comments.iter().any(|c| c.id == run.marks.comment) => run.marks.comment.as_str(),
                _ => "",
            };
            if self.open_annotation.as_ref().map(|(id, _)| id.as_str()).unwrap_or("") != comment {
                self.close_annotation();
                if !comment.is_empty() {
                    self.open_annotation = Some((comment.to_string(), self.text.cp()));
                }
            }
        }
        match inline {
            Inline::Text(run) => {
                let chp = self.chp(&run.marks);
                if run.marks.link.is_empty() {
                    self.text.push(&run.text.replace('\n', "\u{b}"), &chp);
                } else {
                    let target = if let Some(anchor) = run.marks.link.strip_prefix('#') { format!(r#" HYPERLINK \l "{anchor}" "#) } else { format!(r#" HYPERLINK "{}" "#, run.marks.link.replace('"', "")) };
                    self.field(88, &target, &run.text, &chp);
                }
            }
            Inline::Break => self.text.push("\u{b}", &[]),
            Inline::Tab => self.text.push("\t", &[]),
            Inline::Note { id, endnote } => {
                let cp = self.text.cp();
                let mut g = Grp::new();
                g.b(sprm::C_ISS, 1);
                self.text.special(2, &g.0);
                if *endnote {
                    self.endnote_refs.push((cp, id.clone()));
                } else {
                    self.footnote_refs.push((cp, id.clone()));
                }
            }
            Inline::Field { field } => {
                if let Some((flt, instr, result)) = field_code(field, self.doc) {
                    self.field(flt, &instr, &result, &[]);
                }
            }
            Inline::Image(image) => self.picture(image),
            Inline::Equation { tex, .. } => self.text.push(tex, &[]),
            Inline::Shape(shape) => {
                if !shape.text.is_empty() {
                    self.text.push(&shape.text, &[]);
                }
            }
        }
    }

    fn field(&mut self, flt: u8, instr: &str, result: &str, chp: &[u8]) {
        let cp = self.text.cp();
        self.text.fields.push((cp, [0x13, flt]));
        self.text.special(0x13, &[]);
        // A field inside the instruction (between \u{2} and \u{3}): a merge field, without a result.
        let mut rest = instr;
        while let Some((before, after)) = rest.split_once('\u{2}') {
            self.text.push(before, &[]);
            let (inner, tail) = after.split_once('\u{3}').unwrap_or((after, ""));
            self.text.fields.push((self.text.cp(), [0x13, 59]));
            self.text.special(0x13, &[]);
            self.text.push(inner, &[]);
            self.text.fields.push((self.text.cp(), [0x15, 0]));
            self.text.special(0x15, &[]);
            rest = tail;
        }
        self.text.push(rest, &[]);
        if !result.is_empty() {
            self.text.fields.push((self.text.cp(), [0x14, 0xFF]));
            self.text.special(0x14, &[]);
            self.text.push(result, chp);
        }
        self.text.fields.push((self.text.cp(), [0x15, if result.is_empty() { 0 } else { 0x80 }]));
        self.text.special(0x15, &[]);
    }

    fn picture(&mut self, image: &Image) {
        let Some((mime, bytes)) = util::parse_data_url(&image.src) else { return };
        let blip_type: u16 = match mime.as_str() {
            "image/png" => 6,
            "image/jpeg" => 5,
            _ => {
                if !image.alt.is_empty() {
                    self.text.push(&image.alt, &[]);
                }
                return;
            }
        };
        let (pw, ph) = util::image_size(&bytes).map(|(w, h)| (w as f32 * 0.75, h as f32 * 0.75)).unwrap_or((144.0, 108.0));
        let (w, h) = match (image.width > 0.0, image.height > 0.0) {
            (true, true) => (image.width, image.height),
            (true, false) => (image.width, image.width * ph / pw.max(1.0)),
            (false, true) => (image.height * pw / ph.max(1.0), image.height),
            _ => (pw, ph),
        };
        // The drawing records: a shape container (shape, properties naming blip 1), then the blip entry.
        let record = |ver_inst: u16, kind: u16, body: &[u8]| {
            let mut r = Vec::with_capacity(body.len() + 8);
            r.extend(ver_inst.to_le_bytes());
            r.extend(kind.to_le_bytes());
            r.extend((body.len() as u32).to_le_bytes());
            r.extend(body);
            r
        };
        self.blip_id += 1;
        let mut uid = [0u8; 16];
        for (i, b) in bytes.iter().take(4096).enumerate() {
            uid[i % 16] = uid[i % 16].wrapping_mul(31).wrapping_add(*b);
        }
        let mut fsp = Vec::new();
        fsp.extend((0x400 + self.blip_id).to_le_bytes());
        fsp.extend(0x0A00u32.to_le_bytes());
        let mut opt = Vec::new();
        opt.extend(0x4104u16.to_le_bytes());
        opt.extend(1u32.to_le_bytes());
        let mut sp = record(0x0002 | (75 << 4), 0xF00A, &fsp);
        sp.extend(record(0x0003 | (1 << 4), 0xF00B, &opt));
        let container = record(0x000F, 0xF004, &sp);
        let mut blip_body = uid.to_vec();
        blip_body.push(0xFF);
        blip_body.extend(&bytes);
        let blip = record(if blip_type == 6 { 0x6E0 << 4 } else { 0x46A << 4 }, if blip_type == 6 { 0xF01E } else { 0xF01D }, &blip_body);
        let mut bse = vec![blip_type as u8, blip_type as u8];
        bse.extend(uid);
        bse.extend(0x00FFu16.to_le_bytes());
        bse.extend((blip.len() as u32).to_le_bytes());
        bse.extend(1u32.to_le_bytes());
        bse.extend(0u32.to_le_bytes());
        bse.extend([0, 0, 0, 0]);
        bse.extend(&blip);
        let bse = record(0x0002 | (blip_type << 4), 0xF007, &bse);
        // The picture header (PICF).
        let mut picf = Vec::new();
        let total = 68 + container.len() + bse.len();
        picf.extend((total as u32).to_le_bytes());
        picf.extend(0x44u16.to_le_bytes());
        picf.extend(0x64i16.to_le_bytes()); // mm: a shape
        picf.extend([0u8; 6]);
        picf.extend([0u8; 14]);
        picf.extend(twips(w).to_le_bytes());
        picf.extend(twips(h).to_le_bytes());
        picf.extend(1000u16.to_le_bytes());
        picf.extend(1000u16.to_le_bytes());
        picf.extend([0u8; 8]);
        picf.extend([0u8; 2]);
        picf.extend([0u8; 16]);
        picf.extend([0u8; 4]);
        picf.extend(0u16.to_le_bytes());
        debug_assert_eq!(picf.len(), 68);
        let offset = self.data.len() as u32;
        self.data.extend(picf);
        self.data.extend(container);
        self.data.extend(bse);
        let mut g = Grp::new();
        g.d(sprm::C_PIC_LOCATION, offset).b(sprm::C_FDATA, 0);
        self.text.special(1, &g.0);
    }

    fn table(&mut self, t: &Table) {
        let grid = t.grid();
        let columns = grid.first().map(Vec::len).unwrap_or(0).max(1);
        let total = 450.0;
        let widths: Vec<f32> = if t.widths.len() == columns { t.widths.clone() } else { vec![total / columns as f32; columns] };
        let borders = t.borders.as_str();
        for (r, row) in t.rows.iter().enumerate() {
            // Each slot of the grid: a cell that starts there, or a cell covered from above (a vertical merge).
            let mut cells: Vec<(f32, u16, Option<&Cell>)> = Vec::new();
            let mut column = 0;
            let mut starts = row.cells.iter();
            let slots = grid.get(r).cloned().unwrap_or_default();
            while column < columns {
                match slots.get(column).copied().flatten() {
                    Some(cell) => {
                        let _ = starts.next();
                        let span = (cell.colspan.max(1) as usize).min(columns - column);
                        let w: f32 = widths[column..column + span].iter().sum();
                        let restart = if cell.rowspan > 1 { 0x40 } else { 0 };
                        cells.push((w, restart, Some(cell)));
                        column += span;
                    }
                    None => {
                        // Covered: by a cell above (vertical) or to the left (already counted in its width).
                        let above = (0..r).rev().find_map(|rr| grid[rr].get(column).copied().flatten().map(|c| (rr, c)));
                        let from_left = (0..column).rev().find_map(|cc| slots.get(cc).copied().flatten().map(|c| (cc, c)));
                        let covered_left = from_left.is_some_and(|(cc, c)| cc + c.colspan.max(1) as usize > column);
                        if covered_left {
                            column += 1;
                            continue;
                        }
                        let span = above.map(|(_, c)| c.colspan.max(1) as usize).unwrap_or(1).min(columns - column);
                        let w: f32 = widths[column..column + span].iter().sum();
                        cells.push((w, 0x20, None));
                        column += span;
                    }
                }
            }
            for (_, _, cell) in &cells {
                match cell {
                    Some(cell) => self.blocks(&cell.blocks, true, true),
                    None => self.blocks(&[], true, true),
                }
            }
            // The row's mark with its definition.
            let mut def = Vec::new();
            def.push(cells.len() as u8);
            let mut x = 0i16;
            def.extend(x.to_le_bytes());
            for (w, ..) in &cells {
                x = x.saturating_add(twips(*w));
                def.extend(x.to_le_bytes());
            }
            for (w, merge, cell) in &cells {
                let valign: u16 = match cell.map(|c| c.valign.as_str()).unwrap_or("") {
                    "middle" => 1,
                    "bottom" => 2,
                    _ => 0,
                };
                def.extend((merge | (valign << 7)).to_le_bytes());
                def.extend((twips(*w) as u16).to_le_bytes());
                let edge = |on: bool| if on { brc80("0.5pt solid #000000") } else { 0 };
                let (top, left, bottom, right) = match borders {
                    "none" => (false, false, false, false),
                    "horizontal" => (true, false, true, false),
                    _ => (true, true, true, true),
                };
                for on in [top, left, bottom, right] {
                    def.extend(edge(on).to_le_bytes());
                }
            }
            let mut g = Grp::new();
            g.b(sprm::P_FIN_TABLE, 1).b(sprm::P_FTTP, 1).d(sprm::P_ITAP, 1);
            g.w(sprm::T_DXA_GAP_HALF, 108);
            if r < t.header_rows as usize {
                g.b(sprm::T_TABLE_HEADER, 1);
            }
            if row.height > 0.0 {
                g.w(sprm::T_DYA_ROW_HEIGHT, twips(row.height) as u16);
            }
            let jc: u16 = match t.align.as_str() {
                "center" => 1,
                "right" => 2,
                _ => 0,
            };
            if jc != 0 {
                g.w(sprm::T_JC80, jc);
            }
            // The table's own borders: top, left, bottom, right, inside horizontal, inside vertical.
            let outer = |on: bool| if on { brc80("0.5pt solid #000000") } else { 0 };
            let table_borders: [bool; 6] = match borders {
                "none" => [false; 6],
                "horizontal" => [true, false, true, false, true, false],
                _ => [true; 6],
            };
            g.0.extend(sprm::T_TABLE_BORDERS80.to_le_bytes());
            g.0.push(24);
            for on in table_borders {
                g.0.extend(outer(on).to_le_bytes());
            }
            g.0.extend(sprm::T_DEF_TABLE.to_le_bytes());
            g.0.extend(((def.len() + 1) as u16).to_le_bytes());
            g.0.extend(def);
            // Cell shading: one Shd80 per cell.
            if cells.iter().any(|(_, _, c)| c.is_some_and(|c| !c.shading.is_empty())) {
                let shd: Vec<u8> = cells.iter().flat_map(|(_, _, c)| (c.map(|c| u16::from(nearest_ico(&c.shading)) | if c.shading.is_empty() { 0 } else { 1 << 10 }).unwrap_or(0)).to_le_bytes()).collect();
                g.0.extend(sprm::T_DEF_TABLE_SHD80.to_le_bytes());
                g.0.push(shd.len() as u8);
                g.0.extend(shd);
            }
            self.text.end_para(7, 0, g.0);
        }
        if !t.caption.is_empty() {
            let p = Paragraph { style: "caption".into(), inlines: vec![Inline::text(&t.caption)], ..Default::default() };
            let mut c = ListCounter::default();
            self.paragraph(&p, false, false, &mut c);
        }
    }

    /// A story of its own (a note, a header): its blocks, ending with a paragraph mark.
    fn story(&mut self, blocks: &[Block]) {
        if blocks.is_empty() {
            self.text.end_para(13, 0, Vec::new());
        } else {
            self.blocks(blocks, false, false);
        }
    }
}

fn sepx(page: &PageSetup, doc: &Document, section_index: usize) -> Vec<u8> {
    let mut g = Grp::new();
    g.b(sprm::S_BKC, 2);
    g.w(sprm::S_XA_PAGE, mm_twips(page.width)).w(sprm::S_YA_PAGE, mm_twips(page.height));
    if page.landscape() {
        g.b(sprm::S_BORIENTATION, 2);
    }
    if page.vertical {
        g.w(sprm::S_TEXT_FLOW, 1);
    }
    g.w(sprm::S_DXA_LEFT, mm_twips(page.margin_left)).w(sprm::S_DXA_RIGHT, mm_twips(page.margin_right));
    g.w(sprm::S_DYA_TOP, mm_twips(page.margin_top)).w(sprm::S_DYA_BOTTOM, mm_twips(page.margin_bottom));
    g.w(sprm::S_DYA_HDR_TOP, mm_twips(page.header_distance)).w(sprm::S_DYA_HDR_BOTTOM, mm_twips(page.footer_distance));
    if page.columns > 1 {
        g.w(sprm::S_CCOLUMNS, u16::from(page.columns) - 1).w(sprm::S_DXA_COLUMNS, mm_twips(page.column_gap));
        if page.column_line {
            g.b(sprm::S_L_BETWEEN, 1);
        }
    }
    if section_index == 0 && page.start_number > 1 {
        g.b(sprm::S_FPGN_RESTART, 1).w(sprm::S_PGN_START97, page.start_number.min(32767) as u16);
    }
    if doc.different_first {
        g.b(sprm::S_FTITLE_PAGE, 1);
    }
    g.0
}

/// The style sheet: the built-in styles with the document's font and size, and the changed styles' looks.
fn stylesheet(doc: &Document, w: &mut Writer) -> Vec<u8> {
    let body_font = if doc.look.font.is_empty() { "Calibri".to_string() } else { doc.look.font.clone() };
    let body_font = w.font(&body_font);
    let size = if doc.look.font_size > 0.0 { doc.look.font_size } else { 11.0 };
    let cstd = 24u16;
    let mut out = Vec::new();
    let mut stshi = Vec::new();
    stshi.extend(cstd.to_le_bytes());
    stshi.extend(10u16.to_le_bytes()); // cbSTDBaseInFile
    stshi.extend(1u16.to_le_bytes()); // fStdStylenamesWritten
    stshi.extend(0x5Bu16.to_le_bytes()); // stiMaxWhenSaved
    stshi.extend(15u16.to_le_bytes()); // istdMaxFixedWhenSaved
    stshi.extend(0u16.to_le_bytes()); // nVerBuiltInNamesWhenSaved
    for _ in 0..3 {
        stshi.extend(body_font.to_le_bytes());
    }
    stshi.extend(body_font.to_le_bytes()); // ftcBi
    out.extend((stshi.len() as u16).to_le_bytes());
    out.extend(stshi);
    let look = |id: &str| -> (f32, bool, bool, f32, f32) {
        // size, bold, italic, space before, space after
        match id {
            "h1" => (16.0, true, false, 12.0, 0.0),
            "h2" => (13.0, true, false, 2.0, 0.0),
            "h3" => (12.0, true, false, 2.0, 0.0),
            "h4" | "h5" | "h6" => (size, true, true, 2.0, 0.0),
            "title" => (28.0, false, false, 0.0, 0.0),
            "subtitle" => (15.0, false, true, 0.0, 8.0),
            "quote" | "intense" => (size, false, true, 10.0, 8.0),
            "caption" => (9.0, false, true, 0.0, 10.0),
            "nospacing" => (size, false, false, 0.0, 0.0),
            _ => (size, false, false, 0.0, 8.0),
        }
    };
    for istd in 0..cstd {
        let entry = STYLES.iter().find(|(_, i, ..)| *i == istd).copied();
        let (id, sti, name, kind) = match (istd, entry) {
            (_, Some((id, _, sti, name))) => (id, sti, name, 1u16),
            (10, None) => ("", 65, "Default Paragraph Font", 2),
            _ => {
                out.extend(0u16.to_le_bytes());
                continue;
            }
        };
        let mut std = Vec::new();
        let base: u16 = if istd == 0 || kind == 2 { 0x0FFF } else { 0 };
        std.extend((sti & 0x0FFF).to_le_bytes());
        std.extend((kind | (base << 4)).to_le_bytes());
        let cupx: u16 = if kind == 1 { 2 } else { 1 };
        std.extend((cupx | (if kind == 1 { istd } else { 10 } << 4)).to_le_bytes());
        std.extend(0u16.to_le_bytes()); // bchUpe
        std.extend(0u16.to_le_bytes()); // grfstd
        let name16: Vec<u16> = name.encode_utf16().collect();
        std.extend((name16.len() as u16).to_le_bytes());
        for u in &name16 {
            std.extend(u.to_le_bytes());
        }
        std.extend(0u16.to_le_bytes());
        let pad = |v: &mut Vec<u8>| {
            if v.len() % 2 == 1 {
                v.push(0);
            }
        };
        if kind == 1 {
            let (sz, bold, italic, before, after) = look(id);
            let spec = doc.styles.iter().find(|s| s.id == id);
            let mut pap = Grp::new();
            let b = spec.and_then(|s| s.space_before).unwrap_or(before);
            let a = spec.and_then(|s| s.space_after).unwrap_or(after);
            if b > 0.0 {
                pap.w(sprm::P_DYA_BEFORE, twips(b) as u16);
            }
            pap.w(sprm::P_DYA_AFTER, twips(a) as u16);
            if let Some(level) = id.strip_prefix('h').and_then(|l| l.parse::<u8>().ok()) {
                pap.b(sprm::P_OUT_LVL, level - 1).b(sprm::P_FKEEP_FOLLOW, 1);
            }
            if let Some(align) = spec.map(|s| s.align.as_str()).filter(|a| !a.is_empty()) {
                pap.b(sprm::P_JC80, match align { "center" => 1, "right" => 2, "justify" => 3, _ => 0 });
            }
            let mut upx = istd.to_le_bytes().to_vec();
            upx.extend(pap.0);
            std.extend((upx.len() as u16).to_le_bytes());
            std.extend(upx);
            pad(&mut std);
            let mut chp = Grp::new();
            let sz = spec.map(|s| s.size).filter(|s| *s > 0.0).unwrap_or(sz);
            chp.w(sprm::C_HPS, (sz * 2.0).round() as u16);
            if spec.and_then(|s| s.bold).unwrap_or(bold) {
                chp.b(sprm::C_FBOLD, 1);
            }
            if spec.and_then(|s| s.italic).unwrap_or(italic) {
                chp.b(sprm::C_FITALIC, 1);
            }
            let font = spec.map(|s| s.font.clone()).filter(|f| !f.is_empty());
            let f = match font {
                Some(f) => w.font(&f),
                None if id == "code" => w.font("Consolas"),
                None => body_font,
            };
            chp.w(sprm::C_RGFTC0, f).w(sprm::C_RGFTC1, f).w(sprm::C_RGFTC2, f);
            if let Some(color) = spec.map(|s| s.color.as_str()).filter(|c| !c.is_empty()) {
                if let Some((r, g, b)) = util::rgb(color) {
                    chp.d(sprm::C_CV, u32::from(r) | (u32::from(g) << 8) | (u32::from(b) << 16));
                }
            }
            std.extend((chp.0.len() as u16).to_le_bytes());
            std.extend(chp.0);
            pad(&mut std);
        } else {
            std.extend(0u16.to_le_bytes());
        }
        out.extend((std.len() as u16).to_le_bytes());
        out.extend(std);
    }
    out
}

fn sttbf_ffn(fonts: &[String]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend((fonts.len() as u16).to_le_bytes());
    out.extend(0u16.to_le_bytes());
    for name in fonts {
        let mut ffn = Vec::new();
        let east = util::east_asian_font(name) || name.chars().any(|c| !c.is_ascii());
        ffn.push(0x04 | (2 << 4)); // TrueType, swiss
        ffn.extend(400i16.to_le_bytes());
        ffn.push(if east { 129 } else { 0 });
        ffn.push(0);
        ffn.extend([0u8; 10]);
        ffn.extend([0u8; 24]);
        for u in name.encode_utf16() {
            ffn.extend(u.to_le_bytes());
        }
        ffn.extend(0u16.to_le_bytes());
        out.push(ffn.len() as u8);
        out.extend(ffn);
    }
    out
}

/// Character or paragraph property pages (FKPs) for runs given as (fc start, fc end, data).
fn fkps(runs: &[(u32, u32, Vec<u8>)], paragraph: bool, first_page: u32) -> (Vec<u8>, Vec<(u32, u32)>) {
    let mut pages = Vec::new();
    let mut bte = Vec::new();
    let mut i = 0;
    while i < runs.len() {
        let mut page = vec![0u8; 512];
        let mut n = 0;
        let mut top = 511usize; // props are placed downward from here
        let mut offsets: Vec<u8> = Vec::new();
        while i + n < runs.len() {
            let data = &runs[i + n].2;
            // A paragraph's props: cb, then istd + grpprl (an even-length one has a zero byte first).
            let size = if paragraph { if data.len() % 2 == 1 { 1 + data.len() } else { 2 + data.len() } } else if data.is_empty() { 0 } else { 1 + data.len() };
            let header = 4 * (n + 2) + if paragraph { 13 * (n + 1) } else { n + 1 };
            let mut place = top.saturating_sub(size);
            place -= place % 2;
            if size > 0 && place < header {
                break;
            }
            if size == 0 && header > top {
                break;
            }
            if size > 0 {
                if paragraph {
                    if data.len() % 2 == 1 {
                        page[place] = data.len().div_ceil(2) as u8;
                        page[place + 1..place + 1 + data.len()].copy_from_slice(data);
                    } else {
                        page[place] = 0;
                        page[place + 1] = (data.len() / 2) as u8;
                        page[place + 2..place + 2 + data.len()].copy_from_slice(data);
                    }
                } else {
                    page[place] = data.len() as u8;
                    page[place + 1..place + 1 + data.len()].copy_from_slice(data);
                }
                top = place;
                offsets.push((place / 2) as u8);
            } else {
                offsets.push(0);
            }
            n += 1;
        }
        if n == 0 {
            // One run too big for a page: written without props.
            offsets.push(0);
            n = 1;
        }
        for k in 0..n {
            page[k * 4..k * 4 + 4].copy_from_slice(&runs[i + k].0.to_le_bytes());
        }
        page[n * 4..n * 4 + 4].copy_from_slice(&runs[i + n - 1].1.to_le_bytes());
        let base = 4 * (n + 1);
        for (k, off) in offsets.iter().enumerate() {
            if paragraph {
                page[base + k * 13] = *off;
            } else {
                page[base + k] = *off;
            }
        }
        page[511] = n as u8;
        bte.push((runs[i].0, first_page + pages.len() as u32 / 512));
        pages.extend(page);
        i += n;
    }
    let end = runs.last().map(|r| r.1).unwrap_or(0);
    bte.push((end, 0));
    (pages, bte)
}

fn plc_bte(bte: &[(u32, u32)]) -> Vec<u8> {
    let mut out = Vec::new();
    for (fc, _) in bte {
        out.extend(fc.to_le_bytes());
    }
    for (_, pn) in &bte[..bte.len() - 1] {
        out.extend(pn.to_le_bytes());
    }
    out
}

fn summary_information(doc: &Document) -> Vec<u8> {
    let props: Vec<(u32, &str)> = [(2, doc.meta.title.as_str()), (3, doc.meta.subject.as_str()), (4, doc.meta.author.as_str()), (5, doc.meta.keywords.as_str()), (6, doc.meta.description.as_str())].into_iter().filter(|(_, v)| !v.is_empty()).collect();
    let mut values: Vec<(u32, Vec<u8>)> = vec![(1, {
        let mut v = 2u32.to_le_bytes().to_vec();
        v.extend(65001u16.to_le_bytes());
        v.extend([0, 0]);
        v
    })];
    for (id, text) in props {
        let mut bytes = text.as_bytes().to_vec();
        bytes.push(0);
        while bytes.len() % 4 != 0 {
            bytes.push(0);
        }
        let mut v = 30u32.to_le_bytes().to_vec();
        v.extend(((text.len() + 1) as u32).to_le_bytes());
        v.extend(bytes);
        values.push((id, v));
    }
    let mut section = Vec::new();
    let header_len = 8 + 8 * values.len();
    let mut offset = header_len;
    let mut table = Vec::new();
    let mut body: Vec<u8> = Vec::new();
    for (id, v) in &values {
        table.extend(id.to_le_bytes());
        table.extend((offset as u32).to_le_bytes());
        offset += v.len();
        body.extend(v);
    }
    section.extend((offset as u32).to_le_bytes());
    section.extend((values.len() as u32).to_le_bytes());
    section.extend(table);
    section.extend(body);
    let mut out = Vec::new();
    out.extend(0xFFFEu16.to_le_bytes());
    out.extend(0u16.to_le_bytes());
    out.extend(0x0002_0006u32.to_le_bytes());
    out.extend([0u8; 16]);
    out.extend(1u32.to_le_bytes());
    out.extend([0xE0, 0x85, 0x9F, 0xF2, 0xF9, 0x4F, 0x68, 0x10, 0xAB, 0x91, 0x08, 0x00, 0x2B, 0x27, 0xB3, 0xD9]);
    out.extend(48u32.to_le_bytes());
    out.extend(section);
    out
}

/// The note stories and their references: (references PLC, text PLC) for footnotes or endnotes.
fn note_plcs(refs: &[(usize, String)], starts: &[usize], story_end: usize, main_end: usize) -> (Vec<u8>, Vec<u8>) {
    let mut r = Vec::new();
    for (cp, _) in refs {
        r.extend((*cp as u32).to_le_bytes());
    }
    r.extend((main_end as u32).to_le_bytes());
    for _ in refs {
        r.extend(1i16.to_le_bytes());
    }
    let mut t = Vec::new();
    for s in starts {
        t.extend((*s as u32).to_le_bytes());
    }
    t.extend(((story_end).saturating_sub(1) as u32).to_le_bytes());
    t.extend((story_end as u32).to_le_bytes());
    (r, t)
}

pub fn write(doc: &Document) -> util::Result<Vec<u8>> {
    let mut w = Writer {
        doc,
        text: Text::default(),
        fonts: vec!["Times New Roman".into(), "Symbol".into(), "Arial".into()],
        data: Vec::new(),
        footnote_refs: Vec::new(),
        endnote_refs: Vec::new(),
        sections: Vec::new(),
        blip_id: 0,
        authors: Vec::new(),
        annotations: Vec::new(),
        open_annotation: None,
        in_main: true,
    };
    // The Data stream starts with a few bytes so no picture sits at offset 0.
    w.data.extend([0u8; 8]);
    w.blocks(&doc.blocks, false, false);
    w.close_annotation();
    w.in_main = false;
    if !matches!(w.text.paras.last(), Some((end, ..)) if *end == w.text.cp()) || w.text.cp() == 0 {
        w.text.end_para(13, 0, Vec::new());
    }
    let ccp_text = w.text.cp();
    w.sections.retain(|(cp, _)| *cp < ccp_text);
    w.sections.push((ccp_text, doc.page.clone()));

    // Footnotes: each starts with its reference mark.
    let note_story = |w: &mut Writer, refs: &[(usize, String)], notes: &[Note]| -> Vec<usize> {
        let mut starts = Vec::new();
        let base = w.text.cp();
        for (_, id) in refs {
            starts.push(w.text.cp() - base);
            let mut g = Grp::new();
            g.b(sprm::C_ISS, 1);
            w.text.special(2, &g.0);
            w.text.push(" ", &[]);
            let blocks = notes.iter().find(|n| &n.id == id).map(|n| n.blocks.clone()).unwrap_or_default();
            w.story(&blocks);
        }
        starts
    };
    let footnote_refs = w.footnote_refs.clone();
    let fn_start = w.text.cp();
    let fn_starts = note_story(&mut w, &footnote_refs, &doc.footnotes);
    if !footnote_refs.is_empty() {
        w.text.end_para(13, 0, Vec::new());
    }
    let ccp_ftn = w.text.cp() - fn_start;

    // Headers and footers: the six separator stories, then the section's six stories.
    let hdd_start = w.text.cp();
    let mut hdd_cps: Vec<usize> = vec![0; 6];
    let has_headers = [&doc.header, &doc.footer, &doc.first_header, &doc.first_footer, &doc.even_header, &doc.even_footer].iter().any(|b| !b.is_empty());
    if has_headers {
        let stories: [&Vec<Block>; 6] = [&doc.even_header, &doc.header, &doc.even_footer, &doc.footer, &doc.first_header, &doc.first_footer];
        for (i, blocks) in stories.iter().enumerate() {
            hdd_cps.push(w.text.cp() - hdd_start);
            let used = !blocks.is_empty() && (i % 2 == 1 || (i < 4 && doc.different_odd_even) || (i >= 4 && doc.different_first));
            if used {
                w.story(blocks);
            }
        }
        // Later sections: empty stories, which carry the first section's on.
        for _ in 1..w.sections.len() {
            for _ in 0..6 {
                hdd_cps.push(w.text.cp() - hdd_start);
            }
        }
        hdd_cps.push(w.text.cp() - hdd_start);
        w.text.end_para(13, 0, Vec::new());
        hdd_cps.push(w.text.cp() - hdd_start);
    }
    let ccp_hdd = w.text.cp() - hdd_start;

    // Comments: each story starts with its reference mark, then the comment and its replies.
    let annotations = w.annotations.clone();
    let atn_start = w.text.cp();
    let mut atn_starts = Vec::new();
    let mut atn_owners: Vec<String> = Vec::new();
    let mut atn_refs = Vec::new();
    for (_, _, id) in &annotations {
        let Some(c) = doc.comments.iter().find(|c| &c.id == id) else { continue };
        atn_starts.push(w.text.cp() - atn_start);
        let owner = if c.author.is_empty() { "Author".to_string() } else { c.author.clone() };
        let ibst = atn_owners.iter().position(|a| *a == owner).unwrap_or_else(|| {
            atn_owners.push(owner.clone());
            atn_owners.len() - 1
        });
        atn_refs.push((ibst, owner));
        w.text.special(5, &[]);
        let mut blocks: Vec<Block> = c.text.split('\n').map(|line| Block::para("p", line)).collect();
        for r in &c.replies {
            blocks.push(Block::para("p", &format!("{}: {}", if r.author.is_empty() { "—" } else { r.author.as_str() }, r.text)));
        }
        w.story(&blocks);
    }
    if !annotations.is_empty() {
        w.text.end_para(13, 0, Vec::new());
    }
    let ccp_atn = w.text.cp() - atn_start;

    let endnote_refs = w.endnote_refs.clone();
    let en_start = w.text.cp();
    let en_starts = note_story(&mut w, &endnote_refs, &doc.endnotes);
    if !endnote_refs.is_empty() {
        w.text.end_para(13, 0, Vec::new());
    }
    let ccp_edn = w.text.cp() - en_start;
    if ccp_ftn + ccp_hdd + ccp_atn + ccp_edn > 0 {
        w.text.end_para(13, 0, Vec::new());
    }
    let total_cp = w.text.cp();

    // The WordDocument stream: FIB, text, then the property pages (each 512-byte aligned), SEPXs.
    const FIB_LEN: usize = 0x384;
    let text_fc = 0x400u32;
    let mut word = vec![0u8; text_fc as usize];
    for u in &w.text.chars {
        word.extend(u.to_le_bytes());
    }
    let fc = |cp: usize| text_fc + 2 * cp as u32;
    while word.len() % 512 != 0 {
        word.push(0);
    }
    // Character runs, contiguous.
    let mut chp_runs: Vec<(u32, u32, Vec<u8>)> = Vec::new();
    let runs = &w.text.runs;
    for (k, (start, grp)) in runs.iter().enumerate() {
        let end = runs.get(k + 1).map(|r| r.0).unwrap_or(total_cp);
        if end > *start {
            chp_runs.push((fc(*start), fc(end), grp.clone()));
        }
    }
    if chp_runs.is_empty() || chp_runs[0].0 != text_fc {
        chp_runs.insert(0, (text_fc, chp_runs.first().map(|r| r.0).unwrap_or(fc(total_cp)), Vec::new()));
    }
    let mut pap_runs: Vec<(u32, u32, Vec<u8>)> = Vec::new();
    let mut start = 0;
    for (end, istd, grp) in &w.text.paras {
        let mut data = istd.to_le_bytes().to_vec();
        data.extend(grp);
        pap_runs.push((fc(start), fc(*end), data));
        start = *end;
    }
    if start < total_cp {
        pap_runs.push((fc(start), fc(total_cp), vec![0, 0]));
    }
    let (chp_pages, chp_bte) = fkps(&chp_runs, false, word.len() as u32 / 512);
    word.extend(chp_pages);
    let (pap_pages, pap_bte) = fkps(&pap_runs, true, word.len() as u32 / 512);
    word.extend(pap_pages);
    // Section properties.
    let mut sed = Vec::new();
    let mut sed_cps = vec![0u32];
    let mut sed_entries = Vec::new();
    for (i, (cp, page)) in w.sections.iter().enumerate() {
        let grp = sepx(page, doc, i);
        let at = word.len() as u32;
        word.extend((grp.len() as u16).to_le_bytes());
        word.extend(grp);
        if word.len() % 2 == 1 {
            word.push(0);
        }
        sed_cps.push(*cp as u32);
        let mut e = Vec::new();
        e.extend(0i16.to_le_bytes());
        e.extend(at.to_le_bytes());
        e.extend(0i16.to_le_bytes());
        e.extend((-1i32).to_le_bytes());
        sed_entries.push(e);
    }
    for cp in &sed_cps {
        sed.extend(cp.to_le_bytes());
    }
    for e in sed_entries {
        sed.extend(e);
    }

    // The table stream.
    let mut table: Vec<u8> = Vec::new();
    let mut fclcb: HashMap<usize, (u32, u32)> = HashMap::new();
    let mut put = |table: &mut Vec<u8>, index: usize, data: &[u8]| {
        if data.is_empty() {
            return;
        }
        fclcb.insert(index, (table.len() as u32, data.len() as u32));
        table.extend(data);
    };
    let stsh = stylesheet(doc, &mut w);
    put(&mut table, 1, &stsh);
    if !footnote_refs.is_empty() {
        let (r, t) = note_plcs(&footnote_refs, &fn_starts, ccp_ftn, ccp_text);
        put(&mut table, 2, &r);
        put(&mut table, 3, &t);
    }
    put(&mut table, 6, &sed);
    if has_headers {
        let plc: Vec<u8> = hdd_cps.iter().flat_map(|cp| (*cp as u32).to_le_bytes()).collect();
        put(&mut table, 11, &plc);
    }
    put(&mut table, 12, &plc_bte(&chp_bte));
    put(&mut table, 13, &plc_bte(&pap_bte));
    put(&mut table, 15, &sttbf_ffn(&w.fonts));
    if !w.text.fields.is_empty() {
        // Fields of the main text only (those in notes and headers are kept as text).
        let mut plc = Vec::new();
        let main: Vec<&(usize, [u8; 2])> = w.text.fields.iter().filter(|(cp, _)| *cp < ccp_text).collect();
        if !main.is_empty() {
            for (cp, _) in &main {
                plc.extend((*cp as u32).to_le_bytes());
            }
            plc.extend((ccp_text as u32).to_le_bytes());
            for (_, fld) in &main {
                plc.extend(fld);
            }
            put(&mut table, 16, &plc);
        }
    }
    // Document properties: the default tab stop and the facing-page flags.
    let mut dop = vec![0u8; 544];
    dop[10..12].copy_from_slice(&720u16.to_le_bytes());
    if doc.different_odd_even {
        dop[0] |= 0x01;
    }
    put(&mut table, 31, &dop);
    let mut clx = vec![0x02u8];
    let mut pcdt = Vec::new();
    pcdt.extend(0u32.to_le_bytes());
    pcdt.extend((total_cp as u32).to_le_bytes());
    pcdt.extend(0u16.to_le_bytes());
    pcdt.extend(text_fc.to_le_bytes());
    pcdt.extend(0u16.to_le_bytes());
    clx.extend((pcdt.len() as u32).to_le_bytes());
    clx.extend(pcdt);
    put(&mut table, 33, &clx);
    if !w.authors.is_empty() {
        // An extended string table: 0xFFFF, count, extra bytes per string (0), then each string.
        let mut sttb = Vec::new();
        sttb.extend(0xFFFFu16.to_le_bytes());
        sttb.extend((w.authors.len() as u16).to_le_bytes());
        sttb.extend(0u16.to_le_bytes());
        for a in &w.authors {
            let units: Vec<u16> = a.encode_utf16().collect();
            sttb.extend((units.len() as u16).to_le_bytes());
            for u in units {
                sttb.extend(u.to_le_bytes());
            }
        }
        put(&mut table, 51, &sttb);
    }
    if !annotations.is_empty() {
        // References: their cps, then for each an ATRDPre10 (initials, owner, bookmark tag).
        let mut r = Vec::new();
        for (_, cp, _) in &annotations {
            r.extend((*cp as u32).to_le_bytes());
        }
        r.extend((ccp_text as u32 + 1).to_le_bytes());
        for (k, (ibst, owner)) in atn_refs.iter().enumerate() {
            let initials: Vec<u16> = owner.split_whitespace().filter_map(|w| w.chars().next()).collect::<String>().encode_utf16().take(9).collect();
            let mut xst = [0u16; 10];
            xst[0] = initials.len() as u16;
            xst[1..=initials.len()].copy_from_slice(&initials);
            for u in xst {
                r.extend(u.to_le_bytes());
            }
            r.extend((*ibst as u16).to_le_bytes());
            r.extend(0u16.to_le_bytes());
            r.extend(0u16.to_le_bytes());
            r.extend((k as i32).to_le_bytes());
        }
        put(&mut table, 4, &r);
        let mut t = Vec::new();
        for s in &atn_starts {
            t.extend((*s as u32).to_le_bytes());
        }
        t.extend((ccp_atn.saturating_sub(1) as u32).to_le_bytes());
        t.extend((ccp_atn as u32).to_le_bytes());
        put(&mut table, 5, &t);
        // The comment's owners.
        let mut owners = Vec::new();
        for o in &atn_owners {
            let units: Vec<u16> = o.encode_utf16().collect();
            owners.extend((units.len() as u16).to_le_bytes());
            for u in units {
                owners.extend(u.to_le_bytes());
            }
        }
        put(&mut table, 36, &owners);
        // The commented text: a bookmark for each (tag k), starts and ends in the same order.
        let mut names = Vec::new();
        names.extend(0xFFFFu16.to_le_bytes());
        names.extend((annotations.len() as u16).to_le_bytes());
        names.extend(10u16.to_le_bytes());
        for k in 0..annotations.len() {
            names.extend(0u16.to_le_bytes());
            names.extend(0x0100u16.to_le_bytes());
            names.extend((k as u32).to_le_bytes());
            names.extend(0xFFFF_FFFFu32.to_le_bytes());
        }
        put(&mut table, 37, &names);
        let mut bkf = Vec::new();
        let mut bkl = Vec::new();
        for (start, end, _) in &annotations {
            bkf.extend((*start as u32).to_le_bytes());
            bkl.extend((*end as u32).to_le_bytes());
        }
        bkf.extend((ccp_text as u32 + 1).to_le_bytes());
        bkl.extend((ccp_text as u32 + 1).to_le_bytes());
        for k in 0..annotations.len() {
            bkf.extend((k as u16).to_le_bytes());
            bkf.extend(0u16.to_le_bytes());
        }
        put(&mut table, 42, &bkf);
        put(&mut table, 43, &bkl);
    }
    if !endnote_refs.is_empty() {
        let (r, t) = note_plcs(&endnote_refs, &en_starts, ccp_edn, ccp_text);
        put(&mut table, 46, &r);
        put(&mut table, 47, &t);
    }

    // The FIB.
    let mut fib = vec![0u8; FIB_LEN];
    let put16 = |fib: &mut Vec<u8>, at: usize, v: u16| fib[at..at + 2].copy_from_slice(&v.to_le_bytes());
    let put32 = |fib: &mut Vec<u8>, at: usize, v: u32| fib[at..at + 4].copy_from_slice(&v.to_le_bytes());
    put16(&mut fib, 0x00, 0xA5EC);
    put16(&mut fib, 0x02, 0x00C1);
    let lid: u16 = if doc.meta.language.starts_with("ko") { 0x0412 } else { 0x0409 };
    put16(&mut fib, 0x06, lid);
    put16(&mut fib, 0x0A, 0x1200);
    put16(&mut fib, 0x0C, 0x00BF);
    put32(&mut fib, 0x18, text_fc);
    put32(&mut fib, 0x1C, fc(total_cp));
    put16(&mut fib, 0x20, 14);
    put16(&mut fib, 0x22 + 2 * 13, lid);
    put16(&mut fib, 0x3E, 22);
    put32(&mut fib, 0x40, word.len() as u32);
    put32(&mut fib, 0x4C, ccp_text as u32);
    put32(&mut fib, 0x50, ccp_ftn as u32);
    put32(&mut fib, 0x54, ccp_hdd as u32);
    put32(&mut fib, 0x5C, ccp_atn as u32);
    put32(&mut fib, 0x60, ccp_edn as u32);
    put16(&mut fib, 0x98, 0x5D);
    for (index, (f, l)) in fclcb {
        put32(&mut fib, 0x9A + index * 8, f);
        put32(&mut fib, 0x9A + index * 8 + 4, l);
    }
    word[..FIB_LEN].copy_from_slice(&fib);

    let mut cfb = cfb::CompoundFile::create(std::io::Cursor::new(Vec::new())).map_err(|e| e.to_string())?;
    let mut streams: Vec<(&str, Vec<u8>)> = vec![("/WordDocument", word), ("/1Table", table)];
    if w.data.len() > 8 {
        streams.push(("/Data", std::mem::take(&mut w.data)));
    }
    streams.push(("/\u{5}SummaryInformation", summary_information(doc)));
    for (path, data) in streams {
        let mut stream = cfb.create_stream(path).map_err(|e| e.to_string())?;
        stream.write_all(&data).map_err(|e| e.to_string())?;
    }
    cfb.flush().map_err(|e| e.to_string())?;
    Ok(cfb.into_inner().into_inner())
}
