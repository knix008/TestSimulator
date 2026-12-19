//! HWP 5.0 binary documents (.hwp): a compound file with FileHeader, DocInfo, BodyText/SectionN
//! and BinData streams; DocInfo and the sections are lists of tagged records, usually
//! raw-deflate compressed.

use super::hwpdoc::{self, CellAt, CharShape, Fill, Header, LineKind, Mapper, ParaOut, ParaShape, StyleDef, LANGS};
use crate::model::*;
use crate::util;
use std::collections::HashMap;
use std::io::{Cursor, Read};

pub const SIGNATURE: &[u8] = b"HWP Document File";

// DocInfo tags.
const BIN_DATA: u16 = 18;
const FACE_NAME: u16 = 19;
const BORDER_FILL: u16 = 20;
const CHAR_SHAPE: u16 = 21;
const NUMBERING: u16 = 23;
const BULLET: u16 = 24;
const PARA_SHAPE: u16 = 25;
const STYLE: u16 = 26;
const ID_MAPPINGS: u16 = 17;

// BodyText tags.
const PARA_HEADER: u16 = 66;
const PARA_TEXT: u16 = 67;
const PARA_CHAR_SHAPE: u16 = 68;
const CTRL_HEADER: u16 = 71;
const LIST_HEADER: u16 = 72;
const PAGE_DEF: u16 = 73;
const PAGE_BORDER_FILL: u16 = 75;
const SHAPE_COMPONENT: u16 = 76;
const TABLE: u16 = 77;
const SHAPE_COMPONENT_PICTURE: u16 = 85;

/// A control id as the format writes it ('t','b','l',' ' → 0x74626C20).
pub const fn ctrl_id(id: &[u8; 4]) -> u32 {
    ((id[0] as u32) << 24) | ((id[1] as u32) << 16) | ((id[2] as u32) << 8) | id[3] as u32
}

const SECD: u32 = ctrl_id(b"secd");
const COLD: u32 = ctrl_id(b"cold");
const TBL: u32 = ctrl_id(b"tbl ");
const GSO: u32 = ctrl_id(b"gso ");
const HEAD: u32 = ctrl_id(b"head");
const FOOT: u32 = ctrl_id(b"foot");
const FN: u32 = ctrl_id(b"fn  ");
const EN: u32 = ctrl_id(b"en  ");
const HLK: u32 = ctrl_id(b"%hlk");
const ATNO: u32 = ctrl_id(b"atno");
const NWNO: u32 = ctrl_id(b"nwno");
const PGHD: u32 = ctrl_id(b"pghd");
const PGNP: u32 = ctrl_id(b"pgnp");
const CLK: u32 = ctrl_id(b"%clk");
const FORMULA: u32 = ctrl_id(b"%for");
const TCPS: u32 = ctrl_id(b"tcps");
const TDUT: u32 = ctrl_id(b"tdut");

#[derive(Debug, Clone)]
pub struct Record {
    pub tag: u16,
    pub level: u16,
    pub data: Vec<u8>,
}

/// Splits a stream into records (header: tag 10 bits, level 10 bits, size 12 bits; size 0xFFF
/// means a 32-bit size follows). A cut-off record ends the list.
pub fn records(data: &[u8]) -> Vec<Record> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 4 <= data.len() {
        let head = u32::from_le_bytes([data[i], data[i + 1], data[i + 2], data[i + 3]]);
        i += 4;
        let tag = (head & 0x3FF) as u16;
        let level = ((head >> 10) & 0x3FF) as u16;
        let mut size = (head >> 20) as usize;
        if size == 0xFFF {
            let Some(b) = data.get(i..i + 4) else { break };
            size = u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize;
            i += 4;
        }
        let end = (i + size).min(data.len());
        out.push(Record { tag, level, data: data[i..end].to_vec() });
        i = end;
    }
    out
}

/// Little-endian reads that give 0 past the end (short records are common in older files).
struct Bytes<'a>(&'a [u8]);

impl Bytes<'_> {
    fn u8(&self, at: usize) -> u8 {
        self.0.get(at).copied().unwrap_or(0)
    }
    fn u16(&self, at: usize) -> u16 {
        u16::from_le_bytes([self.u8(at), self.u8(at + 1)])
    }
    fn u32(&self, at: usize) -> u32 {
        u32::from_le_bytes([self.u8(at), self.u8(at + 1), self.u8(at + 2), self.u8(at + 3)])
    }
    fn i32(&self, at: usize) -> i32 {
        self.u32(at) as i32
    }
    fn has(&self, at: usize) -> bool {
        at < self.0.len()
    }
    /// A string: u16 length, then UTF-16 units. Returns the text and the offset after it.
    fn string(&self, at: usize) -> (String, usize) {
        let len = usize::from(self.u16(at));
        let units: Vec<u16> = (0..len).map(|k| self.u16(at + 2 + k * 2)).collect();
        (String::from_utf16_lossy(&units).trim_end_matches('\0').to_string(), at + 2 + len * 2)
    }
}

fn inflate(data: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    if flate2::read::DeflateDecoder::new(data).read_to_end(&mut out).is_ok() && !out.is_empty() {
        return Some(out);
    }
    out.clear();
    flate2::read::ZlibDecoder::new(data).read_to_end(&mut out).ok().filter(|_| !out.is_empty()).map(|_| out)
}

type Cfb<'a> = cfb::CompoundFile<Cursor<&'a [u8]>>;

fn stream(cfb: &mut Cfb, name: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    cfb.open_stream(name).ok()?.read_to_end(&mut out).ok()?;
    Some(out)
}

/// A compound file is an HWP document when its FileHeader stream starts with the signature.
pub fn is_hwp(bytes: &[u8]) -> bool {
    let Ok(mut cfb) = cfb::CompoundFile::open(Cursor::new(bytes)) else { return false };
    stream(&mut cfb, "/FileHeader").is_some_and(|h| h.starts_with(SIGNATURE))
}

/// A BIN_DATA entry: where its bytes are and whether they are compressed.
#[derive(Debug, Clone, Default)]
struct BinItem {
    /// Storage id (BinData/BIN%04X.ext).
    id: u16,
    ext: String,
    /// 0 follow the document, 1 compressed, 2 stored.
    compression: u8,
    link: bool,
}

struct Ctx<'a> {
    cfb: Cfb<'a>,
    compressed: bool,
    bins: Vec<BinItem>,
    pictures: HashMap<usize, Option<(Vec<u8>, String)>>,
    footnotes: Vec<Note>,
    endnotes: Vec<Note>,
    headers: Vec<(u32, u32, Vec<Block>)>,
    /// The setup of the section being read, and the section's text that is done (above new columns).
    page: PageSetup,
    done: Vec<hwpdoc::SectionRead>,
    /// The paragraph being read is the section's first; new columns start at the one being read.
    first: bool,
    new_columns: Option<PageSetup>,
    /// The page's border fill: id, the room outside it, from the text; the numbering of the headings.
    fill: (usize, i64, bool),
    outline: usize,
    /// Where the page number stands of its own (1 to 10) and what is beside it.
    page_number: Option<(usize, String)>,
    /// The ids of the content controls read so far.
    controls: Vec<String>,
}

pub fn read(bytes: &[u8]) -> util::Result<Document> {
    let mut cfb = cfb::CompoundFile::open(Cursor::new(bytes)).map_err(|e| format!("not an HWP document: {e}"))?;
    let file_header = stream(&mut cfb, "/FileHeader").ok_or("not an HWP document: the FileHeader stream is missing")?;
    if !file_header.starts_with(SIGNATURE) {
        return Err("not an HWP 5.0 document (unknown file header)".into());
    }
    let fh = Bytes(&file_header);
    let version = fh.u32(32);
    let flags = fh.u32(36);
    if version >> 24 != 5 {
        return Err(format!("HWP version {}.{} documents are not supported (only 5.x)", version >> 24, (version >> 16) & 0xFF));
    }
    if flags & 0x2 != 0 {
        return Err("this HWP document is password-protected; remove the password and open it again".into());
    }
    if flags & 0x4 != 0 || flags & 0x10 != 0 {
        return Err("this HWP document is distribution-protected (read-only, encrypted) and cannot be opened".into());
    }
    let compressed = flags & 0x1 != 0;
    let decode = |data: Vec<u8>| if compressed { inflate(&data).unwrap_or(data) } else { data };

    let doc_info = stream(&mut cfb, "/DocInfo").map(decode).ok_or("the HWP DocInfo stream is missing")?;
    let (header, bins) = read_doc_info(&records(&doc_info));
    let mapper = Mapper::new(&header);
    let mut doc = Document::new();
    read_summary(&mut cfb, &mut doc);
    let mut ctx = Ctx { cfb, compressed, bins, pictures: HashMap::new(), footnotes: Vec::new(), endnotes: Vec::new(), headers: Vec::new(), page: PageSetup::a4(), done: Vec::new(), first: true, new_columns: None, fill: (0, 0, false), outline: 0, page_number: None, controls: Vec::new() };

    let mut section = 0;
    let mut sections = Vec::new();
    while let Some(data) = stream(&mut ctx.cfb, &format!("/BodyText/Section{section}")) {
        let data = if compressed { inflate(&data).unwrap_or(data) } else { data };
        let recs = records(&data);
        let tree = Tree::new(&recs);
        ctx.first = true;
        ctx.page.continuous = false;
        (ctx.page.x.restart, ctx.page.start_number) = (false, 1);
        let mut blocks = Vec::new();
        for &node in tree.roots.iter().filter(|n| recs[**n].tag == PARA_HEADER) {
            let read = read_paragraph(&mut ctx, &mapper, &tree, node);
            if let Some(page) = ctx.new_columns.take() {
                let page = std::mem::replace(&mut ctx.page, page);
                ctx.done.push(hwpdoc::SectionRead { page, blocks: std::mem::take(&mut blocks) });
            }
            blocks.extend(read);
            ctx.first = false;
        }
        let (fill, space, inside) = ctx.fill;
        let from = sections.len();
        sections.append(&mut ctx.done);
        sections.push(hwpdoc::SectionRead { page: ctx.page.clone(), blocks });
        let mut own = crate::pagex::SectionParts::default();
        for (kind, apply, blocks) in std::mem::take(&mut ctx.headers) {
            // apply: 0 every page, 1 even pages, 2 odd pages.
            doc.different_odd_even |= apply != 0;
            let name = match (kind == HEAD, apply == 1) {
                (true, false) => "header",
                (true, true) => "evenHeader",
                (false, false) => "footer",
                (false, true) => "evenFooter",
            };
            if let Some(slot) = own.slot(name) {
                *slot = Some(blocks);
            }
        }
        if let Some((place, side)) = ctx.page_number.take() {
            let name = ["", "TOP_LEFT", "TOP_CENTER", "TOP_RIGHT", "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT", "TOP_OUTSIDE", "BOTTOM_OUTSIDE", "TOP_LEFT", "BOTTOM_LEFT"].get(place).copied().unwrap_or("");
            hwpdoc::page_number(&mut own, name, &side);
        }
        sections[from].page.x.own = Some(Box::new(own));
        for s in &mut sections[from..] {
            hwpdoc::page_fill(&mapper, &mut doc, &mut s.page, fill, space, inside);
        }
        section += 1;
        if section > 256 {
            break;
        }
    }
    if section == 0 {
        return Err("the HWP document has no body text".into());
    }
    hwpdoc::join_sections(&mut doc, sections);
    if let Some(levels) = header.numberings.get(&ctx.outline).filter(|_| header.paras.iter().any(|p| p.head == 1)) {
        doc.look.x.outline = hwpdoc::outline_of(levels);
    }
    doc.footnotes = ctx.footnotes;
    doc.endnotes = ctx.endnotes;
    mapper.finish(&mut doc);
    if doc.blocks.is_empty() {
        doc.blocks.push(Block::para("p", ""));
    }
    Ok(doc)
}

/// Title, subject and author from the summary information property set.
fn read_summary(cfb: &mut Cfb, doc: &mut Document) {
    let Some(data) = stream(cfb, "/\u{5}HwpSummaryInformation") else { return };
    let b = Bytes(&data);
    let section = b.u32(44) as usize;
    let count = b.u32(section + 4) as usize;
    for k in 0..count.min(64) {
        let id = b.u32(section + 8 + k * 8);
        let offset = section + b.u32(section + 12 + k * 8) as usize;
        let text = match b.u32(offset) {
            // VT_LPWSTR: a count of UTF-16 units.
            31 => {
                let len = b.u32(offset + 4) as usize;
                let units: Vec<u16> = (0..len.min(4096)).map(|i| b.u16(offset + 8 + i * 2)).collect();
                String::from_utf16_lossy(&units)
            }
            30 => {
                let len = b.u32(offset + 4) as usize;
                data.get(offset + 8..offset + 8 + len).map(util::decode_text).unwrap_or_default()
            }
            _ => continue,
        };
        let text = text.trim_end_matches('\0').trim().to_string();
        match id {
            2 => doc.meta.title = text,
            3 => doc.meta.subject = text,
            4 => doc.meta.author = text,
            5 => doc.meta.keywords = text,
            6 => doc.meta.description = text,
            _ => {}
        }
    }
}

fn read_doc_info(recs: &[Record]) -> (Header, Vec<BinItem>) {
    let mut h = Header::default();
    let mut bins = Vec::new();
    // Fonts are listed per language in turn: the ID_MAPPINGS counts say how many each has.
    let mut font_counts = [0usize; LANGS];
    let mut fonts_seen = 0usize;
    let mut fills = 0usize;
    for rec in recs {
        let b = Bytes(&rec.data);
        match rec.tag {
            ID_MAPPINGS => {
                for (k, count) in font_counts.iter_mut().enumerate() {
                    *count = b.i32(4 + k * 4).max(0) as usize;
                }
            }
            BIN_DATA => {
                let prop = b.u16(0);
                let kind = prop & 0xF;
                let mut item = BinItem { compression: ((prop >> 4) & 0x3) as u8, link: kind == 0, ..Default::default() };
                if kind == 0 {
                    // A linked file: absolute and relative paths, nothing stored.
                } else {
                    item.id = b.u16(2);
                    if kind == 1 {
                        item.ext = b.string(4).0.to_ascii_lowercase();
                    }
                }
                bins.push(item);
            }
            FACE_NAME => {
                let name = b.string(1).0;
                let mut slot = 0;
                let mut start = 0;
                for (k, count) in font_counts.iter().enumerate() {
                    if fonts_seen < start + count {
                        slot = k;
                        break;
                    }
                    start += count;
                    slot = (k + 1).min(LANGS - 1);
                }
                if font_counts.iter().all(|c| *c == 0) {
                    slot = 0;
                }
                h.fonts[slot].push(name);
                fonts_seen += 1;
            }
            BORDER_FILL => {
                fills += 1;
                h.fills.insert(fills, border_fill(&b));
            }
            NUMBERING => {
                let mut levels = Vec::new();
                let mut at = 0;
                for k in 0..7 {
                    let format = crate::hwpfields::number_of_code((b.u32(at) >> 5) & 0xF);
                    let (text, next) = b.string(at + 12);
                    levels.push(crate::pagex::NumLevel { format: crate::hwpfields::level_format(format, &text, k), text: text.replace('^', "%"), start: 0 });
                    at = next;
                }
                at += 2;
                for (k, l) in levels.iter_mut().enumerate().filter(|_| b.has(at)) {
                    l.start = Some(b.u32(at + k * 4)).filter(|s| *s > 1 && *s < 10000).unwrap_or(0);
                }
                let id = h.numberings.len() + 1;
                h.numberings.insert(id, levels);
            }
            BULLET => {
                let sign = char::from_u32(u32::from(b.u16(12))).unwrap_or('●');
                let id = h.bullets.len() + 1;
                h.bullets.insert(id, hwpdoc::bullet_format(&sign.to_string()));
            }
            CHAR_SHAPE => h.chars.push(char_shape(&b)),
            PARA_SHAPE => h.paras.push(para_shape(&b)),
            STYLE => {
                let (name, next) = b.string(0);
                let (eng_name, next) = b.string(next);
                let prop = b.u8(next);
                h.styles.push(StyleDef { name, eng_name, is_char: prop & 0x7 == 1, para: usize::from(b.u16(next + 4)), chars: usize::from(b.u16(next + 6)) });
            }
            _ => {}
        }
    }
    // Languages without fonts of their own use the Hangul list.
    for k in 1..LANGS {
        if h.fonts[k].is_empty() {
            h.fonts[k] = h.fonts[0].clone();
        }
    }
    (h, bins)
}

fn border_fill(b: &Bytes) -> Fill {
    // Property (2), then left, right, top, bottom: line type (1), width (1), colour (4); diagonal.
    let borders = (0..4).any(|k| b.u8(2 + k * 6) != 0);
    let side = |k: usize| {
        let at = 2 + k * 6;
        match b.u8(at) {
            0 => "none".to_string(),
            kind => crate::cellborders::line(util::mm_to_pt(crate::hwpfields::WIDTHS[usize::from(b.u8(at + 1)).min(15)]), crate::hwpfields::line_of_number(kind), &hwpdoc::colorref(b.u32(at + 2))),
        }
    };
    let sides = [2, 1, 3, 0].map(side).to_vec();
    let line = match b.u8(26) {
        0 => String::new(),
        kind => crate::cellborders::line(util::mm_to_pt(crate::hwpfields::WIDTHS[usize::from(b.u8(27)).min(15)]), crate::hwpfields::line_of_number(kind), &hwpdoc::colorref(b.u32(28))),
    };
    let diagonals = [5, 2].map(|bit| if (b.u16(0) >> bit) & 7 != 0 { line.clone() } else { String::new() });
    let mut fill = Fill { borders, color: String::new(), sides, diagonals };
    let at = 2 + 6 * 5;
    let kind = b.u32(at);
    if kind & 0x1 != 0 {
        let color = b.u32(at + 4);
        if color != 0xFFFF_FFFF {
            fill.color = hwpdoc::colorref(color);
        }
    }
    fill
}

fn char_shape(b: &Bytes) -> CharShape {
    let mut c = CharShape::default();
    for k in 0..LANGS {
        c.faces[k] = usize::from(b.u16(k * 2));
        c.spacing[k] = b.u8(21 + k) as i8;
        c.rel_size[k] = b.u8(28 + k);
        c.scale[k] = b.u8(14 + k);
        c.offset[k] = b.u8(35 + k) as i8;
    }
    c.border_fill = usize::from(b.u16(68));
    c.height = b.i32(42);
    let prop = b.u32(46);
    c.italic = prop & 0x1 != 0;
    c.bold = prop & 0x2 != 0;
    if (prop >> 2) & 0x3 != 0 {
        c.underline = hwpdoc::underline_kind((prop >> 4) & 0xF).to_string();
        c.line_color = hwpdoc::text_color(hwpdoc::colorref(b.u32(56)));
    }
    c.sup = prop & (1 << 15) != 0;
    c.sub = prop & (1 << 16) != 0;
    c.strike = (prop >> 18) & 0x7 != 0;
    c.double_strike = c.strike && (7..=10).contains(&((prop >> 26) & 0xF));
    c.emphasis = crate::hwpfields::mark_of_number(((prop >> 21) & 0xF) as u8);
    c.outline = (prop >> 8) & 0x7 != 0;
    if (prop >> 11) & 0x3 != 0 {
        c.shadow = Some((hwpdoc::colorref(b.u32(64)), i32::from(b.u8(50) as i8), i32::from(b.u8(51) as i8)));
    }
    c.color = hwpdoc::text_color(hwpdoc::colorref(b.u32(52)));
    let shade = b.u32(60);
    if b.has(63) && shade != 0xFFFF_FFFF && shade != 0x00FF_FFFF {
        c.shade = hwpdoc::colorref(shade);
    }
    c
}

fn para_shape(b: &Bytes) -> ParaShape {
    let prop = b.u32(0);
    let mut p = ParaShape {
        align: match (prop >> 2) & 0x7 {
            1 => "left",
            2 => "right",
            3 => "center",
            4 | 5 => "distribute",
            _ => "justify",
        },
        left: b.i32(4),
        right: b.i32(8),
        indent: b.i32(12),
        prev: b.i32(16),
        next: b.i32(20),
        line: b.i32(24),
        line_kind: match prop & 0x3 {
            1 => LineKind::Fixed,
            2 => LineKind::BetweenLines,
            _ => LineKind::Percent,
        },
        keep_with_next: prop & (1 << 17) != 0,
        keep_lines: prop & (1 << 18) != 0,
        page_break_before: prop & (1 << 19) != 0,
        head: ((prop >> 23) & 0x3) as u8,
        level: ((prop >> 25) & 0x7) as u8,
        head_id: usize::from(b.u16(30)),
        border_fill: usize::from(b.u16(32)),
        pad: i32::from(b.u16(34) as i16).max(0),
        widows: prop & (1 << 16) != 0,
        letters: prop & (1 << 7) != 0,
        valign: ((prop >> 20) & 0x3) as u8,
        no_line_numbers: false,
    };
    // Newer files (5.0.2.5 on) keep the line spacing kind and value at the end.
    if b.has(53) {
        p.line_kind = match b.u32(46) & 0x1F {
            1 => LineKind::Fixed,
            2 => LineKind::BetweenLines,
            3 => LineKind::AtLeast,
            _ => LineKind::Percent,
        };
        p.line = b.u32(50) as i32;
    }
    p
}

/// The records as a tree by their levels.
struct Tree<'a> {
    recs: &'a [Record],
    children: Vec<Vec<usize>>,
    roots: Vec<usize>,
}

impl<'a> Tree<'a> {
    fn new(recs: &'a [Record]) -> Self {
        let mut children = vec![Vec::new(); recs.len()];
        let mut roots = Vec::new();
        let mut stack: Vec<usize> = Vec::new();
        for (i, rec) in recs.iter().enumerate() {
            while stack.last().is_some_and(|&top| recs[top].level >= rec.level) {
                stack.pop();
            }
            match stack.last() {
                Some(&parent) => children[parent].push(i),
                None => roots.push(i),
            }
            stack.push(i);
        }
        Tree { recs, children, roots }
    }

    fn data(&self, node: usize) -> Bytes<'_> {
        Bytes(&self.recs[node].data)
    }

    fn tag(&self, node: usize) -> u16 {
        self.recs[node].tag
    }

    fn kids(&self, node: usize) -> &[usize] {
        &self.children[node]
    }

    /// Every record under a node, depth first.
    fn descendants(&self, node: usize, out: &mut Vec<usize>) {
        for &k in &self.children[node] {
            out.push(k);
            self.descendants(k, out);
        }
    }
}

/// Paragraph lists under a control: each LIST_HEADER starts one, the paragraphs after it
/// (siblings) belong to it.
fn lists(tree: &Tree, nodes: &[usize]) -> Vec<(usize, Vec<usize>)> {
    let mut out: Vec<(usize, Vec<usize>)> = Vec::new();
    for &n in nodes {
        match tree.tag(n) {
            LIST_HEADER => out.push((n, Vec::new())),
            PARA_HEADER => {
                if let Some(last) = out.last_mut() {
                    last.1.push(n);
                }
            }
            _ => {}
        }
    }
    out
}

fn read_paragraphs(ctx: &mut Ctx, mapper: &Mapper, tree: &Tree, paras: &[usize]) -> Vec<Block> {
    let mut out = Vec::new();
    for &p in paras {
        out.extend(read_paragraph(ctx, mapper, tree, p));
    }
    out
}

fn read_paragraph(ctx: &mut Ctx, mapper: &Mapper, tree: &Tree, node: usize) -> Vec<Block> {
    let head = tree.data(node);
    let para_shape = usize::from(head.u16(8));
    let style = usize::from(head.u8(10));
    let breaks = head.u8(11);
    let template = mapper.paragraph(para_shape, style);
    let style_id = template.style.clone();
    let mut out = ParaOut::new(template);
    let mut lead = Vec::new();
    if breaks & 0x04 != 0 || mapper.page_break_before(para_shape) {
        lead.push(Block::PageBreak);
    }

    let mut text: Vec<u16> = Vec::new();
    let mut shapes: Vec<(usize, usize)> = Vec::new();
    let mut controls: Vec<usize> = Vec::new();
    for &k in tree.kids(node) {
        let d = tree.data(k);
        match tree.tag(k) {
            PARA_TEXT => text = (0..d.0.len() / 2).map(|i| d.u16(i * 2)).collect(),
            PARA_CHAR_SHAPE => shapes = (0..d.0.len() / 8).map(|i| (d.u32(i * 8) as usize, d.u32(i * 8 + 4) as usize)).collect(),
            CTRL_HEADER => controls.push(k),
            _ => {}
        }
    }
    let shape_at = |pos: usize| shapes.iter().take_while(|(start, _)| *start <= pos).last().map(|(_, id)| *id).unwrap_or(0);

    let mut controls = controls.into_iter();
    let mut link = String::new();
    let mut run = String::new();
    let mut run_shape = usize::MAX;
    let flush = |out: &mut ParaOut, run: &mut String, shape: usize, link: &str| {
        if !run.is_empty() {
            let mut marks = mapper.marks(shape, &style_id, run);
            marks.link = link.to_string();
            out.text(run, &marks);
            run.clear();
        }
    };
    let mut i = 0;
    while i < text.len() {
        let c = text[i];
        let shape = shape_at(i);
        if c >= 32 {
            if shape != run_shape {
                flush(&mut out, &mut run, run_shape, &link);
                run_shape = shape;
            }
            // Surrogate pairs come through from_utf16 below.
            if (0xD800..0xDC00).contains(&c) && i + 1 < text.len() {
                run.push_str(&String::from_utf16_lossy(&text[i..i + 2]));
                i += 2;
                continue;
            }
            run.push(char::from_u32(u32::from(c)).unwrap_or('\u{FFFD}'));
            i += 1;
            continue;
        }
        flush(&mut out, &mut run, run_shape, &link);
        match c {
            // Characters of one unit.
            0 | 13 => i += 1,
            10 => {
                out.inlines.push(Inline::Break);
                i += 1;
            }
            24 => {
                run.push('-');
                run_shape = shape;
                i += 1;
            }
            30 => {
                run.push('\u{a0}');
                run_shape = shape;
                i += 1;
            }
            31 => {
                run.push(' ');
                run_shape = shape;
                i += 1;
            }
            25..=29 => i += 1,
            // Inline controls (8 units).
            9 => {
                out.inlines.push(Inline::Tab);
                i += 8;
            }
            4 => {
                if out.field.is_some() {
                    let marks = mapper.marks(shape, &style_id, "");
                    out.end_field(&mut ctx.controls, &marks);
                }
                out.end_calc();
                link.clear();
                i += 8;
            }
            5..=8 | 19 | 20 => i += 8,
            // Extended controls (8 units), each with a CTRL_HEADER in order.
            _ => {
                if let Some(ctrl) = controls.next() {
                    let d = tree.data(ctrl);
                    if d.u32(0) == TDUT {
                        let (word, at) = d.string(4);
                        let (above, at) = d.string(at);
                        let marks = Marks { ruby: above, ruby_under: d.u32(at) == 1, ..mapper.marks(shape, &style_id, &word) };
                        out.text(&word, &marks);
                        i += 8;
                        continue;
                    }
                    if d.u32(0) == TCPS {
                        let (letters, at) = d.string(4);
                        let marks = crate::hwpfields::overlapped(crate::hwpfields::circle_of_number(d.u8(at)), d.u8(at + 2) == 1, &letters, mapper.marks(shape, &style_id, &letters));
                        out.text(&letters, &marks);
                        i += 8;
                        continue;
                    }
                    control(ctx, mapper, tree, ctrl, &mut out, &mut link);
                }
                i += 8;
            }
        }
    }
    flush(&mut out, &mut run, run_shape, &link);
    // Controls the text did not mention (a paragraph without PARA_TEXT keeps none).
    for ctrl in controls {
        let id = tree.data(ctrl).u32(0);
        if id == SECD || id == COLD {
            control(ctx, mapper, tree, ctrl, &mut out, &mut link);
        }
    }
    lead.extend(out.finish());
    lead
}

fn control(ctx: &mut Ctx, mapper: &Mapper, tree: &Tree, node: usize, out: &mut ParaOut, link: &mut String) {
    let d = tree.data(node);
    let id = d.u32(0);
    match id {
        SECD => {
            for &k in tree.kids(node) {
                if tree.tag(k) == PAGE_DEF {
                    let p = tree.data(k);
                    let v = |at: usize| i64::from(p.u32(at));
                    let page = hwpdoc::page_setup(v(0), v(4), v(8), v(12), v(16), v(20), v(24), v(28), v(32), p.u32(36) & 0x1 != 0);
                    ctx.page = PageSetup { vertical: (d.u32(4) >> 16) & 0x7 == 1, columns: ctx.page.columns, column_gap: ctx.page.column_gap, ..page };
                    ctx.page.x.facing = (p.u32(36) >> 1) & 3 == 1;
                    ctx.page.x.gutter_top = (p.u32(36) >> 1) & 3 == 2;
                }
            }
            ctx.page.x.starts_on = ["", "odd", "even", ""][(d.u32(4) >> 20) as usize & 3].into();
            ctx.page.x.title_page = d.u32(4) & 3 != 0;
            let start = u32::from(d.u16(20));
            (ctx.page.start_number, ctx.page.x.restart) = (start.max(1), start > 0);
            ctx.outline = usize::from(d.u16(18));
            if let Some(&k) = tree.kids(node).iter().find(|&&k| tree.tag(k) == PAGE_BORDER_FILL) {
                let f = tree.data(k);
                ctx.fill = (usize::from(f.u16(12)), i64::from(f.u16(4)), f.u32(0) & 1 == 0);
            }
        }
        COLD => {
            let prop = d.u16(4);
            let count = ((prop >> 2) & 0xFF).max(1) as u8;
            let alike = prop & 0x1000 != 0 || count == 1;
            let gap = if alike { hwpdoc::unit_mm(i64::from(d.u16(6))) } else { 0.0 };
            // (Widths of their own: each column's width and the gap after it, in a share of the text's
            // width in some files; those add up to 32768.)
            let mut own: Vec<[f32; 2]> = if alike { Vec::new() } else { (0..usize::from(count)).map(|k| [f32::from(d.u16(8 + k * 4)), f32::from(d.u16(10 + k * 4))]).collect() };
            let line = if alike { 10 } else { 8 + usize::from(count) * 4 };
            let sum: f32 = own.iter().flatten().sum();
            let text = ctx.page.width - ctx.page.margin_left - ctx.page.margin_right - ctx.page.x.gutter;
            let shares = (sum - 32768.0).abs() < 8.0 && (hwpdoc::unit_mm(sum as i64) - text).abs() > 2.0;
            for v in own.iter_mut().flatten() {
                *v = if shares { crate::util::round2(*v / sum * text) } else { hwpdoc::unit_mm(*v as i64) };
            }
            let mut page = ctx.page.clone();
            page.columns = count;
            page.column_gap = if gap > 0.0 { gap } else { own.first().map(|c| c[1]).filter(|g| *g > 0.0).unwrap_or(12.7) };
            page.column_line = count > 1 && d.u8(line) != 0;
            page.x.columns = own;
            if ctx.first {
                ctx.page = page;
            } else {
                (page.continuous, page.x.title_page, page.x.restart) = (true, false, false);
                ctx.new_columns = Some(page);
            }
        }
        NWNO if d.u32(4) & 0xF == 0 => out.inlines.push(Inline::Field { field: format!("newnum:page:{}", d.u16(8)) }),
        PGHD => out.inlines.push(Inline::Field { field: crate::export::hwpplan::hidden_names(d.u32(4) & 0x3F) }),
        PGNP => {
            ctx.page.x.number_format = hwpdoc::page_format(crate::hwpfields::number_of_code(d.u32(4) & 0xFF));
            let side = char::from_u32(u32::from(d.u16(10))).filter(|c| *c > ' ').map(String::from).unwrap_or_default();
            ctx.page_number = Some(((d.u32(4) >> 8) as usize & 0xF, side));
        }
        TBL => out.block(Block::Table(table(ctx, mapper, tree, node))),
        GSO => shape_object(ctx, mapper, tree, node, out),
        HEAD | FOOT => {
            let apply = d.u32(4) & 0x3;
            let mut blocks = Vec::new();
            for (_, paras) in lists(tree, tree.kids(node)) {
                blocks.extend(read_paragraphs(ctx, mapper, tree, &paras));
            }
            if !ctx.headers.iter().any(|(k, a, _)| *k == id && *a == apply) {
                ctx.headers.push((id, apply, blocks));
            }
        }
        FN | EN => {
            let mut blocks = Vec::new();
            for (_, paras) in lists(tree, tree.kids(node)) {
                blocks.extend(read_paragraphs(ctx, mapper, tree, &paras));
            }
            strip_note_number(&mut blocks);
            let endnote = id == EN;
            let notes = if endnote { &mut ctx.endnotes } else { &mut ctx.footnotes };
            let note_id = format!("{}{}", if endnote { "e" } else { "" }, notes.len() + 1);
            notes.push(Note { id: note_id.clone(), blocks });
            out.inlines.push(Inline::Note { id: note_id, endnote });
        }
        // An automatic number: a page number is a field, the others (note numbers…) are dropped.
        ATNO => {
            if d.u32(4) & 0xF == 0 {
                let format = hwpdoc::page_format(crate::hwpfields::number_of_code((d.u32(4) >> 4) & 0xFF));
                ctx.page.x.number_format = format;
                out.inlines.push(Inline::Field { field: "page".into() });
            }
        }
        CLK => {
            let (command, _) = d.string(9);
            let mut control = crate::hwpfields::read_click(&command, "");
            control.lock_edit = d.u32(4) & 1 == 0;
            out.field = Some((control, crate::wordml::open(&mut out.inlines)));
        }
        FORMULA => {
            let (command, _) = d.string(9);
            out.begin_calc(&command, None);
        }
        HLK => {
            // Property (4), extra (1), command: "http\://example.com;1;0;0;".
            let (command, _) = d.string(9);
            *link = hyperlink_target(&command);
        }
        _ => {}
    }
}

/// The address of a hyperlink field command (colons escaped as \:, fields split by ;).
pub fn hyperlink_target(command: &str) -> String {
    let mut out = String::new();
    let mut chars = command.chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' => {
                if let Some(next) = chars.next() {
                    out.push(next);
                }
            }
            ';' => break,
            _ => out.push(c),
        }
    }
    out
}

/// Note text often starts with the note's own number and a space: the model numbers notes.
fn strip_note_number(blocks: &mut [Block]) {
    if let Some(Block::Paragraph(p)) = blocks.first_mut() {
        if let Some(Inline::Text(run)) = p.inlines.first_mut() {
            if run.text.starts_with(' ') {
                run.text = run.text.trim_start().to_string();
            }
        }
    }
}

fn table(ctx: &mut Ctx, mapper: &Mapper, tree: &Tree, node: usize) -> Table {
    let kids = tree.kids(node).to_vec();
    let mut rows = 0;
    let mut border_fill = 0;
    if let Some(&t) = kids.iter().find(|&&k| tree.tag(k) == TABLE) {
        let d = tree.data(t);
        rows = usize::from(d.u16(4));
        border_fill = usize::from(d.u16(18 + rows * 2));
    }
    let mut cells = Vec::new();
    let mut borders = mapper.has_borders(border_fill);
    // A caption's list comes before the TABLE record, the cells' after it.
    let split = kids.iter().position(|&k| tree.tag(k) == TABLE).unwrap_or(0);
    let caption = caption_text(ctx, mapper, tree, &kids[..split]);
    for (list, paras) in lists(tree, &kids[split..]) {
        let d = tree.data(list);
        let prop = d.u32(4);
        let fill = usize::from(d.u16(32));
        borders |= mapper.has_borders(fill);
        cells.push(CellAt {
            col: usize::from(d.u16(8)),
            row: usize::from(d.u16(10)),
            colspan: u32::from(d.u16(12)).max(1),
            rowspan: u32::from(d.u16(14)).max(1),
            width: i64::from(d.u32(16)),
            shading: mapper.fill_color(fill),
            borders: mapper.sides(fill),
            valign: match (prop >> 5) & 0x3 {
                1 => "middle".into(),
                2 => "bottom".into(),
                _ => String::new(),
            },
            x: {
                let m = |at: usize| i64::from(d.u16(at));
                let [diagonal_down, diagonal_up] = mapper.diagonals(fill);
                crate::objx::CellX {
                    margins: if prop & (1 << 16) != 0 { hwpdoc::margins([m(24), m(26), m(28), m(30)]) } else { Vec::new() },
                    diagonal_down,
                    diagonal_up,
                    direction: if prop & 7 != 0 { "down".into() } else { String::new() },
                    no_wrap: (prop >> 3) & 3 == 1,
                    ..Default::default()
                }
            },
            blocks: read_paragraphs(ctx, mapper, tree, &paras),
        });
    }
    let mut table = hwpdoc::table_from_cells(cells, rows, borders);
    table.caption = caption;
    // Property bit 2 of the table record: the first row repeats (a header row).
    if let Some(&t) = kids.iter().find(|&&k| tree.tag(k) == TABLE) {
        if tree.data(t).u32(0) & 0x4 != 0 && table.rows.len() > 1 {
            table.header_rows = 1;
        }
        let t = tree.data(t);
        let m = |at: usize| i64::from(t.u16(at));
        table.x.keep_rows = t.u32(0) & 3 == 1;
        table.x.spacing = crate::util::round2(t.u16(8) as f32 / hwpdoc::UNIT_PT);
        table.x.margins = hwpdoc::margins([m(10), m(12), m(14), m(16)]);
    }
    let obj = tree.data(node);
    let prop = obj.u32(4);
    table.align = match (prop >> 10) & 0x7 {
        1 => "center".into(),
        2 => "right".into(),
        _ => String::new(),
    };
    table
}

/// A drawing object: pictures become images; the text of text boxes follows the paragraph.
fn shape_object(ctx: &mut Ctx, mapper: &Mapper, tree: &Tree, node: usize, out: &mut ParaOut) {
    let obj = tree.data(node);
    let prop = obj.u32(4);
    let inline = prop & 0x1 != 0;
    let wrap = ((prop >> 21) & 0x7) as u8;
    let (width, height) = (i64::from(obj.u32(16)), i64::from(obj.u32(20)));
    let alt = obj.string(44).0;
    let mut all = Vec::new();
    tree.descendants(node, &mut all);
    let pictures: Vec<usize> = all.iter().copied().filter(|&n| tree.tag(n) == SHAPE_COMPONENT_PICTURE).collect();
    let kids = tree.kids(node).to_vec();
    let caption = caption_text(ctx, mapper, tree, &kids);
    for &pic in &pictures {
        let d = tree.data(pic);
        let bin = usize::from(d.u16(71));
        let Some((bytes, name)) = bin_data(ctx, bin) else { continue };
        let (w, h) = if pictures.len() == 1 { (width, height) } else { component_size(tree, &all, pic).unwrap_or((width, height)) };
        let mut image = hwpdoc::picture(&bytes, &name, w, h, inline, wrap, &alt);
        if let Inline::Image(img) = &mut image {
            img.caption = caption.clone();
            let part = [44, 48, 52, 56].map(|at| i64::from(d.i32(at)));
            let dims = if d.has(89) { (i64::from(d.i32(82)), i64::from(d.i32(86))) } else { (0, 0) };
            img.fx = crate::objx::ImageX {
                crop: hwpdoc::crop(&bytes, dims, part),
                brightness: f32::from(d.u8(68) as i8).clamp(-100.0, 100.0),
                contrast: f32::from(d.u8(69) as i8).clamp(-100.0, 100.0),
                transparency: (f32::from(d.u8(73)) / 2.55).round(),
                tone: ["", "gray", "black"].get(usize::from(d.u8(70))).copied().unwrap_or("").into(),
                ..Default::default()
            };
            if let Some(&parent) = all.iter().find(|&&n| tree.tag(n) == SHAPE_COMPONENT && tree.kids(n).contains(&pic)) {
                let s = tree.data(parent);
                let at = if s.u32(0) == s.u32(4) { 8 } else { 4 };
                img.fx.flip_h = s.u32(at + 28) & 1 != 0;
                img.fx.flip_v = s.u32(at + 28) & 2 != 0;
                img.fx.rotate = f32::from(s.u16(at + 32) as i16).rem_euclid(360.0);
            }
        }
        out.inlines.push(image);
    }
    // Text boxes: LIST_HEADER + paragraphs under the shape components.
    for &n in &all {
        if tree.tag(n) == SHAPE_COMPONENT {
            for (_, paras) in lists(tree, tree.kids(n)) {
                let blocks = read_paragraphs(ctx, mapper, tree, &paras);
                if blocks.iter().any(|b| matches!(b, Block::Paragraph(p) if !p.plain().trim().is_empty())) {
                    out.after.extend(blocks);
                }
            }
        }
    }
}

/// The text of a caption: the paragraphs of the lists directly under an object's control.
fn caption_text(ctx: &mut Ctx, mapper: &Mapper, tree: &Tree, nodes: &[usize]) -> String {
    let mut parts = Vec::new();
    for (_, paras) in lists(tree, nodes) {
        for block in read_paragraphs(ctx, mapper, tree, &paras) {
            if let Block::Paragraph(p) = block {
                parts.push(p.plain().trim().to_string());
            }
        }
    }
    parts.retain(|p| !p.is_empty());
    parts.join(" ")
}

/// The shown size of a picture in a group: its SHAPE_COMPONENT parent's current size.
fn component_size(tree: &Tree, all: &[usize], pic: usize) -> Option<(i64, i64)> {
    let parent = all.iter().copied().find(|&n| tree.tag(n) == SHAPE_COMPONENT && tree.kids(n).contains(&pic))?;
    let d = tree.data(parent);
    // The top component repeats its control id.
    let at = if d.u32(0) == d.u32(4) { 8 } else { 4 };
    Some((i64::from(d.u32(at + 20)), i64::from(d.u32(at + 24))))
}

/// The bytes and a file name of a BinData item (1-based).
fn bin_data(ctx: &mut Ctx, index: usize) -> Option<(Vec<u8>, String)> {
    if let Some(found) = ctx.pictures.get(&index) {
        return found.clone();
    }
    let found = (|| {
        let item = ctx.bins.get(index.checked_sub(1)?)?.clone();
        if item.link {
            return None;
        }
        let id = if item.id == 0 { index as u16 } else { item.id };
        let names = [format!("/BinData/BIN{id:04X}.{}", item.ext), format!("/BinData/BIN{id:04x}.{}", item.ext), format!("/BinData/Bin{id:04X}.{}", item.ext)];
        let mut raw = None;
        let mut name = String::new();
        for n in &names {
            if let Some(data) = stream(&mut ctx.cfb, n) {
                raw = Some(data);
                name = n.clone();
                break;
            }
        }
        if raw.is_none() {
            // Any stream with this number, whatever its extension.
            let prefix = format!("bin{id:04x}.");
            let entry = ctx.cfb.read_storage("/BinData").ok()?.find(|e| e.name().to_ascii_lowercase().starts_with(&prefix)).map(|e| e.path().to_string_lossy().replace('\\', "/"));
            if let Some(path) = entry {
                raw = stream(&mut ctx.cfb, &path);
                name = path;
            }
        }
        let raw = raw?;
        let compressed = match item.compression {
            1 => true,
            2 => false,
            _ => ctx.compressed,
        };
        let bytes = if compressed { inflate(&raw).unwrap_or(raw) } else { raw };
        Some((bytes, name.to_ascii_lowercase()))
    })();
    ctx.pictures.insert(index, found.clone());
    found
}
