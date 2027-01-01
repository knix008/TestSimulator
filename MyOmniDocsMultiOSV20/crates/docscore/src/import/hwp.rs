//! HWP 5.0 binary documents (.hwp): a compound file with FileHeader, DocInfo, BodyText/SectionN
//! and BinData streams; DocInfo and the sections are lists of tagged records, usually
//! raw-deflate compressed.

/// The drawing objects (the records under their controls).
#[path = "hwp_drawing.rs"]
mod drawing;
pub use drawing::times;

use super::hwpdoc::{self, CharShape, Fill, Header, LineKind, Mapper, ParaOut, ParaShape, StyleDef, LANGS};
use crate::model::*;
use crate::util;
use std::collections::HashMap;
use std::io::{Cursor, Read};

pub const SIGNATURE: &[u8] = b"HWP Document File";

/// A bullet that is a picture, until that is read (its number in BinData goes after this).
const PICTURE_BULLET: &str = "\u{0}picture:";

// DocInfo tags.
const BIN_DATA: u16 = 18;
const FACE_NAME: u16 = 19;
const BORDER_FILL: u16 = 20;
const CHAR_SHAPE: u16 = 21;
const TAB_DEF: u16 = 22;
const NUMBERING: u16 = 23;
const BULLET: u16 = 24;
const PARA_SHAPE: u16 = 25;
const STYLE: u16 = 26;
const ID_MAPPINGS: u16 = 17;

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
const TABLE: u16 = 77;

/// A control id as the format writes it ('t','b','l',' ' → 0x74626C20).
pub const fn ctrl_id(id: &[u8; 4]) -> u32 {
    ((id[0] as u32) << 24) | ((id[1] as u32) << 16) | ((id[2] as u32) << 8) | id[3] as u32
}

// Tracked changes and comments.
const PARA_RANGE_TAG: u16 = 70;
const CTRL_DATA: u16 = 87;
const MEMO_LIST: u16 = 93;
const TRACK_CHANGE: u16 = 96;
const TRACK_CHANGE_AUTHOR: u16 = 97;
const MEMO_EXTENDED: u16 = 0x65;

const SECD: u32 = ctrl_id(b"secd");
const COLD: u32 = ctrl_id(b"cold");
const TBL: u32 = ctrl_id(b"tbl ");
const GSO: u32 = ctrl_id(b"gso ");
const EQED: u32 = ctrl_id(b"eqed");
const FORM: u32 = ctrl_id(b"form");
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
const BOOKMARK: u32 = ctrl_id(b"bokm");
const TCPS: u32 = ctrl_id(b"tcps");
const TDUT: u32 = ctrl_id(b"tdut");
const TCMT: u32 = ctrl_id(b"tcmt");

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
    /// Where a linked file is.
    path: String,
}

struct Ctx<'a> {
    cfb: Cfb<'a>,
    compressed: bool,
    bins: Vec<BinItem>,
    /// A section has its background on its first page only.
    first_fill: bool,
    pictures: HashMap<usize, Option<(Vec<u8>, String)>>,
    footnotes: Vec<Note>,
    endnotes: Vec<Note>,
    /// The headers and footers read so far (hwpbands.rs).
    bands: crate::hwpbands::Bands,
    /// The setup of the section being read, and the section's text that is done (above new columns).
    page: PageSetup,
    done: Vec<hwpdoc::SectionRead>,
    /// The paragraph being read is the section's first; new columns start at the one being read.
    first: bool,
    new_columns: Option<PageSetup>,
    /// The page's border fill: id, the room outside it, from the text; the numbering of the headings.
    fill: (usize, i64, bool),
    outline: usize,
    /// What the first page of the section hides.
    hide: u32,
    /// The shapes of footnotes and endnotes (of the first section), and the section's master pages.
    notes: Vec<crate::hwplook::NoteShape>,
    masters: Vec<(&'static str, Vec<Block>)>,
    /// Where the page number stands of its own (1 to 10) and what is beside it.
    page_number: Option<(usize, String)>,
    /// The ids of the content controls read so far.
    controls: Vec<String>,
    /// The comments and tracked changes (hwpmarks.rs).
    inside: crate::hwpmarks::Inside,
    /// The paragraph and line the next table stands in.
    host: super::hwp_table::Host,
    /// What our own writer kept of the objects (hwp_object::Own).
    owned: super::hwp_object::Owned,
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
    if flags & 0x10 != 0 {
        return Err("this HWP document is protected by a rights service (DRM) and cannot be opened".into());
    }
    // Made for distribution: its text stands elsewhere, with its key (hwp_lock.rs).
    let locked = flags & 0x4 != 0;
    let compressed = flags & 0x1 != 0;
    let decode = |data: Vec<u8>| if compressed { inflate(&data).unwrap_or(data) } else { data };

    let doc_info = stream(&mut cfb, "/DocInfo").map(decode).ok_or("the HWP DocInfo stream is missing")?;
    let (mut header, bins) = read_doc_info(&records(&doc_info));
    // (In files of 5.0.2.4 a one there says nothing: those letters are not struck through.)
    if version == 0x0500_0204 {
        header.chars.iter_mut().filter(|c| c.strike_code == 1).for_each(|c| (c.strike, c.double_strike) = (false, false));
    }
    let pictured: Vec<(usize, usize)> = header.bullets.iter().filter_map(|(id, f)| Some((*id, f.strip_prefix(PICTURE_BULLET)?.parse().ok()?))).collect();
    let mut bullet_pictures = HashMap::new();
    for (id, picture) in pictured {
        let found = bin_data_of(&mut cfb, &bins, compressed, picture);
        header.bullets.insert(id, super::hwp_object::bullet(found.as_ref()));
        bullet_pictures.insert(picture, found);
    }
    let header = header;
    let mapper = Mapper::new(&header);
    let mut doc = Document::new();
    read_summary(&mut cfb, &mut doc);
    let mut ctx = Ctx { cfb, compressed, bins, pictures: bullet_pictures, footnotes: Vec::new(), endnotes: Vec::new(), bands: Default::default(), page: PageSetup::a4(), done: Vec::new(), first: true, new_columns: None, fill: (0, 0, false), outline: 0, hide: 0, notes: Vec::new(), masters: Vec::new(), page_number: None, controls: Vec::new(), inside: Default::default(), host: Default::default(), owned: Default::default(), first_fill: false };
    ctx.owned = stream(&mut ctx.cfb, super::hwp_object::OWN_STREAM).and_then(|d| serde_json::from_slice(&d).ok()).unwrap_or_default();
    ctx.inside.changes = read_changes(&records(&doc_info));

    let mut section = 0;
    let mut sections = Vec::new();
    while let Some(data) = stream(&mut ctx.cfb, &format!("/{}/Section{section}", if locked { "ViewText" } else { "BodyText" })) {
        let data = if locked { super::hwp_lock::open(&data).unwrap_or(data) } else { data };
        let data = if compressed { inflate(&data).unwrap_or(data) } else { data };
        let recs = records(&data);
        let tree = Tree::new(&recs);
        ctx.first = true;
        if let Some(p) = recs.iter().find(|r| r.tag == PAGE_DEF) {
            let v = |at: usize| Bytes(&p.data).i32(at);
            let wide = if Bytes(&p.data).u32(36) & 1 != 0 { v(4).max(v(0)) } else { v(0) };
            mapper.width.set((wide - v(8) - v(12) - v(32)).max(7200) as f32 / hwpdoc::UNIT_PT);
        }
        ctx.page.continuous = false;
        (ctx.page.x.restart, ctx.page.start_number) = (false, 1);
        let mut blocks = Vec::new();
        let mut below = hwpdoc::LineBelow::default();
        let mut places = super::hwp_lines::Places::default();
        for &node in tree.roots.iter().filter(|n| recs[**n].tag == PARA_HEADER) {
            let lines = tree.kids(node).iter().find(|k| tree.tag(**k) == PARA_LINE_SEG).map(|k| tree.data(*k)).filter(|d| d.0.len() >= 36).map(|d| (d.i32(4).into(), d.i32(d.0.len() / 36 * 36 - 32).into()));
            let at = tree.kids(node).iter().find(|k| tree.tag(**k) == PARA_LINE_SEG).map(|k| tree.data(*k)).filter(|d| d.0.len() >= 36).map(|d| (d.i32(4).into(), i64::from(d.i32(8)) + i64::from(d.i32(20))));
            ctx.bands.paragraph(!ctx.first && tree.data(node).u8(11) & 0x04 != 0, lines);
            let mut read = read_paragraph(&mut ctx, &mapper, &tree, node);
            if let Some(mut page) = ctx.new_columns.take() {
                hwpdoc::column_change(&mut page, &mut read);
                let page = std::mem::replace(&mut ctx.page, page);
                ctx.done.push(hwpdoc::SectionRead { page, blocks: std::mem::take(&mut blocks) });
                below = Default::default();
                places.columns();
            }
            below.paragraph(&mut blocks, &read, at);
            let lines = tree.kids(node).iter().find(|k| tree.tag(**k) == PARA_LINE_SEG).map(|k| tree.data(*k));
            places.paragraph(&mut read, &lines.map_or_else(Vec::new, |d| (0..d.0.len() / 36).map(|i| (d.i32(i * 36 + 4).into(), i64::from(d.i32(i * 36 + 8)) + i64::from(d.i32(i * 36 + 20)))).collect()));
            blocks.extend(read);
            ctx.first = false;
        }
        read_memo_texts(&mut ctx, &mapper, &tree);
        (ctx.inside.ins, ctx.inside.del) = (None, None);
        let (fill, space, inside) = ctx.fill;
        let from = sections.len();
        sections.append(&mut ctx.done);
        sections.push(hwpdoc::SectionRead { page: ctx.page.clone(), blocks });
        places.finish(sections[from..].iter_mut().map(|s| &mut s.blocks[..]));
        let mut own = ctx.bands.section(from, &mut doc);
        if let Some((place, side)) = ctx.page_number.take() {
            let name = ["", "TOP_LEFT", "TOP_CENTER", "TOP_RIGHT", "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT", "TOP_OUTSIDE", "BOTTOM_OUTSIDE", "TOP_LEFT", "BOTTOM_LEFT"].get(place).copied().unwrap_or("");
            hwpdoc::page_number(&mut own, sections[from..].iter_mut().map(|s| &mut s.blocks[..]), name, &side);
        }
        // (Of what the first page hides: what there is.)
        let numbers = own.header.iter().chain(&own.footer).flatten().any(|b| matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Field { field } if field == "page"))));
        let shown = (if ctx.masters.is_empty() { 0 } else { 4 }) | (if mapper.has_borders(fill) { 8 } else { 0 }) | (if mapper.fill_color(fill).is_empty() { 0 } else { 16 }) | (if numbers { 32 } else { 0 });
        hwpdoc::hide_first(&mut sections[from].blocks, std::mem::take(&mut ctx.hide) & shown);
        sections[from].page.x.own = Some(Box::new(own));
        sections[from].page.x.master = Some(crate::hwplook::master_html(std::mem::take(&mut ctx.masters)));
        let picture = mapper.h.fills.get(&fill).and_then(|f| Some(f.x.picture.as_ref()?.src.clone())).and_then(|src| bin_data(&mut ctx, src.parse().ok()?)).map(|(bytes, name)| util::data_url(&bytes, &name));
        for s in &mut sections[from..] {
            hwpdoc::page_fill(&mapper, &mut doc, &mut s.page, (fill, space, inside), picture.clone());
        }
        section += 1;
        if section > 256 {
            break;
        }
    }
    if section == 0 {
        return Err("the HWP document has no body text".into());
    }
    ctx.bands.finish(&doc, sections.iter_mut().map(|s| &mut s.page));
    hwpdoc::join_sections(&mut doc, sections);
    if let Some(levels) = header.numberings.get(&ctx.outline).filter(|_| header.paras.iter().any(|p| p.head == 1)) {
        doc.look.x.outline = hwpdoc::outline_of(levels);
    }
    doc.look.x.half_spaces = hwpdoc::half_spaces(&header.chars);
    doc.look.x.lists_in_text = true;
    if locked {
        doc.protection.mode = "readOnly".into();
    }
    doc.footnotes = ctx.footnotes;
    doc.endnotes = ctx.endnotes;
    if let [foot, end, ..] = &ctx.notes[..] {
        doc.look.x.notes = crate::hwplook::note_look(foot, end, (mapper.width.get() * hwpdoc::UNIT_PT) as i64, !doc.endnotes.is_empty());
    }
    let replies = stream(&mut ctx.cfb, "/MemoExtended").map(decode).map(|d| read_replies(&records(&d))).unwrap_or_default();
    if ctx.first_fill && (!doc.look.page_color.is_empty() || !doc.look.x.picture.is_empty()) {
        doc.look.x.background_pages = "first".into();
    }
    ctx.inside.finish(&mut doc, &replies);
    mapper.finish(&mut doc);
    crate::textflow::gather(&mut doc);
    super::hwp_lines::number(&mut doc);
    if let Some(script) = stream(&mut ctx.cfb, "/Scripts/DefaultJScript").map(decode) {
        super::hwp_form::lists_from(&mut doc, &super::hwp_form::script_words(&script));
    }
    if doc.blocks.is_empty() {
        doc.blocks.push(Block::para("p", ""));
    }
    Ok(doc)
}

/// The tracked changes of the document: their number (from 1) → insertion or deletion, author and date.
fn read_changes(recs: &[Record]) -> HashMap<String, (bool, Change)> {
    let authors: Vec<String> = recs
        .iter()
        .filter(|r| r.tag == TRACK_CHANGE_AUTHOR)
        .map(|r| {
            let d = Bytes(&r.data);
            let units: Vec<u16> = (0..(d.u32(0) as usize).min(512)).map(|k| d.u16(4 + k * 2)).collect();
            String::from_utf16_lossy(&units)
        })
        .collect();
    let mut out = HashMap::new();
    for (k, r) in recs.iter().filter(|r| r.tag == TRACK_CHANGE).enumerate() {
        let d = Bytes(&r.data);
        // (Other kinds: changes of the look, which the text keeps as it is.)
        let kind = d.u32(0);
        if kind == 0x10 || kind == 0x11 {
            let date = crate::hwpmarks::date_text([d.u16(4), d.u16(6), d.u16(8), d.u16(10), d.u16(12), 0]);
            let author = authors.get(usize::from(d.u16(14)).wrapping_sub(1)).cloned().unwrap_or_default();
            out.insert((k + 1).to_string(), (kind == 0x10, Change { author, date, ..Default::default() }));
        }
    }
    out
}

/// Which comments are answers: pairs of a comment's field id and the one it answers.
fn read_replies(recs: &[Record]) -> Vec<(u32, u32)> {
    let Some(r) = recs.iter().find(|r| r.tag == MEMO_EXTENDED) else { return Vec::new() };
    let d = Bytes(&r.data);
    (0..(d.u32(0) as usize).min(r.data.len() / 8)).map(|k| (d.u32(4 + k * 8), d.u32(8 + k * 8))).collect()
}

/// The texts of the comments stand after the section's last paragraph, each under its number.
fn read_memo_texts(ctx: &mut Ctx, mapper: &Mapper, tree: &Tree) {
    let Some(&last) = tree.roots.last() else { return };
    let mut texts: Vec<(u32, Vec<usize>)> = Vec::new();
    for &k in tree.kids(last) {
        match tree.tag(k) {
            MEMO_LIST => texts.push((tree.data(k).u32(0), Vec::new())),
            PARA_HEADER => {
                if let Some(t) = texts.last_mut() {
                    t.1.push(k);
                }
            }
            _ => {}
        }
    }
    for (number, paras) in texts {
        let blocks = read_paragraphs(ctx, mapper, tree, &paras);
        ctx.inside.text(number, &blocks);
    }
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
                    let (full, next) = b.string(2);
                    item.path = if full.is_empty() { b.string(next).0 } else { full };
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
            TAB_DEF => h.tabs.push(crate::hwplook::read_tabs(&rec.data)),
            NUMBERING => {
                let mut levels = Vec::new();
                let mut at = 0;
                let id = h.numberings.len() + 1;
                for k in 0..7 {
                    let format = crate::hwpfields::number_of_code((b.u32(at) >> 5) & 0xF);
                    let (text, next) = b.string(at + 12);
                    if b.has(at + 12) && b.u32(at + 8) < 0xFFFF {
                        h.number_chars.insert((id, k), b.u32(at + 8) as usize);
                    }
                    levels.push(crate::pagex::NumLevel { format: crate::hwpfields::level_format(format, &text, k), text: text.replace('^', "%"), start: 0 });
                    at = next;
                }
                at += 2;
                for (k, l) in levels.iter_mut().enumerate().filter(|_| b.has(at)) {
                    l.start = Some(b.u32(at + k * 4)).filter(|s| *s > 1 && *s < 10000).unwrap_or(0);
                }
                h.numberings.insert(id, levels);
            }
            BULLET => {
                let sign = char::from_u32(u32::from(b.u16(12))).unwrap_or('●');
                let id = h.bullets.len() + 1;
                let picture = b.u8(21);
                h.bullets.insert(id, if b.u32(14) != 0 && picture > 0 { format!("{PICTURE_BULLET}{picture}") } else { hwpdoc::bullet_format(&sign.to_string()) });
            }
            CHAR_SHAPE => h.chars.push(char_shape(&b)),
            PARA_SHAPE => h.paras.push(para_shape(&b)),
            STYLE => {
                let (name, next) = b.string(0);
                let (eng_name, next) = b.string(next);
                let prop = b.u8(next);
                h.styles.push(StyleDef { name, eng_name, is_char: prop & 0x7 == 1, next: usize::from(b.u8(next + 1)), para: usize::from(b.u16(next + 4)), chars: usize::from(b.u16(next + 6)) });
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
    let line = |at: usize, none: &str| match b.u8(at) {
        0 => none.to_string(),
        kind => crate::cellborders::line(util::mm_to_pt(crate::hwpfields::WIDTHS[usize::from(b.u8(at + 1)).min(15)]), crate::tablefx::style_of_number(kind), &hwpdoc::colorref(b.u32(at + 2))),
    };
    let order = [2usize, 1, 3, 0].map(|k| 2 + k * 6);
    let mut x = super::hwp_table::cross(b.u16(0), &line(26, ""));
    x.set_kinds([order[0], order[1], order[2], order[3], 26].map(|at| crate::tablefx::kind_of_number(b.u8(at))));
    let mut fill = Fill { borders, color: String::new(), sides: order.map(|at| line(at, "none")).to_vec(), x };
    let kind = b.u32(32);
    let mut at = 36;
    if kind & 1 != 0 {
        let color = b.u32(at);
        if color >> 24 == 0 {
            fill.color = hwpdoc::colorref(color);
        }
        if let Some(name) = usize::try_from(b.i32(at + 8)).ok().and_then(|k| crate::export::hwpplan::HATCHES.get(k)) {
            (fill.x.pattern, fill.x.pattern_color) = (name.to_string(), hwpdoc::colorref(b.u32(at + 4)));
        }
        at += 12;
    }
    if kind & 4 != 0 {
        let n = |k: usize| b.i32(at + 1 + k * 4) as f32;
        let count = b.u32(at + 17).min(64) as usize;
        let mut g = crate::tablefx::Gradient { kind: ["", "", "radial", "cone", "square"].get(usize::from(b.u8(at))).copied().unwrap_or("").into(), angle: n(0), cx: n(1), cy: n(2), steps: n(3), ..Default::default() };
        at += 21;
        if count > 2 {
            g.stops = crate::tablefx::stops((0..count).map(|k| b.i32(at + k * 4) as f32).collect());
            at += count * 4;
        }
        g.colors = (0..count).map(|k| hwpdoc::colorref(b.u32(at + k * 4))).collect();
        at += count * 4;
        // (The picture's part comes between the colours and their middle.)
        let end = if kind & 2 != 0 { at + 6 } else { at };
        g.middle = if b.u32(end) > 0 { f32::from(b.u8(end + 4)) } else { 0.0 };
        if g.middle == 50.0 {
            g.middle = 0.0;
        }
        fill.x.gradient = (count > 0).then_some(g);
    }
    if kind & 2 != 0 {
        let mode = crate::tablefx::PICTURE_MODES.iter().find(|m| m.2 == b.u8(at)).map_or("", |m| m.0);
        // (Contrast comes first here.)
        fill.x.picture = Some(crate::tablefx::CellPicture { src: b.u16(at + 4).to_string(), mode: mode.into(), brightness: f32::from(b.u8(at + 2) as i8), contrast: f32::from(b.u8(at + 1) as i8), effect: b.u8(at + 3) });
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
    c.font_space = b.u32(46) & (1 << 25) != 0;
    c.height = b.i32(42);
    let prop = b.u32(46);
    c.italic = prop & 0x1 != 0;
    c.bold = prop & 0x2 != 0;
    // (1 below, 3 above the letters.)
    c.overline = (prop >> 2) & 0x3 == 3;
    if (prop >> 2) & 0x3 == 1 {
        c.underline = hwpdoc::underline_kind((prop >> 4) & 0xF).to_string();
        c.line_color = hwpdoc::text_color(hwpdoc::colorref(b.u32(56)));
    }
    c.sup = prop & (1 << 15) != 0;
    c.sub = prop & (1 << 16) != 0;
    c.strike_code = ((prop >> 18) & 0x7) as u8;
    // (Line kinds past 12 are the marks of other things.)
    c.strike = c.strike_code != 0 && (prop >> 26) & 0xF <= 12;
    c.double_strike = c.strike && (7..=10).contains(&((prop >> 26) & 0xF));
    c.emphasis = crate::hwpfields::mark_of_number(((prop >> 21) & 0xF) as u8);
    c.outline = (prop >> 8) & 0x7 != 0;
    c.emboss = prop & (1 << 13) != 0;
    c.engrave = prop & (1 << 14) != 0;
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
            4 => "distribute",
            5 => "divide",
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
        latin_letters: (prop >> 5) & 3 == 2,
        valign: ((prop >> 20) & 0x3) as u8,
        no_line_numbers: false,
        joined: prop & (1 << 28) != 0,
        tight: ((prop >> 9) & 0x7F) as u8,
        one_line: b.has(45) && b.u32(42) & 3 == 1,
        tab: usize::from(b.u16(28)),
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
    // (Columns told in a box, a cell or a header are of no meaning to the page around it.)
    let page = ctx.page.clone();
    let columns = ctx.new_columns.take();
    let mut out = Vec::new();
    for &p in paras {
        out.extend(read_paragraph(ctx, mapper, tree, p));
    }
    crate::pagex::copy_columns(&mut ctx.page, &page);
    ctx.new_columns = columns;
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
    out.base_size = mapper.base_size(&style_id);
    let mut lead = Vec::new();
    if breaks & 0x04 != 0 || mapper.page_break_before(para_shape) {
        lead.push(Block::PageBreak);
    } else if breaks & 0x08 != 0 {
        lead.push(Block::ColumnBreak);
    }

    let mut text: Vec<u16> = Vec::new();
    let mut shapes: Vec<(usize, usize)> = Vec::new();
    let mut controls: Vec<usize> = Vec::new();
    // Where each line starts and the space under it.
    let mut lines: Vec<(usize, i32)> = Vec::new();
    // The tracked insertions and deletions: from, to, number.
    let mut changes: Vec<(usize, usize, u32)> = Vec::new();
    for &k in tree.kids(node) {
        let d = tree.data(k);
        match tree.tag(k) {
            PARA_TEXT => text = (0..d.0.len() / 2).map(|i| d.u16(i * 2)).collect(),
            PARA_CHAR_SHAPE => shapes = (0..d.0.len() / 8).map(|i| (d.u32(i * 8) as usize, d.u32(i * 8 + 4) as usize)).collect(),
            PARA_LINE_SEG => lines = (0..d.0.len() / 36).map(|i| (d.u32(i * 36) as usize, d.i32(i * 36 + 20))).collect(),
            CTRL_HEADER => controls.push(k),
            PARA_RANGE_TAG => changes = (0..d.0.len() / 12).map(|i| (d.u32(i * 12) as usize, d.u32(i * 12 + 4) as usize, d.u32(i * 12 + 8))).filter(|c| matches!(c.2 >> 24, 0x10 | 0x11)).collect(),
            _ => {}
        }
    }
    (ctx.inside.ins, ctx.inside.del) = (None, None);
    out.over = ctx.inside.over();
    let shape_at = |pos: usize| shapes.iter().take_while(|(start, _)| *start <= pos).last().map(|(_, id)| *id).unwrap_or(0);

    let mut controls = controls.into_iter();
    let mut link = String::new();
    let mut run = String::new();
    let mut run_shape = usize::MAX;
    let flush = |out: &mut ParaOut, run: &mut String, shape: usize, link: &str| {
        if !run.is_empty() {
            for (text, mut marks) in mapper.pieces(shape, &style_id, run, &mut out.slot) {
                marks.link = link.to_string();
                // (A link of these formats looks as its letters say, not blue as such.)
                if !link.is_empty() && marks.color.is_empty() {
                    marks.color = "#000000".into();
                }
                out.text(&text, &marks);
            }
            run.clear();
        }
    };
    let mut i = 0;
    while i < text.len() {
        let c = text[i];
        let shape = shape_at(i);
        if !changes.is_empty() {
            let at = |inserted: bool| {
                let (_, _, tag) = changes.iter().rev().find(|(a, z, tag)| (*a..*z).contains(&i) && (tag >> 24 == 0x10) == inserted)?;
                ctx.inside.changes.get(&(tag & 0xFF_FFFF).to_string()).filter(|c| c.0 == inserted).map(|c| c.1.clone())
            };
            let (ins, del) = (at(true), at(false));
            if ins != out.over.ins || del != out.over.del {
                flush(&mut out, &mut run, run_shape, &link);
                (out.over.ins, out.over.del) = (ins.clone(), del.clone());
                (ctx.inside.ins, ctx.inside.del) = (ins, del);
            }
        }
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
                // (A comment's end has a look of its own.)
                let memo = text.get(i + 1) == Some(&0x6D65) && text.get(i + 2).is_some_and(|u| u & 0xFF == 0x25 && u >> 8 == 0);
                if let Some(crate::hwpmarks::Kind::Memo(id)) = ctx.inside.end(&format!("{:x}", u32::from(text[i + 1]) | u32::from(*text.get(i + 2).unwrap_or(&0)) << 16), memo) {
                    crate::hwpmarks::Inside::anchor(&id, &mut out.inlines);
                    out.over = ctx.inside.over();
                    i += 8;
                    continue;
                }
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
                        let (letters, own) = crate::hwpsigns::overlapped(&letters);
                        let shape_of = match crate::hwpfields::circle_of_number(d.u8(at)) { "" => own, said => said };
                        let marks = crate::hwpfields::overlapped(shape_of, d.u8(at + 2) == 1, &letters, mapper.marks(shape, &style_id, &letters));
                        out.text(&letters, &marks);
                        i += 8;
                        continue;
                    }
                    if d.u32(0) == TBL {
                        let gap = lines.iter().take_while(|l| l.0 <= i).last().map_or(0, |l| l.1);
                        ctx.host = mapper.host(para_shape, gap as f32 / hwpdoc::UNIT_PT);
                    }
                    control(ctx, mapper, tree, ctrl, &mut out, &mut link);
                    out.over = ctx.inside.over();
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
    if !out.has_text() {
        mapper.mark(&mut out.template, shape_at(0));
    }
    lead.extend(out.finish());
    lead
}

/// The name a control has in the data under it (a bookmark's, a field's).
fn own_name(tree: &Tree, node: usize) -> String {
    tree.kids(node).iter().find(|k| tree.tag(**k) == CTRL_DATA).map(|k| tree.data(*k)).filter(|d| d.u16(0) == 0x021B && d.u16(6) == 0x4000).map(|d| d.string(10).0).unwrap_or_default()
}

fn control(ctx: &mut Ctx, mapper: &Mapper, tree: &Tree, node: usize, out: &mut ParaOut, link: &mut String) {
    let d = tree.data(node);
    let id = d.u32(0);
    if id >> 24 == u32::from(b'%') && !matches!(id, CLK | FORMULA | HLK) {
        let (command, at) = d.string(9);
        let name = own_name(tree, node);
        if ctx.inside.field(&command, "", d.u32(at), d.u32(at + 4), if command.starts_with("MEMO/") { "memo" } else { "" }) {
            ctx.inside.say(|c| c.done = name == "resolved");
        } else {
            ctx.inside.begin(crate::hwpmarks::Kind::Other, "");
        }
        return;
    }
    if matches!(id, CLK | FORMULA | HLK) {
        ctx.inside.begin(crate::hwpmarks::Kind::Other, &format!("{id:x}"));
    }
    match id {
        BOOKMARK => {
            if out.template.bookmark.is_empty() {
                out.template.bookmark = own_name(tree, node);
            }
        }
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
            mapper.outline(ctx.outline);
            ctx.hide = d.u32(4) & 0x3C;
            if d.u32(4) & 0x100 != 0 {
                ctx.page.x.border_pages = "first".into();
            }
            ctx.first_fill |= d.u32(4) & 0x200 != 0;
            if ctx.notes.is_empty() {
                ctx.notes = tree.kids(node).iter().filter(|&&k| tree.tag(k) == FOOTNOTE_SHAPE).map(|&k| crate::hwplook::read_note_shape(&tree.recs[k].data)).collect();
            }
            let masters = lists(tree, tree.kids(node));
            let names = crate::hwplook::master_names(d.u32(4), &masters.iter().map(|m| u32::from(tree.data(m.0).u16(18))).collect::<Vec<_>>());
            for (name, (_, paras)) in names.into_iter().zip(masters) {
                let blocks = read_paragraphs(ctx, mapper, tree, &paras);
                if !name.is_empty() {
                    ctx.masters.push((name, blocks));
                }
            }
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
            page.x.column_kind = crate::pagex::column_kind_of_hwp(prop).into();
            let kind = d.u8(line);
            (page.x.column_rule_style, page.x.column_rule_width, page.x.column_rule_color) = if page.column_line {
                let color = hwpdoc::colorref(d.u32(line + 2));
                (crate::pagex::COLUMN_RULES.iter().find(|k| k.1 == kind).map_or("", |k| k.0).into(), crate::pagex::hwp_width_pt(usize::from(d.u8(line + 1))), if color == "#000000" { String::new() } else { color })
            } else {
                (String::new(), 0.0, String::new())
            };
            if ctx.first {
                ctx.page = page;
            } else {
                (page.continuous, page.x.title_page, page.x.restart) = (true, false, false);
                ctx.new_columns = Some(page);
            }
        }
        TCMT => {
            let mut blocks = Vec::new();
            for (_, paras) in lists(tree, tree.kids(node)) {
                blocks.extend(read_paragraphs(ctx, mapper, tree, &paras));
            }
            ctx.inside.explain(&blocks, &mut out.inlines);
        }
        NWNO => {
            if let Some((what, ..)) = crate::export::hwpplan::COUNTED.iter().find(|c| c.1 == d.u32(4) & 0xF) {
                out.inlines.push(Inline::Field { field: format!("newnum:{what}:{}", d.u16(8)) });
            }
        }
        PGHD => out.inlines.push(Inline::Field { field: crate::export::hwpplan::hidden_names(d.u32(4) & 0x3F) }),
        PGNP => {
            ctx.page.x.number_format = hwpdoc::page_format(crate::hwpfields::number_of_code(d.u32(4) & 0xFF));
            let side = [14, 10].iter().filter_map(|at| char::from_u32(u32::from(d.u16(*at)))).find(|c| *c > ' ').map(String::from).unwrap_or_default();
            ctx.page_number = Some(((d.u32(4) >> 8) as usize & 0xF, side));
        }
        TBL => {
            let table = table(ctx, mapper, tree, node);
            out.table(table);
        }
        GSO | EQED | FORM => drawing::object(ctx, mapper, tree, node, out),
        HEAD | FOOT => {
            let apply = d.u32(4) & 0x3;
            let mut blocks = Vec::new();
            for (_, paras) in lists(tree, tree.kids(node)) {
                blocks.extend(read_paragraphs(ctx, mapper, tree, &paras));
            }
            out.inlines.extend(ctx.bands.take(id == FOOT, apply.min(2), blocks));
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
            } else if d.u32(4) & 0xF == 6 {
                out.inlines.push(Inline::Field { field: "pages".into() });
            } else if let Some(label) = super::hwp_table::number_label(d.u32(4) & 0xF) {
                out.inlines.push(Inline::Field { field: format!("seq:{label}:{}", d.u16(8)) });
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
            if let Some(name) = link.strip_prefix('?') {
                *link = format!("#{name}");
            }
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
    use super::hwp_table::{RawCaption, RawCell, RawPlace, RawTable};
    let host = std::mem::take(&mut ctx.host);
    let obj = tree.data(node);
    let long = |d: &Bytes, at: usize| i64::from(d.i32(at));
    let room = |d: &Bytes, at: usize| [0, 2, 4, 6].map(|k| i64::from(d.u16(at + k) as i16));
    let place = RawPlace { y: long(&obj, 8), x: long(&obj, 12), width: long(&obj, 16), height: long(&obj, 20), z: obj.i32(24), outer: room(&obj, 28), hold: obj.u32(40) != 0, alt: obj.string(44).0, ..RawPlace::of(obj.u32(4)) };
    let mut raw = RawTable { place, ..Default::default() };
    let kids = tree.kids(node).to_vec();
    // A caption's list comes before the TABLE record, the cells' after it.
    let split = kids.iter().position(|&k| tree.tag(k) == TABLE);
    if let Some(at) = split {
        let d = tree.data(kids[at]);
        raw.rows = usize::from(d.u16(4));
        (raw.split, raw.repeat) = ((d.u32(0) & 3).min(2) as u8, d.u32(0) & 4 != 0);
        raw.spacing = i64::from(d.u16(8) as i16).max(0);
        raw.pad = room(&d, 10);
        let after = 18 + raw.rows * 2;
        raw.fill = usize::from(d.u16(after));
        raw.zones = (0..usize::from(d.u16(after + 2)).min(4096))
            .map(|k| after + 4 + k * 10)
            .take_while(|at| d.has(at + 9))
            // (Start row, start column, end row, end column.)
            .map(|at| ([d.u16(at), d.u16(at + 2), d.u16(at + 4), d.u16(at + 6)], usize::from(d.u16(at + 8))))
            .collect();
    }
    let split = split.unwrap_or(0);
    for (list, paras) in lists(tree, &kids[..split]) {
        let d = tree.data(list);
        let blocks = read_paragraphs(ctx, mapper, tree, &paras);
        raw.caption.get_or_insert(RawCaption { side: (d.u32(8) & 3) as u8, full: d.u32(8) & 4 != 0, width: long(&d, 12), gap: i64::from(d.u16(16) as i16), valign: ((d.u32(4) >> 5) & 3) as u8, blocks: Vec::new() }).blocks.extend(blocks);
    }
    for (list, paras) in lists(tree, &kids[split..]) {
        let d = tree.data(list);
        let prop = d.u32(4);
        let flag = |bit: u32| prop & (1 << bit) != 0;
        let name: Vec<u16> = (0..usize::from(d.u16(49)).min(1024)).map_while(|k| d.has(52 + k * 2).then(|| d.u16(51 + k * 2))).collect();
        raw.cells.push(RawCell {
            col: usize::from(d.u16(8)),
            row: usize::from(d.u16(10)),
            colspan: u32::from(d.u16(12)),
            rowspan: u32::from(d.u16(14)),
            width: long(&d, 16),
            height: long(&d, 20),
            pad: flag(16).then(|| room(&d, 24)),
            protect: flag(17),
            heading: flag(18),
            in_form: flag(19),
            name: String::from_utf16_lossy(&name),
            direction: ["", "down", "vertical"].get((prop & 7) as usize).copied().unwrap_or("down"),
            wrap: ((prop >> 3) & 3) as u8,
            valign: ((prop >> 5) & 3) as u8,
            fill: usize::from(d.u16(32)),
            blocks: read_paragraphs(ctx, mapper, tree, &paras),
        });
    }
    let pictures: HashMap<String, String> = super::hwp_table::pictures(mapper, &raw).into_iter().filter_map(|src| bin_data(ctx, src.parse().ok()?).map(|(bytes, name)| (src, util::data_url(&bytes, &name)))).collect();
    super::hwp_table::table(mapper, raw, &host, &pictures)
}

/// The bytes and a file name of a BinData item (1-based).
fn bin_data(ctx: &mut Ctx, index: usize) -> Option<(Vec<u8>, String)> {
    if let Some(found) = ctx.pictures.get(&index) {
        return found.clone();
    }
    let found = bin_data_of(&mut ctx.cfb, &ctx.bins, ctx.compressed, index);
    ctx.pictures.insert(index, found.clone());
    found
}

fn bin_data_of(cfb: &mut Cfb, bins: &[BinItem], packed: bool, index: usize) -> Option<(Vec<u8>, String)> {
    {
        let item = bins.get(index.checked_sub(1)?)?.clone();
        if item.link {
            return None;
        }
        let id = if item.id == 0 { index as u16 } else { item.id };
        let names = [format!("/BinData/BIN{id:04X}.{}", item.ext), format!("/BinData/BIN{id:04x}.{}", item.ext), format!("/BinData/Bin{id:04X}.{}", item.ext)];
        let mut raw = None;
        let mut name = String::new();
        for n in &names {
            if let Some(data) = stream(cfb, n) {
                raw = Some(data);
                name = n.clone();
                break;
            }
        }
        if raw.is_none() {
            // Any stream with this number, whatever its extension.
            let prefix = format!("bin{id:04x}.");
            let entry = cfb.read_storage("/BinData").ok()?.find(|e| e.name().to_ascii_lowercase().starts_with(&prefix)).map(|e| e.path().to_string_lossy().replace('\\', "/"));
            if let Some(path) = entry {
                raw = stream(cfb, &path);
                name = path;
            }
        }
        let raw = raw?;
        let compressed = match item.compression {
            1 => true,
            2 => false,
            _ => packed,
        };
        let bytes = if compressed { inflate(&raw).unwrap_or(raw) } else { raw };
        Some((bytes, name.to_ascii_lowercase()))
    }
}
