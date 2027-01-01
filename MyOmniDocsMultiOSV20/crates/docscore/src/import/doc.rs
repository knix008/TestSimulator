//! DOC (97–2003) binary (.doc): the text through the piece table with its character and paragraph
//! properties (property pages, style sheet, fonts), sections and page setup, headers and footers,
//! footnotes and endnotes, tables (cell and row marks with the row definitions: widths, merged
//! cells, shading, borders), lists (the list tables, or markers written as text), pictures (the
//! Data stream's picture records), fields (merge fields, page numbers, hyperlinks…) and revision
//! marks. Field codes are hidden, their results shown when the field is not one the model knows.

#[path = "doc_object.rs"]
mod object;

use crate::export::doc::{sprm, T_AROUND, T_CELL_LINE, T_INDENT, T_LEFT, T_PLACE, T_SPACING};
use crate::lists::{self, Level};
use crate::model::*;
use std::collections::HashMap;
use std::io::Read;

pub fn read(bytes: &[u8]) -> crate::util::Result<Document> {
    let mut cfb = cfb::CompoundFile::open(std::io::Cursor::new(bytes)).map_err(|e| format!("not a 97-2003 binary document: {e}"))?;
    let word = stream(&mut cfb, "/WordDocument").ok_or("the WordDocument stream is missing")?;
    if word.len() < 0x1AA {
        return Err("the document is too short".into());
    }
    if u16_at(&word, 0) != 0xA5EC {
        return Err("this is not a 97-2003 binary document".into());
    }
    if u16_at(&word, 0x0A) & 0x0100 != 0 {
        // (A password opens it: the caller unlocks it first.)
        return Err(crate::crypt::NEED_PASSWORD.into());
    }
    let table_name = if u16_at(&word, 0x0A) & 0x0200 != 0 { "/1Table" } else { "/0Table" };
    let table = stream(&mut cfb, table_name).unwrap_or_default();
    let data = stream(&mut cfb, "/Data").unwrap_or_default();
    let mut reader = Reader::new(&word, &table, &data);
    if let Some(own) = stream(&mut cfb, crate::export::doc::OWN) {
        reader.objects.own = object::Own::read(&own, &word, &data);
    }
    let pool: Vec<String> = cfb.read_storage("/ObjectPool").map(|l| l.filter(|e| e.is_storage()).map(|e| e.name().to_string()).collect()).unwrap_or_default();
    for name in pool {
        let at = format!("/ObjectPool/{name}");
        let Some(id) = name.strip_prefix('_').and_then(|n| n.parse::<i64>().ok()) else { continue };
        let as_icon = stream(&mut cfb, &format!("{at}/\u{3}ObjInfo")).is_some_and(|v| v.first().is_some_and(|b| b & 0x40 != 0));
        if let Some(storage) = crate::embedded::taken(&mut cfb, &at) {
            reader.embeds.insert(id as u32, (storage, as_icon));
        }
    }
    let mut doc = reader.document();
    doc.meta.variables = reader.variables();
    read_summary(&mut cfb, &mut doc);
    Ok(doc)
}

fn stream(cfb: &mut cfb::CompoundFile<std::io::Cursor<&[u8]>>, name: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    cfb.open_stream(name).ok()?.read_to_end(&mut out).ok()?;
    Some(out)
}

fn u16_at(data: &[u8], i: usize) -> u16 {
    data.get(i..i + 2).map(|b| u16::from_le_bytes([b[0], b[1]])).unwrap_or(0)
}

fn u32_at(data: &[u8], i: usize) -> u32 {
    data.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).unwrap_or(0)
}

fn i16_of(v: &[u8]) -> i16 {
    v.get(..2).map(|b| i16::from_le_bytes([b[0], b[1]])).unwrap_or(0)
}

fn u16_of(v: &[u8]) -> u16 {
    i16_of(v) as u16
}

fn u32_of(v: &[u8]) -> u32 {
    v.get(..4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).unwrap_or(0)
}

fn pt(twips: i32) -> f32 {
    (twips as f32 / 20.0 * 100.0).round() / 100.0
}

fn mm(twips: i32) -> f32 {
    (twips as f32 / 56.692_913 * 10.0).round() / 10.0
}

fn colorref(v: u32) -> String {
    if v & 0xFF00_0000 != 0 {
        return String::new();
    }
    format!("#{:02x}{:02x}{:02x}", v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF)
}

fn ico(i: u8) -> String {
    crate::export::doc::ICO.get(usize::from(i)).map(|c| c.to_string()).unwrap_or_default()
}

/// A Brc80 border as CSS ("" when there is none).
fn brc80_css(v: u32) -> String {
    if v == 0 || v == 0xFFFF_FFFF || (v >> 8) & 0xFF == 0 {
        return String::new();
    }
    let color = ico(((v >> 16) & 0xFF) as u8);
    border_css(v & 0xFF, (v >> 8) & 0xFF, if color.is_empty() { "#000000".into() } else { color })
}

/// A Brc (colour, width, kind) border as CSS.
fn brc_css(v: &[u8]) -> String {
    if v.len() < 6 || v[5] == 0 || v[5] == 0xFF {
        return String::new();
    }
    let color = colorref(u32_of(v));
    border_css(u32::from(v[4]), u32::from(v[5]), if color.is_empty() { "#000000".into() } else { color })
}

fn border_css(eighths: u32, kind: u32, color: String) -> String {
    let style = match kind {
        3 => "double",
        6 => "dotted",
        7 | 8 | 9 | 22 => "dashed",
        _ => "solid",
    };
    format!("{}pt {style} {color}", eighths.max(2) as f32 / 8.0)
}

/// An Shd80 (foreground, background, pattern) as a colour.
fn shd80(v: u16) -> String {
    let (fore, back, pattern) = ((v & 0x1F) as u8, ((v >> 5) & 0x1F) as u8, v >> 10);
    match pattern {
        0 => ico(back),
        1 => ico(fore),
        _ => ico(if back != 0 { back } else { fore }),
    }
}

/// A Shd (foreground colour, background colour, pattern) as a colour.
fn shd(v: &[u8]) -> String {
    if v.len() < 10 {
        return String::new();
    }
    let pattern = u16_of(&v[8..]);
    if pattern == 1 { colorref(u32_of(v)) } else { colorref(u32_of(&v[4..])) }
}

/// The pattern of a Shd and its colour.
fn shd_pattern(v: &[u8]) -> (String, String) {
    let name = if v.len() < 10 { "" } else { crate::tablefx::shade_name(u16_of(&v[8..])) };
    let ink = if name.is_empty() { String::new() } else { colorref(u32_of(v)) };
    (name.into(), if name.is_empty() || !ink.is_empty() { ink } else { "#000000".into() })
}

/// Character properties of a run.
#[derive(Clone, Default)]
struct Chp {
    marks: Marks,
    special: bool,
    pic: Option<u32>,
    /// The number of an embedded file's storage, where it is not in the place of a picture's.
    object: Option<u32>,
    data: bool,
    hidden: bool,
    asian: String,
    istd: u16,
    ins_author: u16,
    del_author: u16,
    ins_date: u32,
    del_date: u32,
}

/// Paragraph (and, on a row mark, table row) properties.
#[derive(Clone, Default)]
struct Pap {
    istd: u16,
    jc: Option<u8>,
    left: Option<i32>,
    right: Option<i32>,
    first: Option<i32>,
    before: Option<i32>,
    after: Option<i32>,
    line: Option<(i16, bool)>,
    keep: bool,
    keep_next: bool,
    page_break_before: bool,
    bidi: bool,
    in_table: bool,
    ttp: bool,
    itap: u32,
    /// A paragraph that ends a cell, or a row, of a table in a cell.
    inner: (bool, bool),
    borders: [String; 4],
    shading: String,
    ilfo: u16,
    ilvl: u8,
    tabs: Vec<TabStop>,
    /// The letter of a drop cap: how many lines high.
    drop_cap: u8,
    // Table row.
    tdef: Option<Vec<u8>>,
    table_borders: Option<[bool; 6]>,
    cell_shading: Vec<String>,
    cell_patterns: Vec<(String, String)>,
    /// From which cell to which, the sides (top 1, left 2, bottom 4, right 8) and the room there.
    cell_rooms: Vec<(u8, u8, u8, i32)>,
    row_height: i32,
    header: bool,
    /// Rows are not broken; how far in the table is, the space between its cells, whether it floats
    /// (and at which side, how far from the text).
    keep_row: bool,
    indent: i32,
    spacing: i32,
    floats: bool,
    side: i16,
    dist: i32,
    /// Lines from corner to corner: from which cell to which, which one, its look.
    corners: Vec<(u8, u8, u8, String)>,
    table_jc: u16,
    x: crate::fmtx::ParaX,
    /// The room inside its borders (pt).
    space: f32,
}

struct Style {
    sti: u16,
    name: String,
    kind: u16,
    base: u16,
    pap: Vec<u8>,
    chp: Vec<u8>,
}

/// A field being read: its instruction, and where its result starts once the separator is read.
struct Frame {
    instr: String,
    result: Option<(usize, usize)>,
    /// The number of blocks when the field began (a table of contents replaces its entries).
    blocks: usize,
    /// The numbers an embedded file's storage may have.
    object: [Option<u32>; 2],
}

/// Marks of the empty run put where a field's result starts (so the result's runs stay apart).
fn result_start() -> Marks {
    Marks { comment: "\u{0}field".into(), ..Default::default() }
}

fn is_result_start(inline: &Inline) -> bool {
    matches!(inline, Inline::Text(run) if run.text.is_empty() && run.marks.comment == "\u{0}field")
}

/// TOC, INDEX, BIBLIOGRAPHY: (levels, label).
pub(crate) fn toc_field(instr: &str) -> Option<(u8, String)> {
    let upper = instr.trim().to_ascii_uppercase();
    if upper.starts_with("INDEX") {
        return Some((2, crate::export::INDEX.into()));
    }
    if upper.starts_with("BIBLIOGRAPHY") {
        return Some((2, crate::citation::BIBLIOGRAPHY.into()));
    }
    if upper.starts_with("TOA") {
        return Some((2, crate::export::AUTHORITIES.into()));
    }
    if !upper.starts_with("TOC") {
        return None;
    }
    let levels = instr.split("\\o").nth(1).and_then(|rest| rest.split('"').nth(1)).and_then(|range| range.split('-').nth(1)).and_then(|n| n.trim().parse::<u8>().ok()).unwrap_or(3).clamp(1, 9);
    let label = instr.split("\\c").nth(1).and_then(|rest| rest.split('"').nth(1)).unwrap_or("").trim().to_string();
    Some((levels, label))
}

#[derive(Default)]
struct Builder {
    blocks: Vec<Block>,
    /// The paragraph being read, split at page (or column) breaks.
    segments: Vec<Vec<Inline>>,
    /// Each break between segments: true for a column break.
    columns: Vec<bool>,
    /// Table being read: rows of cells, the cell's blocks.
    rows: Vec<(Vec<Vec<Block>>, Pap)>,
    cells: Vec<Vec<Block>>,
    cell: Vec<Block>,
    /// The tables round the one being read (it stands in a cell of the last of them).
    outer: Vec<Around>,
}

/// The rows, cells and blocks read of a table, while one in a cell of it is read.
type Around = (Vec<(Vec<Vec<Block>>, Pap)>, Vec<Vec<Block>>, Vec<Block>);

impl Builder {
    /// Reads on at the depth `deep` (1: a table of the text): inner tables end, or begin.
    fn at_depth(&mut self, deep: usize) {
        while self.outer.len() + 1 < deep {
            self.outer.push((std::mem::take(&mut self.rows), std::mem::take(&mut self.cells), std::mem::take(&mut self.cell)));
        }
        while self.outer.len() + 1 > deep.max(1) {
            let rows = std::mem::take(&mut self.rows);
            let rest: Vec<Block> = std::mem::take(&mut self.cells).into_iter().flatten().chain(std::mem::take(&mut self.cell)).collect();
            let Some(level) = self.outer.pop() else { break };
            (self.rows, self.cells, self.cell) = level;
            if !rows.is_empty() {
                self.cell.push(Block::Table(build_table(rows)));
            }
            self.cell.extend(rest);
        }
    }
}

struct Reader<'a> {
    word: &'a [u8],
    table: &'a [u8],
    data: &'a [u8],
    chars: Vec<u16>,
    /// Pieces: (first cp, cp after, fc, 8-bit).
    pieces: Vec<(usize, usize, usize, bool)>,
    chpx: Vec<(u32, u32, Vec<u8>)>,
    papx: Vec<(u32, u32, Vec<u8>)>,
    styles: Vec<Option<Style>>,
    fonts: Vec<String>,
    lists: Vec<(i32, Vec<Level>)>,
    lfos: Vec<i32>,
    /// What begins and ends at each place of the text (marks.rs).
    bookmarks: HashMap<usize, Vec<Inline>>,
    /// The letter of a drop cap that the next paragraph starts with.
    dropped: Option<(Vec<Inline>, u8)>,
    /// The size and font of the mark of the paragraph that ends.
    mark: (f32, String),
    /// A table of contents has just ended: the rest of its last paragraph, when empty, is its own.
    after_toc: bool,
    authors: Vec<String>,
    chp_cache: HashMap<usize, Chp>,
    footnote_refs: HashMap<usize, String>,
    endnote_refs: HashMap<usize, String>,
    frames: Vec<Frame>,
    /// Commented text of the main story: (first cp, cp after, comment id).
    comment_ranges: Vec<(usize, usize, String)>,
    objects: object::Objects,
    /// The storages of embedded files by their numbers, and whether an icon stands for each.
    embeds: HashMap<u32, (Vec<u8>, bool)>,
}

/// Field offsets in the FIB: (fc, lcb) of entry `index` of FibRgFcLcb97.
/// The format's packed date as "2026-12-19T09:30:00Z".
pub fn dttm_text(d: u32) -> String {
    if d == 0 {
        return String::new();
    }
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:00Z", 1900 + ((d >> 20) & 0x1FF), (d >> 16) & 0xF, (d >> 11) & 0x1F, (d >> 6) & 0x1F, d & 0x3F)
}

fn fclcb(word: &[u8], index: usize) -> (usize, usize) {
    let count = u16_at(word, 0x98) as usize;
    if index >= count {
        return (0, 0);
    }
    (u32_at(word, 0x9A + index * 8) as usize, u32_at(word, 0x9A + index * 8 + 4) as usize)
}

impl<'a> Reader<'a> {
    fn new(word: &'a [u8], table: &'a [u8], data: &'a [u8]) -> Self {
        let mut r = Reader {
            word,
            table,
            data,
            chars: Vec::new(),
            pieces: Vec::new(),
            chpx: Vec::new(),
            papx: Vec::new(),
            styles: Vec::new(),
            fonts: Vec::new(),
            lists: Vec::new(),
            lfos: Vec::new(),
            bookmarks: HashMap::new(),
            dropped: None,
            mark: Default::default(),
            after_toc: false,
            authors: Vec::new(),
            chp_cache: HashMap::new(),
            footnote_refs: HashMap::new(),
            endnote_refs: HashMap::new(),
            frames: Vec::new(),
            comment_ranges: Vec::new(),
            objects: Default::default(),
            embeds: HashMap::new(),
        };
        r.read_text();
        r.chpx = r.property_pages(12, false);
        r.papx = r.property_pages(13, true);
        r.read_styles();
        r.read_fonts();
        r.read_lists();
        r.read_bookmarks();
        r.authors = r.sttb(51);
        r
    }

    fn sub(&self, index: usize) -> &'a [u8] {
        let (fc, lcb) = fclcb(self.word, index);
        self.table.get(fc..fc.saturating_add(lcb)).unwrap_or(&[])
    }

    fn read_text(&mut self) {
        let clx = self.sub(33);
        let mut i = 0;
        while clx.get(i) == Some(&0x01) {
            i += 3 + u16_at(clx, i + 1) as usize;
        }
        if clx.get(i) == Some(&0x02) {
            let lcb = u32_at(clx, i + 1) as usize;
            let plc = clx.get(i + 5..i + 5 + lcb).unwrap_or(&[]);
            let n = lcb.saturating_sub(4) / 12;
            for k in 0..n {
                let (start, end) = (u32_at(plc, k * 4) as usize, u32_at(plc, k * 4 + 4) as usize);
                let fc = u32_at(plc, (n + 1) * 4 + k * 8 + 2);
                let compressed = fc & 0x4000_0000 != 0;
                let fc = if compressed { ((fc & !0x4000_0000) / 2) as usize } else { fc as usize };
                let count = end.saturating_sub(start);
                if self.chars.len() != start {
                    self.chars.resize(start, 0);
                }
                if compressed {
                    let slice = self.word.get(fc..(fc + count).min(self.word.len())).unwrap_or(&[]);
                    let text = encoding_rs::WINDOWS_1252.decode_without_bom_handling(slice).0;
                    self.chars.extend(text.encode_utf16());
                } else {
                    let slice = self.word.get(fc..(fc + count * 2).min(self.word.len())).unwrap_or(&[]);
                    self.chars.extend(slice.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])));
                }
                self.chars.resize(end, 0);
                self.pieces.push((start, end, fc, compressed));
            }
        }
        if self.pieces.is_empty() {
            // No piece table (very old files): the text is one run of 8-bit characters.
            let (min, max) = (u32_at(self.word, 0x18) as usize, u32_at(self.word, 0x1C) as usize);
            let slice = self.word.get(min..max.min(self.word.len())).unwrap_or(&[]);
            self.chars = encoding_rs::WINDOWS_1252.decode_without_bom_handling(slice).0.encode_utf16().collect();
            self.pieces.push((0, self.chars.len(), min, true));
        }
    }

    fn fc_of(&self, cp: usize) -> u32 {
        let piece = self.pieces.iter().find(|(s, e, ..)| cp >= *s && cp < *e).or(self.pieces.last());
        match piece {
            Some((s, _, fc, compressed)) => (fc + (cp.saturating_sub(*s)) * if *compressed { 1 } else { 2 }) as u32,
            None => 0,
        }
    }

    /// The runs of a character (12) or paragraph (13) property page table: (fc, fc after, data).
    fn property_pages(&self, index: usize, paragraph: bool) -> Vec<(u32, u32, Vec<u8>)> {
        let plc = self.sub(index);
        let n = plc.len().saturating_sub(4) / 8;
        let mut out = Vec::new();
        for k in 0..n {
            let pn = (u32_at(plc, (n + 1) * 4 + k * 4) & 0x3F_FFFF) as usize;
            let Some(page) = self.word.get(pn * 512..pn * 512 + 512) else { continue };
            let crun = page[511] as usize;
            for r in 0..crun {
                let (start, end) = (u32_at(page, r * 4), u32_at(page, r * 4 + 4));
                let grp = if paragraph {
                    let off = page.get(4 * (crun + 1) + r * 13).copied().unwrap_or(0) as usize * 2;
                    if off == 0 {
                        vec![0, 0]
                    } else {
                        let cb = page[off] as usize;
                        let (from, len) = if cb == 0 { (off + 2, 2 * page.get(off + 1).copied().unwrap_or(0) as usize) } else { (off + 1, 2 * cb - 1) };
                        page.get(from..(from + len).min(512)).unwrap_or(&[]).to_vec()
                    }
                } else {
                    let off = page.get(4 * (crun + 1) + r).copied().unwrap_or(0) as usize * 2;
                    if off == 0 {
                        Vec::new()
                    } else {
                        let cb = page[off] as usize;
                        page.get(off + 1..(off + 1 + cb).min(512)).unwrap_or(&[]).to_vec()
                    }
                };
                out.push((start, end, grp));
            }
        }
        out.sort_by_key(|r| r.0);
        // Paragraph properties too big for a page live in the Data stream.
        if paragraph {
            for run in &mut out {
                let huge = sprm::parse(run.2.get(2..).unwrap_or(&[])).into_iter().find(|(c, _)| *c == 0x6646).map(|(_, v)| u32_of(v) as usize);
                if let Some(at) = huge {
                    let cb = u16_at(self.data, at) as usize;
                    if let Some(grp) = self.data.get(at + 2..at + 2 + cb) {
                        let mut v = run.2[..2].to_vec();
                        v.extend(grp);
                        run.2 = v;
                    }
                }
            }
        }
        out
    }

    fn run_at(runs: &[(u32, u32, Vec<u8>)], fc: u32) -> Option<usize> {
        let i = runs.partition_point(|r| r.0 <= fc);
        let k = i.checked_sub(1)?;
        (fc < runs[k].1).then_some(k)
    }

    fn read_styles(&mut self) {
        let stsh = self.sub(1);
        if stsh.len() < 4 {
            return;
        }
        let cb_stshi = u16_at(stsh, 0) as usize;
        let stshi = &stsh[2..(2 + cb_stshi).min(stsh.len())];
        let cstd = u16_at(stshi, 0) as usize;
        let cb_base = u16_at(stshi, 2) as usize;
        let mut i = 2 + cb_stshi;
        for _ in 0..cstd.min(4096) {
            let cb = u16_at(stsh, i) as usize;
            i += 2;
            if cb == 0 {
                self.styles.push(None);
                continue;
            }
            let Some(std) = stsh.get(i..i + cb) else { break };
            i += cb;
            let sti = u16_at(std, 0) & 0x0FFF;
            let kind = u16_at(std, 2) & 0x0F;
            let base = u16_at(std, 2) >> 4;
            let cupx = (u16_at(std, 4) & 0x0F) as usize;
            let mut at = cb_base;
            let cch = u16_at(std, at) as usize;
            let name: Vec<u16> = (0..cch).map(|k| u16_at(std, at + 2 + k * 2)).collect();
            at += 2 + cch * 2 + 2;
            let mut upx = Vec::new();
            for _ in 0..cupx {
                let len = u16_at(std, at) as usize;
                upx.push(std.get(at + 2..at + 2 + len).unwrap_or(&[]).to_vec());
                at += 2 + len + len % 2;
            }
            let (pap, chp) = match kind {
                1 => (upx.first().map(|u| u.get(2..).unwrap_or(&[]).to_vec()).unwrap_or_default(), upx.get(1).cloned().unwrap_or_default()),
                2 => (Vec::new(), upx.first().cloned().unwrap_or_default()),
                _ => (Vec::new(), Vec::new()),
            };
            self.styles.push(Some(Style { sti, name: String::from_utf16_lossy(&name), kind, base, pap, chp }));
        }
    }

    /// The model's style id for a paragraph style ("" for a style of the document's own).
    fn style_id(&self, istd: u16) -> &'static str {
        let Some(Some(style)) = self.styles.get(istd as usize) else { return "p" };
        match style.sti {
            0 => "p",
            1 => "h1",
            2 => "h2",
            3 => "h3",
            4 => "h4",
            5 => "h5",
            6..=9 => "h6",
            62 => "title",
            74 => "subtitle",
            34 => "caption",
            19 => "toc1",
            20..=27 => "toc2",
            _ => match style.name.to_ascii_lowercase().as_str() {
                "quote" => "quote",
                "intense quote" => "intense",
                "code" => "code",
                "no spacing" => "nospacing",
                "title" => "title",
                "subtitle" => "subtitle",
                n if n.starts_with("heading ") => match n.trim_start_matches("heading ").parse::<u8>().unwrap_or(1) {
                    1 => "h1",
                    2 => "h2",
                    3 => "h3",
                    4 => "h4",
                    5 => "h5",
                    _ => "h6",
                },
                _ => "",
            },
        }
    }

    /// A style's properties with those of the styles it is based on (base first).
    fn style_chain(&self, istd: u16) -> Vec<&Style> {
        let mut out = Vec::new();
        let mut at = istd;
        for _ in 0..16 {
            let Some(Some(style)) = self.styles.get(at as usize) else { break };
            out.push(style);
            if style.base == 0x0FFF || style.base == at {
                break;
            }
            at = style.base;
        }
        out.reverse();
        out
    }

    fn read_fonts(&mut self) {
        let sttb = self.sub(15);
        let count = u16_at(sttb, 0) as usize;
        let mut i = 4;
        for _ in 0..count.min(1024) {
            let cb = sttb.get(i).copied().unwrap_or(0) as usize;
            let ffn = sttb.get(i + 1..i + 1 + cb).unwrap_or(&[]);
            let units: Vec<u16> = ffn.get(39..).unwrap_or(&[]).chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|u| *u != 0).collect();
            self.fonts.push(String::from_utf16_lossy(&units));
            i += 1 + cb;
        }
    }

    /// An extended string table (0xFFFF, count, extra bytes, then each string with its length).
    fn sttb(&self, index: usize) -> Vec<String> {
        let sttb = self.sub(index);
        if u16_at(sttb, 0) != 0xFFFF {
            return Vec::new();
        }
        let (count, extra) = (u16_at(sttb, 2) as usize, u16_at(sttb, 4) as usize);
        let mut i = 6;
        let mut out = Vec::new();
        for _ in 0..count.min(4096) {
            let cch = u16_at(sttb, i) as usize;
            let units: Vec<u16> = (0..cch).map(|k| u16_at(sttb, i + 2 + k * 2)).collect();
            out.push(String::from_utf16_lossy(&units));
            i += 2 + cch * 2 + extra;
        }
        out
    }

    /// Document variables: a table of names, then their values.
    pub(super) fn variables(&self) -> Vec<[String; 2]> {
        let d = self.sub(60);
        if u16_at(d, 0) != 0xFFFF {
            return Vec::new();
        }
        let (count, extra) = ((u16_at(d, 2) as usize).min(4096), u16_at(d, 4) as usize);
        let mut at = 6;
        let mut next = |extra: usize| {
            let n = u16_at(d, at) as usize;
            let t: Vec<u16> = (0..n).map(|k| u16_at(d, at + 2 + k * 2)).collect();
            at += 2 + n * 2 + extra;
            String::from_utf16_lossy(&t)
        };
        let names: Vec<String> = (0..count).map(|_| next(extra)).collect();
        names.into_iter().map(|n| [n, next(0)]).filter(|v| !v[0].is_empty()).collect()
    }

    /// Bookmarks: their names, where they begin and where they end.
    fn read_bookmarks(&mut self) {
        let (names, bkf, bkl) = (self.sttb(21), self.sub(22), self.sub(23));
        let n = bkf.len().saturating_sub(4) / 8;
        let mark = |kind: &str, name: &str| Inline::Field { field: format!("{kind}:{name}") };
        let mut found: Vec<(usize, usize, &String)> = Vec::new();
        for (k, name) in names.iter().enumerate().take(n).filter(|(_, n)| !n.is_empty() && !n.starts_with('_')) {
            let start = u32_at(bkf, k * 4) as usize;
            let end = u32_at(bkl, u16_at(bkf, (n + 1) * 4 + k * 4) as usize * 4) as usize;
            if start <= end {
                found.push((start, end, name));
            }
        }
        for (start, end, name) in found.iter().filter(|b| b.0 < b.1) {
            let _ = start;
            self.bookmarks.entry(*end).or_default().push(mark("bme", name));
        }
        for (start, end, name) in found {
            let here = self.bookmarks.entry(start).or_default();
            here.push(mark("bm", name));
            if start == end {
                here.push(mark("bme", name));
            }
        }
    }

    fn read_lists(&mut self) {
        let lst = self.sub(73);
        let (fc, _) = fclcb(self.word, 73);
        let count = u16_at(lst, 0) as usize;
        let mut at = fc + 2 + count * 28;
        for k in 0..count.min(1024) {
            let lstf = lst.get(2 + k * 28..2 + k * 28 + 28).unwrap_or(&[]);
            let lsid = u32_of(lstf) as i32;
            let simple = lstf.get(26).copied().unwrap_or(0) & 1 != 0;
            let mut levels = Vec::new();
            for _ in 0..if simple { 1 } else { 9 } {
                let Some(lvlf) = self.table.get(at..at + 28) else { break };
                let (cb_chp, cb_pap) = (lvlf[24] as usize, lvlf[25] as usize);
                at += 28 + cb_pap + cb_chp;
                let cch = u16_at(self.table, at) as usize;
                let units: Vec<u16> = (0..cch).map(|i| u16_at(self.table, at + 2 + i * 2)).collect();
                at += 2 + cch * 2;
                levels.push(Level { start: u32_of(lvlf), code: lvlf[4], text: lists::text_of(&units) });
            }
            self.lists.push((lsid, levels));
        }
        let lfo = self.sub(74);
        let n = u32_at(lfo, 0) as usize;
        for k in 0..n.min(4096) {
            self.lfos.push(u32_at(lfo, 4 + k * 16) as i32);
        }
    }

    fn list_info(&self, ilfo: u16, ilvl: u8) -> Option<ListInfo> {
        if ilfo == 0 || ilfo >= 0x07FF {
            return None;
        }
        let lsid = *self.lfos.get(ilfo as usize - 1)?;
        let levels = &self.lists.iter().find(|(id, _)| *id == lsid)?.1;
        let mut item = levels.get(ilvl as usize).or(levels.first())?.item(ilvl.min(8))?;
        if !item.ordered || item.start < 2 {
            item.start = 0;
        }
        Some(item)
    }

    /// The numbering of the headings: the one that the first heading styles name.
    fn outline(&self) -> Option<(u16, &[Level])> {
        let ilfo = (0..self.styles.len() as u16).filter(|i| matches!(self.style_id(*i), "h1" | "h2")).find_map(|i| {
            let mut p = Pap::default();
            self.style_chain(i).iter().for_each(|s| self.apply_pap(&mut p, &s.pap));
            (p.ilfo > 0).then_some(p.ilfo)
        })?;
        let lsid = self.lfos.get(usize::from(ilfo) - 1)?;
        Some((ilfo, &self.lists.iter().find(|(id, _)| id == lsid)?.1))
    }

    fn font(&self, index: u16) -> String {
        self.fonts.get(index as usize).cloned().unwrap_or_default()
    }

    fn apply_chp(&self, c: &mut Chp, grpprl: &[u8]) {
        let on = |v: &[u8], current: bool| match v.first().copied().unwrap_or(0) {
            0 => false,
            1 => true,
            0x81 => !current,
            _ => current,
        };
        let mut has_cv = false;
        for (code, v) in sprm::parse(grpprl) {
            let m = &mut c.marks;
            if code != 0x083C && crate::docsprm::read_letters(&mut m.x, code, v) {
                continue;
            }
            match code {
                sprm::C_FBOLD => {
                    m.bold = on(v, m.bold);
                    m.x.no_bold = !m.bold && v.first() == Some(&0);
                }
                sprm::C_FITALIC => {
                    m.italic = on(v, m.italic);
                    m.x.no_italic = !m.italic && v.first() == Some(&0);
                }
                sprm::C_FSTRIKE => m.strike = on(v, m.strike),
                0x2A53 => {
                    m.x.double_strike = on(v, m.x.double_strike);
                    m.strike |= m.x.double_strike;
                }
                sprm::C_RGFTC1 => c.asian = self.font(u16_of(v)),
                sprm::C_FSMALLCAPS => m.small_caps = on(v, m.small_caps),
                sprm::C_FCAPS => m.caps = on(v, m.caps),
                0x083C => c.hidden = on(v, c.hidden),
                sprm::C_KUL => {
                    m.underline = match v.first().copied().unwrap_or(0) {
                        0 => String::new(),
                        3 => "double".into(),
                        4 | 20 => "dotted".into(),
                        7 | 9 | 10 | 23 | 25 | 26 | 39 | 41 | 42 => "dashed".into(),
                        11 | 27 | 43 => "wavy".into(),
                        _ => "single".into(),
                    }
                }
                sprm::C_ISS => {
                    let iss = v.first().copied().unwrap_or(0);
                    m.sup = iss == 1;
                    m.sub = iss == 2;
                }
                sprm::C_HPS => m.size = f32::from(u16_of(v)) / 2.0,
                sprm::C_CV => {
                    m.color = colorref(u32_of(v));
                    has_cv = true;
                }
                sprm::C_ICO if !has_cv => m.color = ico(v.first().copied().unwrap_or(0)),
                sprm::C_HIGHLIGHT => m.highlight = ico(v.first().copied().unwrap_or(0)),
                0xCA71 => {
                    // Character shading: shown as a highlight.
                    let color = shd(v);
                    if !color.is_empty() {
                        m.highlight = color;
                    }
                }
                sprm::C_RGFTC0 => m.font = self.font(u16_of(v)),
                sprm::C_FOUTLINE if on(v, false) && !m.effect.contains("outline") => m.effect = crate::effects::joined(&m.effect, "outline:#000000:0.5"),
                sprm::C_FSHADOW if on(v, false) && !m.effect.contains("shadow") => m.effect = crate::effects::joined(&m.effect, "shadow:#808080:1:1:1"),
                sprm::C_FEMBOSS if on(v, false) && !m.effect.contains("emboss") => m.effect = crate::effects::joined(&m.effect, "emboss"),
                sprm::C_FIMPRINT if on(v, false) && !m.effect.contains("engrave") => m.effect = crate::effects::joined(&m.effect, "engrave"),
                sprm::C_DXA_SPACE => m.spacing = pt(i32::from(i16_of(v))),
                sprm::C_FSPEC => c.special = on(v, c.special),
                sprm::C_FDATA => c.data = on(v, c.data),
                sprm::C_PIC_LOCATION => c.pic = Some(u32_of(v)),
                sprm::C_OBJ_LOCATION => c.object = Some(u32_of(v)),
                sprm::C_FRMARK_INS => m.ins = on(v, m.ins.is_some()).then(Change::default),
                sprm::C_FRMARK_DEL => m.del = on(v, m.del.is_some()).then(Change::default),
                sprm::C_IBST_RMARK => c.ins_author = u16_of(v),
                sprm::C_IBST_RMARK_DEL => c.del_author = u16_of(v),
                sprm::C_DTTM_RMARK => c.ins_date = u32_of(v),
                sprm::C_DTTM_RMARK_DEL => c.del_date = u32_of(v),
                0x4A30 => c.istd = u16_of(v),
                _ => {}
            }
        }
    }

    fn chp_at(&mut self, cp: usize) -> Chp {
        let fc = self.fc_of(cp);
        let key = Self::run_at(&self.chpx, fc).map(|k| k + 1).unwrap_or(0);
        if let Some(c) = self.chp_cache.get(&key) {
            return c.clone();
        }
        let mut c = Chp::default();
        if key > 0 {
            let grp = self.chpx[key - 1].2.clone();
            // A character style of the document's own: its look first.
            let istd = sprm::parse(&grp).into_iter().find(|(code, _)| *code == 0x4A30).map(|(_, v)| u16_of(v));
            if let Some(istd) = istd {
                let chain: Vec<Vec<u8>> = self.style_chain(istd).iter().filter(|s| s.kind == 2 && s.sti == 0x0FFE).map(|s| s.chp.clone()).collect();
                for g in chain {
                    self.apply_chp(&mut c, &g);
                }
            }
            self.apply_chp(&mut c, &grp);
        }
        c.marks.x.hidden = c.hidden;
        if !c.marks.font.is_empty() && c.asian != c.marks.font {
            c.marks.x.asian_font = std::mem::take(&mut c.asian);
        }
        if let Some(ch) = &mut c.marks.ins {
            ch.author = self.authors.get(c.ins_author as usize).cloned().unwrap_or_default();
            ch.date = dttm_text(c.ins_date);
        }
        if let Some(ch) = &mut c.marks.del {
            ch.author = self.authors.get(c.del_author as usize).cloned().unwrap_or_default();
            ch.date = dttm_text(c.del_date);
        }
        if c.marks.font.eq_ignore_ascii_case("Consolas") || c.marks.font.eq_ignore_ascii_case("Courier New") {
            c.marks.code = true;
            c.marks.font.clear();
        }
        self.chp_cache.insert(key, c.clone());
        c
    }

    fn apply_pap(&self, p: &mut Pap, grpprl: &[u8]) {
        for (code, v) in sprm::parse(grpprl) {
            let b = v.first().copied().unwrap_or(0);
            if crate::docsprm::read_paragraph(&mut p.x, &mut p.space, code, v) {
                continue;
            }
            match code {
                sprm::P_JC80 | sprm::P_JC => p.jc = Some(b),
                sprm::P_DXA_LEFT80 | sprm::P_DXA_LEFT => p.left = Some(i32::from(i16_of(v))),
                sprm::P_DXA_RIGHT80 | sprm::P_DXA_RIGHT => p.right = Some(i32::from(i16_of(v))),
                sprm::P_DXA_LEFT1_80 | sprm::P_DXA_LEFT1 => p.first = Some(i32::from(i16_of(v))),
                sprm::P_DYA_BEFORE => p.before = Some(i32::from(u16_of(v))),
                sprm::P_DYA_AFTER => p.after = Some(i32::from(u16_of(v))),
                sprm::P_DYA_LINE => p.line = Some((i16_of(v), u16_of(v.get(2..).unwrap_or(&[])) != 0)),
                sprm::P_FKEEP => p.keep = b != 0,
                sprm::P_FKEEP_FOLLOW => p.keep_next = b != 0,
                sprm::P_FPAGE_BREAK_BEFORE => p.page_break_before = b != 0,
                sprm::P_FBIDI => p.bidi = b != 0,
                sprm::P_FIN_TABLE => p.in_table = b != 0,
                sprm::P_FTTP => p.ttp = b != 0,
                sprm::P_FINNER_CELL => p.inner.0 = b != 0,
                sprm::P_FINNER_TTP => p.inner.1 = b != 0,
                sprm::P_ITAP => p.itap = u32_of(v),
                0x664A => p.itap = (p.itap as i32 + u32_of(v) as i32).max(0) as u32,
                sprm::P_BRC_TOP80 | sprm::P_BRC_LEFT80 | sprm::P_BRC_BOTTOM80 | sprm::P_BRC_RIGHT80 => p.borders[(code - sprm::P_BRC_TOP80) as usize] = brc80_css(u32_of(v)),
                sprm::P_SHD80 => p.shading = shd80(u16_of(v)),
                0xC64D => p.shading = shd(v),
                sprm::P_ILFO => p.ilfo = u16_of(v),
                sprm::P_ILVL => p.ilvl = b,
                sprm::P_DCS => p.drop_cap = if b & 7 != 0 { b >> 3 } else { 0 },
                // Tabs taken away, then those that come: where, and what kind. (0xC615 has their room too.)
                sprm::P_CHG_TABS | 0xC615 => {
                    let gone = usize::from(b);
                    let at = 1 + gone * if code == 0xC615 { 4 } else { 2 };
                    let n = v.get(at).map_or(0, |n| usize::from(*n));
                    let pos = |i: usize| i32::from(i16_of(v.get(i..).unwrap_or(&[])));
                    p.tabs.retain(|t| !(0..gone).any(|k| pt(pos(1 + k * 2)) == t.pos));
                    for k in 0..n {
                        let Some(kind) = v.get(at + 1 + n * 2 + k) else { break };
                        if kind & 7 == 4 {
                            continue;
                        }
                        let name = |i: u8, list: [&str; 4]| list.get(usize::from(i)).copied().unwrap_or("").to_string();
                        p.tabs.push(TabStop { pos: pt(pos(at + 1 + k * 2)), kind: match name(kind & 7, ["left", "center", "right", "decimal"]) { k if k.is_empty() => "left".into(), k => k }, leader: name((kind >> 3) & 7, ["", "dot", "hyphen", "underscore"]) });
                    }
                    p.tabs.sort_by(|a, b| a.pos.total_cmp(&b.pos));
                }
                sprm::T_DEF_TABLE => p.tdef = Some(v.to_vec()),
                sprm::T_TABLE_BORDERS80 => {
                    let mut on = [false; 6];
                    for (k, o) in on.iter_mut().enumerate() {
                        *o = !brc80_css(u32_of(v.get(k * 4..).unwrap_or(&[]))).is_empty();
                    }
                    p.table_borders = Some(on);
                }
                0xD613 => {
                    let mut on = [false; 6];
                    for (k, o) in on.iter_mut().enumerate() {
                        *o = !brc_css(v.get(k * 8..).unwrap_or(&[])).is_empty();
                    }
                    p.table_borders = Some(on);
                }
                sprm::T_DEF_TABLE_SHD80 => p.cell_shading = v.chunks_exact(2).map(|c| shd80(u16::from_le_bytes([c[0], c[1]]))).collect(),
                0xD612 => {
                    p.cell_shading = v.chunks_exact(10).map(shd).collect();
                    p.cell_patterns = v.chunks_exact(10).map(shd_pattern).collect();
                }
                0xD632 if v.len() >= 6 && v[3] == 3 => p.cell_rooms.push((v[0], v[1], v[2], i32::from(i16_of(&v[4..])))),
                sprm::T_DYA_ROW_HEIGHT => p.row_height = i32::from(i16_of(v)).abs(),
                sprm::T_TABLE_HEADER => p.header = b != 0,
                0x3403 | 0x3466 => p.keep_row = b != 0,
                T_INDENT if b == 3 => p.indent = i32::from(i16_of(&v[1..])),
                T_SPACING if v.len() >= 6 && v[3] == 3 => p.spacing = i32::from(i16_of(&v[4..])),
                T_PLACE => p.floats = true,
                T_LEFT => p.side = i16_of(v),
                _ if T_AROUND.contains(&code) => p.dist = i32::from(u16_of(v)),
                T_CELL_LINE if v.len() >= 11 && v[2] & 48 != 0 => {
                    let line = crate::docsprm::css(&v[3..]).0;
                    if !line.is_empty() {
                        p.corners.push((v[0], v[1], v[2], line));
                    }
                }
                sprm::T_JC80 | 0x548A => p.table_jc = u16_of(v),
                _ => {}
            }
        }
    }

    /// The paragraph properties of the paragraph whose mark is at `cp`, and whether its style is the
    /// document's own (its look then becomes direct formatting).
    fn pap_at(&self, cp: usize) -> (Pap, Pap) {
        let fc = self.fc_of(cp);
        let data = Self::run_at(&self.papx, fc).map(|k| self.papx[k].2.as_slice()).unwrap_or(&[0, 0]);
        let istd = u16_at(data, 0);
        // From the style: the list, and for a style of the document's own, everything.
        let mut from_style = Pap::default();
        for style in self.style_chain(istd) {
            self.apply_pap(&mut from_style, &style.pap);
        }
        let mut direct = Pap { istd, ..Default::default() };
        if self.style_id(istd).is_empty() {
            direct = from_style.clone();
            direct.istd = istd;
        } else {
            direct.ilfo = from_style.ilfo;
            direct.ilvl = from_style.ilvl;
        }
        self.apply_pap(&mut direct, data.get(2..).unwrap_or(&[]));
        (direct, from_style)
    }

    fn picture(&self, offset: u32) -> Option<Inline> {
        let at = offset as usize;
        let lcb = u32_at(self.data, at) as usize;
        let cb_header = u16_at(self.data, at + 4) as usize;
        let mm_kind = u16_at(self.data, at + 6);
        let picf = self.data.get(at..at + cb_header.max(68))?;
        let goal_w = i32::from(i16_of(&picf[28..]));
        let goal_h = i32::from(i16_of(&picf[30..]));
        let mx = u16_of(&picf[32..]).max(1) as f32 / 1000.0;
        let my = u16_of(&picf[34..]).max(1) as f32 / 1000.0;
        let mut start = at + cb_header;
        if mm_kind == 0x66 {
            start += 1 + self.data.get(start).copied().unwrap_or(0) as usize;
        }
        let end = (at + lcb).min(self.data.len());
        let (id, look) = object::look(self.data.get(start..end)?);
        if let Some(own) = self.objects.own.get(&id.to_string()).and_then(|o| o.into_iter().next()) {
            return Some(own);
        }
        let (bytes, ext) = find_blip(self.data.get(start..end)?, 0)?;
        let mut image = crate::officeart::found(&bytes, &format!("picture.{ext}"));
        look.read_picture(&mut image.fx);
        if let Some(crate::officeart::Value::Text(t)) = look.get("wzDescription") {
            image.alt.clone_from(t);
        }
        // (Its size is the whole picture's.)
        let cut = image.fx.cut().unwrap_or_default();
        let (mx, my) = (mx * (1.0 - cut[1] - cut[3]), my * (1.0 - cut[0] - cut[2]));
        let width = (pt(goal_w) * mx * 100.0).round() / 100.0;
        let height = (pt(goal_h) * my * 100.0).round() / 100.0;
        (image.width, image.height) = (width, height);
        Some(Inline::Image(image))
    }

    /// Main text, headers, notes: the blocks of the text from `start` to `end`.
    fn story(&mut self, start: usize, end: usize, sections: &[(usize, PageSetup)]) -> Vec<Block> {
        let mut b = Builder { segments: vec![Vec::new()], ..Default::default() };
        self.frames.clear();
        let end = end.min(self.chars.len());
        let mut cp = start;
        while cp < end {
            let c = self.chars[cp];
            if let Some(marks) = self.bookmarks.get(&cp).filter(|_| self.frames.iter().all(|f| f.result.is_some())) {
                b.segments.last_mut().expect("a segment").extend(marks.iter().cloned());
            }
            let section = if c == 12 { sections.iter().position(|(e, _)| *e == cp + 1) } else { None };
            match c {
                13 | 7 => self.end_paragraph(&mut b, cp, c),
                12 if section.is_some() => {
                    if b.segments.iter().any(|s| !s.is_empty()) {
                        self.end_paragraph(&mut b, cp, 13);
                    } else {
                        b.segments = vec![Vec::new()];
                        b.columns.clear();
                    }
                    self.flush_table(&mut b);
                    if let Some(i) = section {
                        if i + 1 < sections.len() {
                            b.blocks.push(Block::SectionBreak { page: sections[i].1.clone() });
                        }
                    }
                }
                _ => self.character(&mut b, cp, c),
            }
            cp += 1;
        }
        if b.segments.iter().any(|s| !s.is_empty()) {
            self.finish_paragraph(&mut b, Pap::default(), Pap::default());
        }
        if !b.cells.is_empty() || !b.cell.is_empty() {
            let cell = std::mem::take(&mut b.cell);
            if !cell.is_empty() {
                b.cells.push(cell);
            }
            let cells = std::mem::take(&mut b.cells);
            b.rows.push((cells, Pap::default()));
        }
        self.flush_table(&mut b);
        b.blocks
    }

    fn character(&mut self, b: &mut Builder, cp: usize, c: u16) {
        // Fields: their instruction is read, not shown.
        match c {
            0x13 => {
                self.frames.push(Frame { instr: String::new(), result: None, blocks: b.blocks.len(), object: [None; 2] });
                return;
            }
            0x14 => {
                let seg = b.segments.len() - 1;
                let at = b.segments[seg].len();
                let embed = self.frames.last().is_some_and(|f| f.instr.trim().starts_with("EMBED"));
                let object = if embed { Some(self.chp_at(cp)).map(|c| [c.pic, c.object]).unwrap_or_default() } else { [None; 2] };
                if let Some(top) = self.frames.last_mut() {
                    top.object = object;
                    if top.result.is_none() {
                        top.result = Some((seg, at));
                        b.segments[seg].push(Inline::Text(TextRun { text: String::new(), marks: result_start() }));
                    }
                }
                return;
            }
            0x15 => {
                self.end_field(b);
                return;
            }
            _ => {}
        }
        if let Some(top) = self.frames.last_mut() {
            if top.result.is_none() {
                if let Some(ch) = char::from_u32(u32::from(c)) {
                    top.instr.push(ch);
                }
                return;
            }
        }
        if self.frames.iter().any(|f| f.result.is_none()) {
            return;
        }
        let mut chp = self.chp_at(cp);
        if chp.hidden && !self.frames.is_empty() {
            return;
        }
        if let Some((.., id)) = self.comment_ranges.iter().filter(|(a, z, _)| (*a..*z).contains(&cp)).max_by_key(|r| r.0) {
            chp.marks.comment = id.clone();
        }
        let out = b.segments.last_mut().expect("a segment");
        match c {
            0x01 if chp.special && !chp.data => {
                if let Some(image) = chp.pic.and_then(|at| self.picture(at)) {
                    out.push(image);
                }
            }
            0x08 if chp.special => {
                let placed = self.placed_at(cp);
                b.segments.last_mut().expect("a segment").extend(placed);
            }
            0x02 => {
                if let Some(id) = self.footnote_refs.get(&cp) {
                    out.push(Inline::Note { id: id.clone(), endnote: false });
                } else if let Some(id) = self.endnote_refs.get(&cp) {
                    out.push(Inline::Note { id: id.clone(), endnote: true });
                }
            }
            0x0B => out.push(Inline::Break),
            0x09 => out.push(Inline::Tab),
            0x0C | 0x0E => {
                b.segments.push(Vec::new());
                b.columns.push(c == 0x0E);
            }
            0x1E => super::push_text(out, "\u{2011}", &chp.marks),
            0x1F => super::push_text(out, "\u{ad}", &chp.marks),
            0xA0 => super::push_text(out, "\u{a0}", &chp.marks),
            c if c < 0x20 => {}
            c => {
                let text = if (0xD800..0xDC00).contains(&c) {
                    let low = self.chars.get(cp + 1).copied().unwrap_or(0);
                    String::from_utf16_lossy(&[c, low])
                } else if (0xDC00..0xE000).contains(&c) {
                    return;
                } else {
                    String::from_utf16_lossy(&[c])
                };
                super::push_text(out, &text, &chp.marks);
            }
        }
    }

    fn end_field(&mut self, b: &mut Builder) {
        let Some(frame) = self.frames.pop() else { return };
        if let Some(parent) = self.frames.last_mut() {
            if parent.result.is_none() {
                // A field inside another's instruction (the merge field of an IF).
                parent.instr.push('\u{2}');
                parent.instr.push_str(frame.instr.trim());
                parent.instr.push('\u{3}');
                return;
            }
        }
        if self.frames.iter().any(|f| f.result.is_none()) {
            return;
        }
        let instr = frame.instr.trim().to_string();
        let seg = b.segments.len() - 1;
        let out = &mut b.segments[seg];
        // The result starts at its mark in this paragraph, or (begun in an earlier one) at the start.
        let from = match out.iter().rposition(is_result_start) {
            Some(at) => {
                out.remove(at);
                at
            }
            None if frame.result.is_some() => 0,
            None => out.len(),
        };
        if let Some((levels, label)) = toc_field(&instr).filter(|_| b.rows.is_empty() && b.cells.is_empty() && b.cell.is_empty()) {
            b.blocks.truncate(frame.blocks);
            out.truncate(from);
            b.blocks.push(Block::Toc { levels, label, x: Default::default() });
            self.after_toc = true;
        } else if let Some(own) = instr.strip_prefix("ADDIN OMD ").and_then(|name| self.objects.own.get(name.trim())) {
            out.truncate(from);
            out.extend(own);
        } else if let Some((storage, as_icon)) = frame.object.iter().flatten().find_map(|n| self.embeds.get(n)) {
            let prog = instr.split_whitespace().nth(1).unwrap_or("Package").trim_matches('"');
            if !out[from..].iter().any(|i| matches!(i, Inline::Image(_))) {
                out.push(Inline::Image(Image::default()));
            }
            for one in &mut out[from..] {
                let Inline::Image(image) = one else { continue };
                let said = image.fx.obj.as_deref().map(|o| (o.ole_name.clone(), o.as_icon)).unwrap_or_default();
                let name = if said.0.is_empty() { crate::embedded::file_of(storage).map(|f| f.0).unwrap_or_default() } else { said.0 };
                crate::embedded::put(image, storage, &name, prog, said.1 || *as_icon);
                break;
            }
        } else if let Some(mut kind) = super::docx::field_kind(&instr) {
            // (A table formula keeps the result it shows.)
            if let Some(rest) = kind.strip_prefix("calc:|") {
                let shown: String = out[from..].iter().filter_map(|i| if let Inline::Text(run) = i { Some(run.text.replace('|', "")) } else { None }).collect();
                kind = format!("calc:{shown}|{rest}");
            } else if crate::fieldcode::is_code(&kind) {
                let shown: String = out[from..].iter().filter_map(|i| if let Inline::Text(run) = i { Some(run.text.clone()) } else { None }).collect();
                kind = crate::fieldcode::with_result(&kind, &shown);
            }
            out.truncate(from);
            out.push(Inline::Field { field: kind });
        } else if let Some(link) = super::docx::hyperlink_field(&instr) {
            for inline in &mut out[from..] {
                if let Inline::Text(run) = inline {
                    run.marks.link = link.clone();
                    if run.marks.underline == "single" {
                        run.marks.underline.clear();
                    }
                    if run.marks.color == "#0563c1" || run.marks.color == "#0000ff" {
                        run.marks.color.clear();
                    }
                }
            }
            // Runs that now look the same join up.
            let tail: Vec<Inline> = out.drain(from..).collect();
            for inline in tail {
                match inline {
                    Inline::Text(run) => super::push_text(out, &run.text, &run.marks),
                    other => out.push(other),
                }
            }
        }
    }

    fn end_paragraph(&mut self, b: &mut Builder, cp: usize, mark: u16) {
        let (direct, from_style) = self.pap_at(cp);
        let letters = self.chp_at(cp).marks;
        self.mark = (letters.size, letters.font);
        // Without table marks in the properties (some writers), a cell mark still means a table.
        let in_table = direct.in_table || mark == 7;
        if !in_table {
            self.flush_table(b);
            self.finish_paragraph(b, direct, from_style);
            return;
        }
        let deep = if mark == 7 { 1 } else { direct.itap.clamp(1, 30) as usize };
        b.at_depth(deep);
        let cell_end = mark == 7 || (deep > 1 && direct.inner.0);
        let row_end = (deep > 1 && direct.inner.1) || mark == 7 && (direct.ttp || (direct.tdef.is_none() && !direct.in_table && b.cell.is_empty() && b.segments.iter().all(|s| s.is_empty()) && !b.cells.is_empty() && self.last_was_cell(cp)));
        if row_end {
            b.segments = vec![Vec::new()];
            b.columns.clear();
            let cells = std::mem::take(&mut b.cells);
            b.rows.push((cells, direct));
            return;
        }
        // A paragraph of the cell.
        let before = b.blocks.len();
        let table_rows = std::mem::take(&mut b.rows);
        self.finish_paragraph(b, direct, from_style);
        let added: Vec<Block> = b.blocks.drain(before..).collect();
        b.rows = table_rows;
        // (The empty paragraph after an inner table that ends the cell is only there for that.)
        let only_end = cell_end && matches!(b.cell.last(), Some(Block::Table(_))) && matches!(&added[..], [Block::Paragraph(p)] if p.inlines.is_empty());
        if !only_end {
            b.cell.extend(added);
        }
        if cell_end {
            let cell = std::mem::take(&mut b.cell);
            b.cells.push(cell);
        }
    }

    fn last_was_cell(&self, cp: usize) -> bool {
        cp > 0 && self.chars.get(cp - 1) == Some(&7)
    }

    /// The paragraph read so far, with its properties, as blocks (page breaks split it).
    fn finish_paragraph(&mut self, b: &mut Builder, pap: Pap, from_style: Pap) {
        let segments = std::mem::replace(&mut b.segments, vec![Vec::new()]);
        let columns = std::mem::take(&mut b.columns);
        // A field going on into the next paragraph: its result starts there.
        for frame in &mut self.frames {
            if frame.result.is_some() {
                frame.result = Some((0, 0));
            }
        }
        let count = segments.len();
        if std::mem::take(&mut self.after_toc) && segments.iter().flatten().all(is_result_start) && count == 1 {
            return;
        }
        for (k, mut inlines) in segments.into_iter().enumerate() {
            inlines.retain(|i| !is_result_start(i));
            if k > 0 {
                b.blocks.push(if columns.get(k - 1).copied().unwrap_or(false) { Block::ColumnBreak } else { Block::PageBreak });
            }
            if inlines.is_empty() && count > 1 {
                continue;
            }
            if pap.drop_cap > 0 && !inlines.is_empty() {
                self.dropped = Some((inlines, pap.drop_cap));
                continue;
            }
            let mut p = Paragraph::styled(self.style_id(pap.istd), inlines);
            crate::marks::settle(&mut p);
            if let Some((letter, lines)) = self.dropped.take() {
                super::put_drop_cap(&mut p, letter, lines);
            }
            p.tabs = pap.tabs.clone();
            if p.style.is_empty() {
                p.style = "p".into();
            }
            p.align = match pap.jc {
                Some(1) => "center",
                Some(2) => "right",
                Some(3) => "justify",
                Some(4) => "distribute",
                _ => "",
            }
            .into();
            p.indent_left = pt(pap.left.unwrap_or(0));
            p.indent_right = pt(pap.right.unwrap_or(0));
            p.indent_first = pt(pap.first.unwrap_or(0));
            p.space_before = pap.before.map(pt);
            p.space_after = pap.after.map(pt);
            p.line_height = pap.line.and_then(|(line, multiple)| (multiple && line > 0).then(|| (f32::from(line) / 240.0 * 100.0).round() / 100.0));
            p.x = pap.x.clone();
            let mark = std::mem::take(&mut self.mark);
            if p.inlines.is_empty() && p.style == "p" {
                (p.x.mark_size, p.x.mark_font) = mark;
            }
            if p.heading_level().is_some() {
                p.x.outline = 0;
            }
            if let Some((line, false)) = pap.line.filter(|(line, _)| *line != 0) {
                (p.x.line_rule, p.x.line_pt) = (if line < 0 { "exact" } else { "atLeast" }.into(), pt(i32::from(line).abs()));
            }
            p.keep_lines = pap.keep;
            let heading = p.heading_level().is_some();
            (p.keep_with_next, p.x.loose) = (pap.keep_next && !heading, heading && !pap.keep_next);
            p.page_break_before = pap.page_break_before;
            p.rtl = pap.bidi;
            p.shading = pap.shading.clone();
            let mut borders = pap.borders.clone();
            // (Newer files say each line twice, the second time with its colour.)
            let finer = std::mem::take(&mut p.x.borders);
            if finer.len() == 4 {
                borders = [0, 3, 2, 1].map(|k: usize| finer[k].clone());
            }
            let [top, left, bottom, right] = &borders;
            if p.inlines.is_empty() && top.is_empty() && left.is_empty() && right.is_empty() && !bottom.is_empty() && !pap.in_table {
                b.blocks.push(Block::Rule);
                continue;
            }
            crate::fmtx::set_borders(&mut p, vec![top.clone(), right.clone(), bottom.clone(), left.clone()], if finer.is_empty() { 4.0 } else { pap.space });
            // (The headings' own numbers are the document's: look.x.outline.)
            let of_heading = heading && pap.ilfo > 0 && self.outline().is_some_and(|o| o.0 == pap.ilfo);
            if let Some(mut list) = self.list_info(pap.ilfo, pap.ilvl).filter(|_| !of_heading) {
                // The list's own indents come with the list.
                let _ = &from_style;
                p.indent_left = 0.0;
                p.indent_first = 0.0;
                checkbox_item(&mut p, &mut list);
                p.list = Some(list);
            }
            b.blocks.push(Block::Paragraph(p));
        }
    }

    /// The comments (PlcfandRef, PlcfandTxt, GrpXstAtnOwners, the annotation bookmarks); sets the
    /// commented ranges of the main text.
    fn annotations(&mut self, ccp_text: usize, base: usize, end: usize) -> Vec<Comment> {
        let refs = self.sub(4);
        let n = refs.len().saturating_sub(4) / 34;
        if n == 0 {
            return Vec::new();
        }
        let txt = self.sub(5);
        let mut owners = Vec::new();
        let grp = self.sub(36);
        let mut i = 0;
        while i + 2 <= grp.len() {
            let cch = u16_at(grp, i) as usize;
            let units: Vec<u16> = (0..cch).map(|k| u16_at(grp, i + 2 + k * 2)).collect();
            owners.push(String::from_utf16_lossy(&units));
            i += 2 + cch * 2;
        }
        // Bookmark tags → (start, end).
        let names = self.sub(37);
        let mut tags: Vec<u32> = Vec::new();
        if u16_at(names, 0) == 0xFFFF {
            let (count, extra) = (u16_at(names, 2) as usize, u16_at(names, 4) as usize);
            let mut i = 6;
            for _ in 0..count.min(4096) {
                let cch = u16_at(names, i) as usize;
                tags.push(if extra >= 6 { u32_at(names, i + 2 + cch * 2 + 2) } else { u32::MAX });
                i += 2 + cch * 2 + extra;
            }
        }
        let (bkf, bkl) = (self.sub(42), self.sub(43));
        let nb = bkf.len().saturating_sub(4) / 8;
        let range_of = |tag: i32| -> Option<(usize, usize)> {
            let k = tags.iter().position(|t| *t as i32 == tag)?;
            if k >= nb {
                return None;
            }
            let start = u32_at(bkf, k * 4) as usize;
            let ibkl = u16_at(bkf, (nb + 1) * 4 + k * 4) as usize;
            let stop = u32_at(bkl, ibkl * 4) as usize;
            Some((start, stop))
        };
        // Dates and answers (dttm, depth, how far the comment answered stands from it).
        let extra = self.sub(crate::export::doc::ATRD_EXTRA);
        let extra = if extra.len() >= n * 18 { extra } else { &[] };
        let mut thread_of: Vec<usize> = Vec::new();
        let mut out: Vec<Comment> = Vec::new();
        for k in 0..n {
            let cp = u32_at(refs, k * 4) as usize;
            let atrd = (n + 1) * 4 + k * 30;
            let ibst = u16_at(refs, atrd + 20) as usize;
            let tag = u32_at(refs, atrd + 26) as i32;
            let id = format!("doc-c{}", k + 1);
            let (a, z) = (base + u32_at(txt, k * 4) as usize, base + u32_at(txt, k * 4 + 4) as usize);
            let blocks = self.story(a, z.min(end), &[]);
            let text = blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p.plain()) } else { None }).collect::<Vec<_>>().join("\n").trim().to_string();
            let author = owners.get(ibst).cloned().unwrap_or_default();
            let date = if extra.is_empty() { String::new() } else { dttm_text(u32_at(extra, k * 18)) };
            let back = if extra.is_empty() || u32_at(extra, k * 18 + 6) == 0 { 0 } else { (u32_at(extra, k * 18 + 10) as i32).unsigned_abs() as usize };
            if let Some(thread) = k.checked_sub(back).filter(|_| back > 0).map(|t| thread_of[t]) {
                thread_of.push(thread);
                out[thread].replies.push(Comment { author, date, text, ..Default::default() });
                continue;
            }
            thread_of.push(out.len());
            let (start, stop) = range_of(tag).filter(|(s, e)| s < e && *e <= ccp_text).unwrap_or((cp.saturating_sub(1), cp));
            self.comment_ranges.push((start, stop, id.clone()));
            out.push(Comment { id, author, date, text, ..Default::default() });
        }
        out
    }

    fn flush_table(&mut self, b: &mut Builder) {
        b.at_depth(1);
        if b.rows.is_empty() {
            return;
        }
        let rows = std::mem::take(&mut b.rows);
        b.blocks.push(Block::Table(build_table(rows)));
    }

    fn document(&mut self) -> Document {
        let word = self.word;
        let ccp_text = u32_at(word, 0x4C) as usize;
        let ccp_ftn = u32_at(word, 0x50) as usize;
        let ccp_hdd = u32_at(word, 0x54) as usize;
        let ccp_mcr = u32_at(word, 0x58) as usize;
        let ccp_atn = u32_at(word, 0x5C) as usize;
        let ccp_text = if ccp_text == 0 || ccp_text > self.chars.len() { self.chars.len() } else { ccp_text };
        let mut doc = Document::new();

        let boxes = ccp_text + ccp_ftn + ccp_hdd + ccp_mcr + ccp_atn + u32_at(word, 0x60) as usize;
        self.read_drawn([(0, boxes), (ccp_text + ccp_ftn, boxes + u32_at(word, 0x64) as usize)]);

        // Sections.
        let sed = self.sub(6);
        let n = sed.len().saturating_sub(4) / 16;
        let mut sections: Vec<(usize, PageSetup, bool)> = Vec::new();
        for k in 0..n {
            let end = u32_at(sed, (k + 1) * 4) as usize;
            let fc_sepx = u32_at(sed, (n + 1) * 4 + k * 12 + 2) as usize;
            let grp = if fc_sepx == 0xFFFF_FFFF { &[][..] } else { self.word.get(fc_sepx + 2..fc_sepx + 2 + u16_at(self.word, fc_sepx) as usize).unwrap_or(&[]) };
            let (page, title) = page_setup(grp);
            if k == 0 {
                sprm::parse(grp).into_iter().for_each(|(code, v)| crate::docsprm::read_notes(&mut doc.look.x.notes, code, v));
            }
            sections.push((end, page, title));
        }
        let dop = self.sub(31);
        let flag = |at: usize, bit: u8| dop.get(at).is_some_and(|b| b & bit != 0);
        doc.different_odd_even = flag(0, 1);
        doc.look.hyphenate = flag(5, 0x10);
        let facing = flag(6, 0x20);
        doc.protection.mode = if flag(7, 0x02) { "forms" } else if flag(7, 0x40) { "trackedChanges" } else if flag(6, 0x10) { "comments" } else { "" }.into();
        doc.meta.language = crate::rtfx::language_name(Some(u16_at(word, 6)).filter(|n| *n != 0x0409).unwrap_or(0)).into();

        // Notes: their reference marks, then their stories.
        let notes = |r: &mut Reader, refs: usize, texts: usize, base: usize, prefix: &str| -> (HashMap<usize, String>, Vec<(String, usize, usize)>) {
            let plc = r.sub(refs);
            let n = plc.len().saturating_sub(4) / 6;
            let txt = r.sub(texts);
            let mut map = HashMap::new();
            let mut stories = Vec::new();
            for k in 0..n {
                let id = format!("{prefix}{}", k + 1);
                map.insert(u32_at(plc, k * 4) as usize, id.clone());
                let (a, z) = (u32_at(txt, k * 4) as usize, u32_at(txt, k * 4 + 4) as usize);
                stories.push((id, base + a, base + z));
            }
            (map, stories)
        };
        let (fmap, fstories) = notes(self, 2, 3, ccp_text, "fn");
        let edn_base = ccp_text + ccp_ftn + ccp_hdd + ccp_mcr + ccp_atn;
        let (emap, estories) = notes(self, 46, 47, edn_base, "en");
        self.footnote_refs = fmap;
        self.endnote_refs = emap;

        // Comments: their reference marks, owners, the commented text (bookmarks) and their stories.
        let atn_base = ccp_text + ccp_ftn + ccp_hdd + ccp_mcr;
        let comments = self.annotations(ccp_text, atn_base, atn_base + ccp_atn);
        doc.comments = comments;

        let mut section_ends: Vec<(usize, PageSetup)> = sections.iter().map(|(e, p, title)| (*e, PageSetup { x: crate::pagex::PageX { title_page: *title, ..p.x.clone() }, ..p.clone() })).collect();
        // Headers and footers: per section, even header, header, even footer, footer, first header, first footer.
        let hdd = self.sub(11);
        let count = hdd.len() / 4;
        let base = ccp_text + ccp_ftn;
        for (s, (_, page)) in section_ends.iter_mut().enumerate() {
            let mut own = crate::pagex::SectionParts::default();
            for (k, name) in ["evenHeader", "header", "evenFooter", "footer", "firstHeader", "firstFooter"].into_iter().enumerate() {
                let i = 6 + s * 6 + k;
                if i + 1 >= count.saturating_sub(1) {
                    break;
                }
                let (a, z) = (u32_at(hdd, i * 4) as usize, u32_at(hdd, i * 4 + 4) as usize);
                if z <= a {
                    continue;
                }
                let mut blocks = self.story(base + a, base + z, &[]);
                while blocks.len() > 1 && matches!(blocks.last(), Some(Block::Paragraph(p)) if p.inlines.is_empty()) {
                    blocks.pop();
                }
                if let Some(slot) = own.slot(name) {
                    *slot = Some(if crate::pagex::blank(&blocks) { Vec::new() } else { blocks });
                }
            }
            page.x.own = Some(Box::new(own));
        }
        section_ends.iter_mut().for_each(|(_, page)| page.x.facing = facing);
        if let Some((_, page)) = section_ends.last() {
            doc.page = page.clone();
        }
        doc.blocks = self.story(0, ccp_text, &section_ends);
        lists_from_markers(&mut doc.blocks);
        if doc.blocks.is_empty() {
            doc.blocks.push(Block::para("p", ""));
        }
        crate::pagex::settle(&mut doc);
        for (endnote, stories) in [(false, fstories), (true, estories)] {
            for (id, a, z) in stories {
                let mut blocks = self.story(a, z, &[]);
                trim_note_start(&mut blocks);
                lists_from_markers(&mut blocks);
                let note = Note { id, blocks };
                if endnote {
                    doc.endnotes.push(note);
                } else {
                    doc.footnotes.push(note);
                }
            }
        }

        if let Some((_, levels)) = self.outline() {
            doc.look.x.outline = lists::outline(levels);
        }

        // The body font and size from the Normal style.
        if let Some(Some(normal)) = self.styles.first() {
            let mut c = Chp::default();
            let chp = normal.chp.clone();
            self.apply_chp(&mut c, &chp);
            if !c.marks.font.is_empty() {
                doc.look.font = c.marks.font;
            }
            if c.marks.size > 0.0 {
                doc.look.font_size = c.marks.size;
            }
        }
        // What nothing needs to say again: the document's own font, size and language.
        let (font, size, language) = (doc.look.font.clone(), doc.look.font_size, doc.meta.language.clone());
        crate::ownstyles::for_each_story(&mut doc, &mut |blocks| unsaid(blocks, &font, size, &language));
        doc
    }
}

fn unsaid(blocks: &mut [Block], font: &str, size: f32, language: &str) {
    for block in blocks {
        match block {
            Block::Paragraph(p) => {
                if p.x.mark_size == size {
                    p.x.mark_size = 0.0;
                }
                if p.x.mark_font == font {
                    p.x.mark_font.clear();
                }
                for inline in &mut p.inlines {
                    if let Inline::Text(run) = inline {
                        if run.marks.x.lang == language {
                            run.marks.x.lang.clear();
                        }
                    }
                }
            }
            Block::Table(t) => t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| unsaid(&mut c.blocks, font, size, language)),
            _ => {}
        }
    }
}

/// The page setup of a section's properties, and whether it has a different first page.
fn page_setup(grp: &[u8]) -> (PageSetup, bool) {
    let mut page = PageSetup { width: mm(12240), height: mm(15840), margin_left: mm(1800), margin_right: mm(1800), margin_top: mm(1440), margin_bottom: mm(1440), header_distance: mm(720), footer_distance: mm(720), columns: 1, column_gap: mm(720), column_line: false, start_number: 1, continuous: false, ..Default::default() };
    let mut title = false;
    let mut restart = false;
    let mut start = 1;
    for (code, v) in sprm::parse(grp) {
        let n = i32::from(i16_of(v));
        let u = i32::from(u16_of(v));
        match code {
            sprm::S_TEXT_FLOW => page.vertical = u == 1,
            sprm::S_XA_PAGE => page.width = mm(u),
            sprm::S_YA_PAGE => page.height = mm(u),
            sprm::S_DXA_LEFT => page.margin_left = mm(u),
            sprm::S_DXA_RIGHT => page.margin_right = mm(u),
            sprm::S_DYA_TOP => page.margin_top = mm(n.abs()),
            sprm::S_DYA_BOTTOM => page.margin_bottom = mm(n.abs()),
            sprm::S_DYA_HDR_TOP => page.header_distance = mm(u),
            sprm::S_DYA_HDR_BOTTOM => page.footer_distance = mm(u),
            sprm::S_CCOLUMNS => page.columns = (u + 1).clamp(1, 16) as u8,
            sprm::S_DXA_COLUMNS => page.column_gap = mm(u),
            sprm::S_L_BETWEEN => page.column_line = v.first().is_some_and(|b| *b != 0),
            sprm::S_FTITLE_PAGE => title = v.first().is_some_and(|b| *b != 0),
            sprm::S_FPGN_RESTART => restart = v.first().is_some_and(|b| *b != 0),
            sprm::S_PGN_START97 => start = u.max(1) as u32,
            sprm::S_BKC => match v.first() {
                Some(0) => page.continuous = true,
                Some(3) => page.x.starts_on = "even".into(),
                Some(4) => page.x.starts_on = "odd".into(),
                _ => {}
            },
            _ => crate::docsprm::read_section(&mut page, code, v),
        }
    }
    if page.x.columns.len() != usize::from(page.columns) || page.columns < 2 {
        page.x.columns.clear();
    }
    if restart {
        page.start_number = start;
        page.x.restart = true;
    }
    (page, title)
}

/// The picture data in drawing records: (bytes, extension).
fn find_blip(buf: &[u8], depth: u32) -> Option<(Vec<u8>, &'static str)> {
    if depth > 8 {
        return None;
    }
    let mut i = 0;
    while i + 8 <= buf.len() {
        let ver_inst = u16_at(buf, i);
        let kind = u16_at(buf, i + 2);
        let len = u32_at(buf, i + 4) as usize;
        let body = buf.get(i + 8..(i + 8 + len).min(buf.len()))?;
        let inst = ver_inst >> 4;
        if ver_inst & 0x0F == 0x0F {
            if let Some(found) = find_blip(body, depth + 1) {
                return Some(found);
            }
        } else if kind == 0xF007 {
            let name_len = body.get(33).copied().unwrap_or(0) as usize;
            if let Some(found) = find_blip(body.get(36 + name_len..).unwrap_or(&[]), depth + 1) {
                return Some(found);
            }
        } else if (0xF018..=0xF117).contains(&kind) {
            let uids = |single: u16| if inst == single { 16 } else { 32 };
            let (skip, ext, metafile) = match kind {
                0xF01E => (uids(0x6E0) + 1, "png", false),
                0xF01D | 0xF02A => (if inst == 0x46A || inst == 0x6E2 { 17 } else { 33 }, "jpg", false),
                0xF01F => (uids(0x7A8) + 1, "bmp", false),
                0xF029 => (uids(0x6E4) + 1, "tif", false),
                0xF01A => (uids(0x3D4) + 34, "emf", true),
                0xF01B => (uids(0x216) + 34, "wmf", true),
                _ => {
                    i += 8 + len;
                    continue;
                }
            };
            let raw = body.get(skip..)?;
            let bytes = if metafile && body.get(skip - 2) == Some(&0) {
                let mut out = Vec::new();
                flate2::read::ZlibDecoder::new(raw).read_to_end(&mut out).ok()?;
                out
            } else if kind == 0xF01F {
                // A device-independent bitmap: add the file header.
                let header = u32_at(raw, 0);
                let colors = u32_at(raw, 32);
                let bits = u16_at(raw, 14);
                let palette = if colors > 0 { colors * 4 } else if bits <= 8 { (1u32 << bits) * 4 } else { 0 };
                let mut out = b"BM".to_vec();
                out.extend(((raw.len() + 14) as u32).to_le_bytes());
                out.extend([0u8; 4]);
                out.extend((14 + header + palette).to_le_bytes());
                out.extend(raw);
                out
            } else {
                raw.to_vec()
            };
            return Some((bytes, ext));
        }
        i += 8 + len;
    }
    None
}

/// Rows of cells with their row definitions as a table: widths from the cell edges, merged cells
/// from the merge flags, shading, alignment and borders.
fn build_table(rows: Vec<(Vec<Vec<Block>>, Pap)>) -> Table {
    /// A cell as laid out: left and right edge, flags, borders (top, left, bottom, right), and
    /// the cells of the row merged into it (old-style horizontal merges).
    struct Slot {
        left: i32,
        right: i32,
        flags: u16,
        borders: [bool; 4],
        lines: Vec<String>,
        first: usize,
        parts: usize,
    }
    let layouts: Vec<Option<Vec<Slot>>> = rows
        .iter()
        .map(|(_, pap)| {
            let v = pap.tdef.as_ref()?;
            let n = *v.first()? as usize;
            let edges: Vec<i32> = (0..=n).map(|k| i32::from(i16_of(v.get(1 + k * 2..).unwrap_or(&[])))).collect();
            let tc_at = 1 + (n + 1) * 2;
            let mut slots: Vec<Slot> = Vec::new();
            for k in 0..n {
                let tc = v.get(tc_at + k * 20..tc_at + k * 20 + 20);
                let flags = tc.map(u16_of).unwrap_or(0);
                let borders = tc.map(|tc| [0, 1, 2, 3].map(|e| !brc80_css(u32_of(&tc[4 + e * 4..])).is_empty())).unwrap_or([false; 4]);
                if flags & 0x02 != 0 && flags & 0x01 == 0 {
                    if let Some(prev) = slots.last_mut() {
                        prev.right = edges[k + 1];
                        prev.parts += 1;
                        continue;
                    }
                }
                // (Top, left, bottom, right there.)
                let lines = tc.map(|tc| [0, 3, 2, 1].map(|e| Some(brc80_css(u32_of(&tc[4 + e * 4..]))).filter(|b| !b.is_empty()).unwrap_or_else(|| "none".into())).to_vec()).unwrap_or_default();
                slots.push(Slot { left: edges[k], right: edges[k + 1], flags, borders, lines, first: k, parts: 1 });
            }
            Some(slots)
        })
        .collect();
    // The column edges of all rows.
    let mut edges: Vec<i32> = Vec::new();
    for slot in layouts.iter().flatten().flatten() {
        for e in [slot.left, slot.right] {
            if !edges.iter().any(|x| (x - e).abs() <= 10) {
                edges.push(e);
            }
        }
    }
    edges.sort();
    let column_of = |x: i32| edges.iter().position(|e| (e - x).abs() <= 10).unwrap_or(0);
    let mut table = Table::default();
    let mut owners: HashMap<usize, (usize, usize)> = HashMap::new();
    let mut any_border_info = false;
    let mut border_kind: Option<&str> = None;
    let mut kept = true;
    let empty = |blocks: &[Block]| blocks.iter().all(|b| matches!(b, Block::Paragraph(p) if p.inlines.is_empty()));
    for (r, ((cells, pap), layout)) in rows.into_iter().zip(layouts.iter()).enumerate() {
        let mut row = Row { height: pt(pap.row_height), ..Default::default() };
        if pap.header && r as u32 == table.header_rows {
            table.header_rows += 1;
        }
        if r == 0 {
            table.align = match pap.table_jc {
                1 => "center",
                2 => "right",
                _ => "",
            }
            .into();
            table.x.indent = pt(pap.indent);
            table.x.spacing = pt(pap.spacing) * 2.0;
            if pap.floats {
                (table.wrap, table.dist) = ("square".into(), pt(pap.dist));
                table.align = match pap.side { -8 | -16 => "right", -4 => "center", _ => "" }.into();
            }
            if let Some(on) = pap.table_borders {
                any_border_info = true;
                border_kind = Some(if on.iter().all(|b| !b) {
                    "none"
                } else if !on[1] && !on[3] && !on[5] {
                    "horizontal"
                } else {
                    "grid"
                });
            }
        }
        // The cells' contents grouped by slot.
        let mut groups: Vec<Vec<Block>> = Vec::new();
        let mut cells = cells.into_iter();
        match layout {
            Some(slots) => {
                for slot in slots {
                    let mut blocks = Vec::new();
                    for _ in 0..slot.parts {
                        let part = cells.next().unwrap_or_default();
                        if blocks.is_empty() || !empty(&part) {
                            blocks.extend(part);
                        }
                    }
                    groups.push(blocks);
                }
                // Cells beyond the definition.
                groups.extend(cells);
            }
            None => groups.extend(cells),
        }
        let mut column = 0;
        for (k, blocks) in groups.into_iter().enumerate() {
            let slot = layout.as_ref().and_then(|s| s.get(k));
            let flags = slot.map(|s| s.flags).unwrap_or(0);
            let (left, span) = match slot {
                Some(s) => {
                    let (a, z) = (column_of(s.left), column_of(s.right));
                    (a, z.saturating_sub(a).max(1))
                }
                None => (column, 1),
            };
            column = left + span;
            if r == 0 && border_kind.is_none() {
                if let Some(s) = slot {
                    any_border_info = true;
                    if s.borders.iter().any(|x| *x) {
                        border_kind = Some(if s.borders[1] || s.borders[3] { "grid" } else { "horizontal" });
                    }
                }
            }
            // A cell merged with the one above.
            if flags & 0x20 != 0 && flags & 0x40 == 0 {
                if let Some((rr, cc)) = owners.get(&left).copied() {
                    if let Some(cell) = table.rows.get_mut(rr).and_then(|row| row.cells.get_mut(cc)) {
                        cell.rowspan += 1;
                        if !empty(&blocks) {
                            cell.blocks.extend(blocks);
                        }
                        continue;
                    }
                }
            }
            let valign = match (flags >> 7) & 3 {
                1 => "middle",
                2 => "bottom",
                _ => "",
            };
            let shading = pap.cell_shading.get(k).cloned().unwrap_or_default();
            owners.insert(left, (r, row.cells.len()));
            // (Definitions are by the cells as the row counts them.)
            let nth = slot.map_or(k, |s| s.first);
            let (pattern, pattern_color) = pap.cell_patterns.get(nth).cloned().unwrap_or_default();
            let mut margins = [0.0, 5.4, 0.0, 5.4];
            let mut own = false;
            for (_, _, sides, room) in pap.cell_rooms.iter().filter(|(a, b, ..)| (usize::from(*a)..usize::from(*b)).contains(&nth)) {
                for (bit, side) in [(1u8, 0usize), (2, 3), (4, 2), (8, 1)] {
                    if sides & bit != 0 {
                        margins[side] = pt(*room);
                        own = true;
                    }
                }
            }
            let corner = |bit: u8| pap.corners.iter().rev().find(|(a, b, which, _)| which & bit != 0 && (usize::from(*a)..usize::from(*b)).contains(&nth)).map(|c| c.3.clone()).unwrap_or_default();
            let x = crate::objx::CellX {
                diagonal_down: corner(16),
                diagonal_up: corner(32),
                squeeze: flags & 0x1000 != 0,
                pattern,
                pattern_color,
                margins: if own { margins.to_vec() } else { Vec::new() },
                direction: match (flags >> 2) & 7 {
                    1 => "down",
                    3 => "up",
                    5 => "vertical",
                    _ => "",
                }
                .into(),
                no_wrap: flags & 0x2000 != 0,
                ..Default::default()
            };
            row.cells.push(Cell { blocks: if blocks.is_empty() { vec![Block::para("p", "")] } else { blocks }, colspan: span as u32, rowspan: 1, shading, valign: valign.into(), borders: slot.map(|s| s.lines.clone()).unwrap_or_default(), x });
        }
        kept &= pap.keep_row;
        table.rows.push(row);
    }
    table.x.keep_rows = kept && !table.rows.is_empty();
    table.borders = border_kind.unwrap_or(if any_border_info { "none" } else { "grid" }).into();
    if edges.len() > 1 {
        table.widths = edges.windows(2).map(|w| pt(w[1] - w[0])).collect();
    }
    // Without row definitions, rows must have the same number of cells to show as a grid.
    if edges.is_empty() {
        let width = table.rows.iter().map(|r| r.cells.len()).max().unwrap_or(0);
        for row in &mut table.rows {
            while row.cells.len() < width {
                row.cells.push(Cell { blocks: vec![Block::para("p", "")], colspan: 1, rowspan: 1, ..Default::default() });
            }
        }
    }
    let columns = table.grid().first().map(Vec::len).unwrap_or(0);
    if table.widths.len() != columns {
        table.widths.clear();
    }
    // The cells' own lines, where they say more than the table's: what a table without any in its cells has.
    if table.rows.iter().flat_map(|r| &r.cells).flat_map(|c| &c.borders).any(|b| !b.is_empty() && b != "none") {
        if table.borders == "none" {
            table.borders = "grid".into();
        }
        crate::cellborders::settle(&mut table);
    } else {
        table.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| c.borders.clear());
    }
    crate::tablefx::share_margins(&mut table);
    table
}

/// A bullet item starting with a check box (☐ or ☑ and a space): a task list item.
fn checkbox_item(p: &mut Paragraph, list: &mut ListInfo) {
    if list.ordered {
        return;
    }
    let Some(Inline::Text(run)) = p.inlines.first_mut() else { return };
    let checked = if run.text.starts_with('☑') || run.text.starts_with('☒') {
        true
    } else if run.text.starts_with('☐') {
        false
    } else {
        return;
    };
    run.text = run.text.chars().skip(1).collect::<String>().trim_start().to_string();
    if run.text.is_empty() {
        p.inlines.remove(0);
    }
    if let Some(Inline::Text(next)) = p.inlines.first_mut() {
        if let Some(rest) = next.text.strip_prefix(' ') {
            next.text = rest.to_string();
        }
    }
    p.inlines.retain(|i| !matches!(i, Inline::Text(r) if r.text.is_empty()));
    list.checked = Some(checked);
}

/// A note's story starts with its reference mark and a space.
fn trim_note_start(blocks: &mut [Block]) {
    if let Some(Block::Paragraph(p)) = blocks.first_mut() {
        if let Some(Inline::Text(run)) = p.inlines.first_mut() {
            if let Some(rest) = run.text.strip_prefix(' ') {
                run.text = rest.to_string();
            }
            if run.text.is_empty() {
                p.inlines.remove(0);
            }
        }
    }
}

/// Lists written as text (their markers, a tab and a hanging indent) back as lists.
fn lists_from_markers(blocks: &mut [Block]) {
    let mut counter = crate::export::ListCounter::default();
    for block in blocks.iter_mut() {
        let Block::Paragraph(p) = block else {
            counter.next(None);
            continue;
        };
        if p.list.is_some() {
            continue;
        }
        let marker = match (p.inlines.first(), p.inlines.get(1)) {
            (Some(Inline::Text(run)), Some(Inline::Tab)) if p.indent_first < 0.0 => run.text.clone(),
            _ => {
                counter.next(None);
                continue;
            }
        };
        let Some((mut info, n)) = marker_info(&marker) else {
            counter.next(None);
            continue;
        };
        let indent = (p.indent_left / 18.0).round().max(1.0);
        info.level = (indent as u8).saturating_sub(1).min(8);
        let mut peek = counter.clone();
        if info.ordered && peek.next(Some(&info)) != n {
            info.start = n;
        }
        counter.next(Some(&info));
        p.indent_left = ((p.indent_left - 18.0 * indent) * 100.0).round() / 100.0;
        if p.indent_left.abs() < 0.5 {
            p.indent_left = 0.0;
        }
        p.indent_first = 0.0;
        p.inlines.drain(..2);
        p.list = Some(info);
    }
}

/// A list marker's kind and number.
fn marker_info(marker: &str) -> Option<(ListInfo, u32)> {
    let bullet = |format: &str| Some((ListInfo { ordered: false, format: format.into(), ..Default::default() }, 0));
    match marker {
        "•" => return bullet("disc"),
        "◦" => return bullet("circle"),
        "▪" => return bullet("square"),
        "–" => return bullet("dash"),
        "➢" => return bullet("arrow"),
        "✓" => return bullet("check"),
        "☐" | "☑" => return Some((ListInfo { ordered: false, checked: Some(marker == "☑"), ..Default::default() }, 0)),
        _ => {}
    }
    let ordered = |format: &str, n: u32| Some((ListInfo { ordered: true, format: format.into(), ..Default::default() }, n));
    if let Some(c) = marker.chars().next().filter(|c| ('\u{2460}'..='\u{2473}').contains(c)) {
        return ordered("circled", c as u32 - 0x2460 + 1);
    }
    let body = marker.strip_suffix('.')?;
    if body.is_empty() {
        return None;
    }
    if body.chars().all(|c| c.is_ascii_digit()) {
        let n = body.parse().ok()?;
        return ordered(if body.len() > 1 && body.starts_with('0') { "decimal-leading-zero" } else { "decimal" }, n);
    }
    if let Some(i) = "가나다라마바사아자차카타파하".chars().position(|c| body == c.to_string()) {
        return ordered("hangul", i as u32 + 1);
    }
    let roman = |s: &str| -> Option<u32> {
        let value = |c: char| match c {
            'i' => Some(1),
            'v' => Some(5),
            'x' => Some(10),
            'l' => Some(50),
            'c' => Some(100),
            'd' => Some(500),
            'm' => Some(1000),
            _ => None,
        };
        let digits: Vec<u32> = s.chars().map(value).collect::<Option<_>>()?;
        let mut total = 0i64;
        for (k, d) in digits.iter().enumerate() {
            if digits.get(k + 1).is_some_and(|next| next > d) {
                total -= i64::from(*d);
            } else {
                total += i64::from(*d);
            }
        }
        (total > 0).then_some(total as u32)
    };
    let lower = body.to_lowercase();
    let is_upper = body.chars().all(|c| c.is_ascii_uppercase());
    let is_alpha = body.chars().all(|c| c.is_ascii_alphabetic());
    if !is_alpha {
        return None;
    }
    // A single letter other than i, v, x is a letter; i (alone) and longer roman numerals are roman.
    if body.chars().count() == 1 && !matches!(lower.as_str(), "i") {
        let n = lower.chars().next()? as u32 - 'a' as u32 + 1;
        return ordered(if is_upper { "upper-alpha" } else { "lower-alpha" }, n);
    }
    if let Some(n) = roman(&lower) {
        return ordered(if is_upper { "upper-roman" } else { "lower-roman" }, n);
    }
    // Letters past z: aa, bb…
    let first = lower.chars().next()?;
    if lower.chars().all(|c| c == first) {
        let n = (lower.len() as u32 - 1) * 26 + (first as u32 - 'a' as u32 + 1);
        return ordered(if is_upper { "upper-alpha" } else { "lower-alpha" }, n);
    }
    None
}

/// Builds blocks from the document's text stream alone: \r ends a paragraph, \x07 ends a cell (two in a row
/// end a row), \x0c is a page or section break, \x0b a line break, \x13…\x14…\x15 a field (code hidden).
pub fn blocks_from_text(text: &str) -> Vec<Block> {
    let mut blocks = Vec::new();
    let mut inlines: Vec<Inline> = Vec::new();
    let mut run = String::new();
    let mut hiding = Vec::new();
    // Table state.
    let mut table: Option<Table> = None;
    let mut row = Row::default();
    let mut cell_blocks: Vec<Block> = Vec::new();
    let mut last_was_cell_end = false;

    let flush_run = |run: &mut String, inlines: &mut Vec<Inline>| {
        if !run.is_empty() {
            inlines.push(Inline::text(run));
            run.clear();
        }
    };
    for c in text.chars() {
        if c == '\u{13}' {
            hiding.push(true);
            continue;
        }
        if c == '\u{14}' {
            if let Some(top) = hiding.last_mut() {
                *top = false;
            }
            continue;
        }
        if c == '\u{15}' {
            hiding.pop();
            continue;
        }
        if hiding.iter().any(|h| *h) {
            continue;
        }
        match c {
            '\r' => {
                flush_run(&mut run, &mut inlines);
                let p = Block::Paragraph(Paragraph::styled("p", std::mem::take(&mut inlines)));
                if !row.cells.is_empty() || !cell_blocks.is_empty() {
                    cell_blocks.push(p);
                } else {
                    if let Some(t) = table.take() {
                        blocks.push(Block::Table(t));
                    }
                    blocks.push(p);
                }
                last_was_cell_end = false;
            }
            '\u{7}' => {
                flush_run(&mut run, &mut inlines);
                if last_was_cell_end && inlines.is_empty() && cell_blocks.is_empty() {
                    table.get_or_insert_with(|| Table { borders: "grid".into(), ..Default::default() }).rows.push(std::mem::take(&mut row));
                    last_was_cell_end = false;
                } else {
                    let mut content = std::mem::take(&mut cell_blocks);
                    content.push(Block::Paragraph(Paragraph::styled("p", std::mem::take(&mut inlines))));
                    row.cells.push(Cell { blocks: content, ..Default::default() });
                    table.get_or_insert_with(|| Table { borders: "grid".into(), ..Default::default() });
                    last_was_cell_end = true;
                }
            }
            '\u{c}' => {
                flush_run(&mut run, &mut inlines);
                if !inlines.is_empty() {
                    blocks.push(Block::Paragraph(Paragraph::styled("p", std::mem::take(&mut inlines))));
                }
                if let Some(t) = table.take() {
                    blocks.push(Block::Table(t));
                }
                blocks.push(Block::PageBreak);
                last_was_cell_end = false;
            }
            '\u{b}' => {
                flush_run(&mut run, &mut inlines);
                inlines.push(Inline::Break);
            }
            '\t' => {
                flush_run(&mut run, &mut inlines);
                inlines.push(Inline::Tab);
            }
            '\u{1e}' => run.push('\u{2011}'),
            '\u{1f}' => run.push('\u{ad}'),
            c if (c as u32) < 0x20 => {}
            c => {
                if last_was_cell_end && table.is_some() {
                    last_was_cell_end = false;
                }
                run.push(c);
            }
        }
    }
    flush_run(&mut run, &mut inlines);
    if !inlines.is_empty() {
        blocks.push(Block::Paragraph(Paragraph::styled("p", inlines)));
    }
    if let Some(mut t) = table.take() {
        if !row.cells.is_empty() {
            t.rows.push(row);
        }
        blocks.push(Block::Table(t));
    }
    for block in &mut blocks {
        if let Block::Table(t) = block {
            let width = t.rows.iter().map(|r| r.cells.len()).max().unwrap_or(0);
            for r in &mut t.rows {
                while r.cells.len() < width {
                    r.cells.push(Cell { blocks: vec![Block::para("p", "")], ..Default::default() });
                }
            }
        }
    }
    if blocks.is_empty() {
        blocks.push(Block::para("p", ""));
    }
    blocks
}

/// The document's properties from the two streams of its information.
fn read_summary(cfb: &mut cfb::CompoundFile<std::io::Cursor<&[u8]>>, doc: &mut Document) {
    let meta = &mut doc.meta;
    for (id, text) in stream(cfb, "/\u{5}SummaryInformation").map(|d| properties(&d, 0).0).unwrap_or_default() {
        match id {
            2 => meta.title = text,
            3 => meta.subject = text,
            4 => meta.author = text,
            5 => meta.keywords = text,
            6 => meta.description = text,
            12 => meta.created = text,
            13 => meta.modified = text,
            _ => {}
        }
    }
    let Some(more) = stream(cfb, "/\u{5}DocumentSummaryInformation") else { return };
    for (id, text) in properties(&more, 0).0 {
        match id {
            2 => meta.category = text,
            14 => meta.manager = text,
            15 => meta.company = text,
            _ => {}
        }
    }
    if u32_at(&more, 24) > 1 {
        let (values, names) = properties(&more, 1);
        meta.custom = values.into_iter().filter_map(|(id, text)| names.get(&id).filter(|n| !n.starts_with("_PID_")).map(|n| [n.clone(), text])).collect();
    }
}

/// The texts and dates of one section of an information stream, and the names its own properties have.
fn properties(data: &[u8], section: usize) -> (Vec<(u32, String)>, HashMap<u32, String>) {
    let at = |i: usize| u32_at(data, i) as usize;
    let section = at(28 + section * 20 + 16);
    let list: Vec<(u32, usize)> = (0..at(section + 4).min(256)).map(|k| (at(section + 8 + k * 8) as u32, section + at(section + 12 + k * 8))).collect();
    let page = list.iter().find(|(id, _)| *id == 1).map_or(0, |(_, o)| u16_at(data, o + 4));
    let text = |from: usize, len: usize| -> String {
        let raw = data.get(from..from.saturating_add(len)).unwrap_or(&[]);
        if page == 1200 {
            let units: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
            return String::from_utf16_lossy(&units).trim_end_matches('\0').trim().to_string();
        }
        crate::util::decode_text(raw).trim_end_matches('\0').trim().to_string()
    };
    let mut values = Vec::new();
    let mut names = HashMap::new();
    for (id, offset) in list {
        if id == 0 {
            // The names: how many, then each one's number, length and letters.
            let mut i = offset + 4;
            for _ in 0..at(offset).min(256) {
                let len = at(i + 4).min(1024) * if page == 1200 { 2 } else { 1 };
                names.insert(at(i) as u32, text(i + 8, len));
                i += 8 + if page == 1200 { len.next_multiple_of(4) } else { len };
            }
            continue;
        }
        match at(offset) {
            30 => values.push((id, text(offset + 8, at(offset + 4)))),
            31 => {
                let units: Vec<u16> = (0..at(offset + 4).min(0xFFFF)).map(|k| u16_at(data, offset + 8 + k * 2)).take_while(|u| *u != 0).collect();
                values.push((id, String::from_utf16_lossy(&units)));
            }
            3 => values.push((id, (at(offset + 4) as i32).to_string())),
            11 => values.push((id, (u16_at(data, offset + 4) != 0).to_string())),
            64 => {
                let t = u64::from(u32_at(data, offset + 4)) | u64::from(u32_at(data, offset + 8)) << 32;
                if t > 0 {
                    values.push((id, date_text(t / 10_000_000)));
                }
            }
            _ => {}
        }
    }
    (values, names)
}

/// Seconds since 1601 as a date (2026-01-02T03:04:05Z).
fn date_text(seconds: u64) -> String {
    // (Counted from March 1600, so that a leap day is the last of its year.)
    let days = seconds / 86400 + 306;
    let (era, day) = (days / 146_097, days % 146_097);
    let year = (day - day / 1460 + day / 36524 - day / 146_096) / 365;
    let rest = day - (365 * year + year / 4 - year / 100);
    let month = (5 * rest + 2) / 153;
    let (m, d) = (if month < 10 { month + 3 } else { month - 9 }, rest - (153 * month + 2) / 5 + 1);
    let y = 1600 + era * 400 + year + u64::from(m <= 2);
    let s = seconds % 86400;
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", s / 3600, s / 60 % 60, s % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_stream_structure() {
        let blocks = blocks_from_text("Title\rA\u{7}B\u{7}\u{7}C\u{7}D\u{7}\u{7}After\rx\u{13} PAGE \u{14}3\u{15}y\u{c}End\r");
        assert!(matches!(&blocks[0], Block::Paragraph(p) if p.plain() == "Title"));
        let Block::Table(t) = &blocks[1] else { panic!("table expected: {blocks:?}") };
        assert_eq!(t.rows.len(), 2);
        assert_eq!(t.rows[1].cells.len(), 2);
        assert!(matches!(&blocks[2], Block::Paragraph(p) if p.plain() == "After"));
        assert!(matches!(&blocks[3], Block::Paragraph(p) if p.plain() == "x3y"));
        assert!(matches!(&blocks[4], Block::PageBreak));
    }

    #[test]
    fn list_markers() {
        assert_eq!(marker_info("3.").map(|(i, n)| (i.format, n)), Some(("decimal".into(), 3)));
        assert_eq!(marker_info("iv.").map(|(i, n)| (i.format, n)), Some(("lower-roman".into(), 4)));
        assert_eq!(marker_info("B.").map(|(i, n)| (i.format, n)), Some(("upper-alpha".into(), 2)));
        assert_eq!(marker_info("◦").map(|(i, _)| i.format), Some("circle".into()));
        assert!(marker_info("hello.").is_none());
    }
}
