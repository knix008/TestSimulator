//! Spreadsheets (.xlsx with fonts, fills, number formats and merged cells; .xls through
//! calamine) and OpenDocument (.ods). Each sheet becomes a titled table; sheets are pages apart.

use crate::import::csv::is_number;
use crate::model::*;
use crate::util::{self, attr, child, children, Node, ZipIn};
use crate::Kind;
use std::collections::HashMap;

const MAX_ROWS: usize = 3000;
const MAX_COLUMNS: usize = 64;

#[derive(Clone, Default)]
struct CellStyle {
    bold: bool,
    italic: bool,
    color: String,
    fill: String,
    size: f32,
    align: String,
    format: Format,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Format {
    #[default]
    General,
    Date,
    DateTime,
    Time,
    Percent(u8),
    Fixed(u8, bool),
}

struct Grid {
    name: String,
    cells: HashMap<(usize, usize), (String, CellStyle)>,
    merges: Vec<(usize, usize, usize, usize)>,
    widths: HashMap<usize, f32>,
}

pub fn read(bytes: &[u8], kind: Kind) -> util::Result<Document> {
    let grids = match kind {
        Kind::Xlsx => read_xlsx(bytes)?,
        Kind::Ods => match read_ods(bytes) {
            Ok(grids) => grids,
            Err(_) => read_calamine(bytes, &XlsLook::default())?,
        },
        _ => read_calamine(bytes, &xls_look(bytes))?,
    };
    let mut doc = Document::new();
    let widest = grids.iter().map(|g| g.cells.keys().map(|(_, c)| c + 1).max().unwrap_or(0)).max().unwrap_or(0);
    if widest > 7 {
        doc.page.width = 297.0;
        doc.page.height = 210.0;
    }
    let several = grids.iter().filter(|g| !g.cells.is_empty()).count() > 1;
    let mut first = true;
    for grid in grids.into_iter().filter(|g| !g.cells.is_empty()) {
        if !first {
            doc.blocks.push(Block::PageBreak);
        }
        first = false;
        if several {
            doc.blocks.push(Block::para("h2", &grid.name));
        }
        doc.blocks.push(Block::Table(to_table(&grid)));
    }
    if doc.blocks.is_empty() {
        doc.blocks.push(Block::para("p", ""));
    }
    Ok(doc)
}

/// Each sheet's cell texts, row by row (for a mail merge's data): (sheet name, rows).
pub fn rows(bytes: &[u8], kind: Kind) -> util::Result<Vec<(String, Vec<Vec<String>>)>> {
    let grids = match kind {
        Kind::Xlsx => read_xlsx(bytes)?,
        Kind::Ods => match read_ods(bytes) {
            Ok(grids) => grids,
            Err(_) => read_calamine(bytes, &XlsLook::default())?,
        },
        _ => read_calamine(bytes, &xls_look(bytes))?,
    };
    Ok(grids
        .into_iter()
        .map(|grid| {
            let rows = grid.cells.keys().map(|(r, _)| r + 1).max().unwrap_or(0).min(MAX_ROWS);
            let columns = grid.cells.keys().map(|(_, c)| c + 1).max().unwrap_or(0).min(MAX_COLUMNS);
            let table = (0..rows).map(|r| (0..columns).map(|c| grid.cells.get(&(r, c)).map(|(v, _)| v.clone()).unwrap_or_default()).collect()).collect();
            (grid.name, table)
        })
        .collect())
}

fn to_table(grid: &Grid) -> Table {
    let rows = grid.cells.keys().map(|(r, _)| r + 1).max().unwrap_or(0).min(MAX_ROWS);
    let columns = grid.cells.keys().map(|(_, c)| c + 1).max().unwrap_or(0).min(MAX_COLUMNS);
    let mut covered = std::collections::HashSet::new();
    let mut spans = HashMap::new();
    for &(r0, c0, r1, c1) in &grid.merges {
        spans.insert((r0, c0), ((r1 - r0 + 1) as u32, (c1 - c0 + 1) as u32));
        for r in r0..=r1 {
            for c in c0..=c1 {
                if (r, c) != (r0, c0) {
                    covered.insert((r, c));
                }
            }
        }
    }
    let mut table = Table { borders: "grid".into(), ..Default::default() };
    if !grid.widths.is_empty() {
        table.widths = (0..columns).map(|c| grid.widths.get(&c).copied().unwrap_or(48.0)).collect();
    }
    for r in 0..rows {
        let mut row = Row::default();
        for c in 0..columns {
            if covered.contains(&(r, c)) {
                continue;
            }
            let (value, style) = grid.cells.get(&(r, c)).cloned().unwrap_or_default();
            let marks = Marks { bold: style.bold, italic: style.italic, color: style.color.clone(), size: style.size, ..Default::default() };
            let mut p = Paragraph::styled("p", if value.is_empty() { Vec::new() } else { vec![Inline::marked(&value, marks)] });
            p.align = if !style.align.is_empty() { style.align.clone() } else if is_number(&value) { "right".into() } else { String::new() };
            let (rowspan, colspan) = spans.get(&(r, c)).copied().unwrap_or((1, 1));
            row.cells.push(Cell { blocks: vec![Block::Paragraph(p)], rowspan, colspan, shading: style.fill.clone(), ..Default::default() });
        }
        table.rows.push(row);
    }
    table
}

/// "B12" → (11, 1)
fn cell_ref(text: &str) -> Option<(usize, usize)> {
    let letters: String = text.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
    let digits = &text[letters.len()..];
    let column = letters.to_ascii_uppercase().bytes().fold(0usize, |acc, b| acc * 26 + usize::from(b - b'A' + 1));
    let row: usize = digits.parse().ok()?;
    Some((row.checked_sub(1)?, column.checked_sub(1)?))
}

fn read_xlsx(bytes: &[u8]) -> util::Result<Vec<Grid>> {
    let mut zip = ZipIn::open(bytes)?;
    let rels = util::relationships(&mut zip, "xl/_rels/workbook.xml.rels", "xl");
    let shared = shared_strings(&mut zip);
    let styles = cell_styles(&mut zip);
    let workbook = zip.text("xl/workbook.xml").ok_or("xl/workbook.xml is missing")?;
    let xml = util::parse_xml(&workbook)?;
    let mut grids = Vec::new();
    let date1904 = xml.descendants().find(|n| n.tag_name().name() == "workbookPr").and_then(|n| attr(n, "date1904")).is_some_and(|v| v == "1" || v == "true");
    for sheet in xml.descendants().filter(|n| n.tag_name().name() == "sheet") {
        if attr(sheet, "state").is_some_and(|s| s != "visible") {
            continue;
        }
        let name = attr(sheet, "name").unwrap_or("Sheet").to_string();
        let Some(path) = attr(sheet, "id").and_then(|id| rels.get(id)).cloned() else { continue };
        let Some(text) = zip.text(&path) else { continue };
        let Ok(sheet_xml) = util::parse_xml(&text) else { continue };
        let mut grid = Grid { name, cells: HashMap::new(), merges: Vec::new(), widths: HashMap::new() };
        for col in sheet_xml.descendants().filter(|n| n.tag_name().name() == "col") {
            let (Some(min), Some(max), Some(width)) = (
                attr(col, "min").and_then(|v| v.parse::<usize>().ok()),
                attr(col, "max").and_then(|v| v.parse::<usize>().ok()),
                attr(col, "width").and_then(|v| v.parse::<f32>().ok()),
            ) else {
                continue;
            };
            for c in min..=max.min(min + MAX_COLUMNS) {
                grid.widths.insert(c - 1, util::round2(width * 5.6));
            }
        }
        for row in sheet_xml.descendants().filter(|n| n.tag_name().name() == "row") {
            for c in children(row, "c") {
                let Some((r, col)) = attr(c, "r").and_then(cell_ref) else { continue };
                if r >= MAX_ROWS || col >= MAX_COLUMNS {
                    continue;
                }
                let style = attr(c, "s").and_then(|s| s.parse::<usize>().ok()).and_then(|i| styles.get(i)).cloned().unwrap_or_default();
                let raw = child(c, "v").and_then(|v| v.text()).unwrap_or("");
                let value = match attr(c, "t").unwrap_or("n") {
                    "s" => raw.parse::<usize>().ok().and_then(|i| shared.get(i)).cloned().unwrap_or_default(),
                    "inlineStr" => child(c, "is").map(rich_text).unwrap_or_default(),
                    "b" => if raw == "1" { "TRUE".into() } else { "FALSE".into() },
                    "str" | "e" => raw.to_string(),
                    _ => format_number(raw, style.format, date1904),
                };
                if value.is_empty() && style.fill.is_empty() {
                    continue;
                }
                grid.cells.insert((r, col), (value, style));
            }
        }
        for merge in sheet_xml.descendants().filter(|n| n.tag_name().name() == "mergeCell") {
            if let Some((a, b)) = attr(merge, "ref").and_then(|r| r.split_once(':')) {
                if let (Some((r0, c0)), Some((r1, c1))) = (cell_ref(a), cell_ref(b)) {
                    grid.merges.push((r0, c0, r1, c1));
                }
            }
        }
        trim_grid(&mut grid);
        grids.push(grid);
    }
    Ok(grids)
}

/// Rows and columns that only hold an empty filled cell at the far edge are dropped.
fn trim_grid(grid: &mut Grid) {
    let used: Vec<(usize, usize)> = grid.cells.iter().filter(|(_, (v, _))| !v.is_empty()).map(|(k, _)| *k).collect();
    let max_r = used.iter().map(|(r, _)| *r).max();
    let max_c = used.iter().map(|(_, c)| *c).max();
    if let (Some(max_r), Some(max_c)) = (max_r, max_c) {
        grid.cells.retain(|(r, c), _| *r <= max_r && *c <= max_c);
    } else {
        grid.cells.clear();
    }
}

fn rich_text(node: Node) -> String {
    node.descendants().filter(|n| n.tag_name().name() == "t").filter_map(|n| n.text()).collect()
}

fn shared_strings(zip: &mut ZipIn) -> Vec<String> {
    let Some(text) = zip.text("xl/sharedStrings.xml") else { return Vec::new() };
    let Ok(xml) = util::parse_xml(&text) else { return Vec::new() };
    xml.root_element().children().filter(|n| n.tag_name().name() == "si").map(|si| {
        // Phonetic runs (rPh) are not text.
        si.descendants().filter(|n| n.tag_name().name() == "t" && !n.ancestors().any(|a| a.tag_name().name() == "rPh")).filter_map(|n| n.text()).collect()
    }).collect()
}

fn cell_styles(zip: &mut ZipIn) -> Vec<CellStyle> {
    let Some(text) = zip.text("xl/styles.xml") else { return Vec::new() };
    let Ok(xml) = util::parse_xml(&text) else { return Vec::new() };
    let root = xml.root_element();
    let mut custom: HashMap<u32, String> = HashMap::new();
    for fmt in root.descendants().filter(|n| n.tag_name().name() == "numFmt") {
        if let (Some(id), Some(code)) = (attr(fmt, "numFmtId").and_then(|v| v.parse().ok()), attr(fmt, "formatCode")) {
            custom.insert(id, code.to_string());
        }
    }
    let fonts: Vec<(bool, bool, String, f32)> = child(root, "fonts")
        .map(|f| {
            children(f, "font")
                .map(|font| {
                    let color = child(font, "color").and_then(|c| attr(c, "rgb")).map(argb).unwrap_or_default();
                    let size = child(font, "sz").and_then(|s| attr(s, "val")).and_then(|v| v.parse().ok()).unwrap_or(0.0);
                    (child(font, "b").is_some(), child(font, "i").is_some(), color, size)
                })
                .collect()
        })
        .unwrap_or_default();
    let fills: Vec<String> = child(root, "fills")
        .map(|f| {
            children(f, "fill")
                .map(|fill| {
                    child(fill, "patternFill")
                        .filter(|p| attr(*p, "patternType").is_some_and(|t| t != "none"))
                        .and_then(|p| child(p, "fgColor"))
                        .and_then(|c| attr(c, "rgb"))
                        .map(argb)
                        .unwrap_or_default()
                })
                .collect()
        })
        .unwrap_or_default();
    let Some(xfs) = child(root, "cellXfs") else { return Vec::new() };
    children(xfs, "xf")
        .map(|xf| {
            let num: u32 = attr(xf, "numFmtId").and_then(|v| v.parse().ok()).unwrap_or(0);
            let font = attr(xf, "fontId").and_then(|v| v.parse::<usize>().ok()).and_then(|i| fonts.get(i)).cloned().unwrap_or_default();
            let fill = attr(xf, "fillId").and_then(|v| v.parse::<usize>().ok()).and_then(|i| fills.get(i)).cloned().unwrap_or_default();
            let align = child(xf, "alignment").and_then(|a| attr(a, "horizontal")).map(|h| match h {
                "center" | "centerContinuous" => "center",
                "right" => "right",
                "justify" => "justify",
                "left" => "left",
                _ => "",
            }).unwrap_or("").to_string();
            CellStyle {
                bold: font.0,
                italic: font.1,
                color: if font.2 == "#000000" { String::new() } else { font.2 },
                fill: if fill == "#ffffff" { String::new() } else { fill },
                size: if (font.3 - 11.0).abs() < 0.1 { 0.0 } else { font.3 },
                align,
                format: number_format(num, custom.get(&num).map(String::as_str)),
            }
        })
        .collect()
}

fn argb(value: &str) -> String {
    let hex = if value.len() == 8 { &value[2..] } else { value };
    util::normalize_color(hex)
}

fn number_format(id: u32, code: Option<&str>) -> Format {
    match id {
        14..=17 | 30 | 31 | 34..=36 | 50..=58 => return Format::Date,
        22 => return Format::DateTime,
        18..=21 | 45..=47 => return Format::Time,
        9 => return Format::Percent(0),
        10 => return Format::Percent(2),
        1 => return Format::Fixed(0, false),
        2 => return Format::Fixed(2, false),
        3 | 37 | 38 => return Format::Fixed(0, true),
        4 | 39 | 40 => return Format::Fixed(2, true),
        _ => {}
    }
    let Some(code) = code else { return Format::General };
    // Text in quotes and [colour] parts are not format letters.
    let mut plain = String::new();
    let mut quoted = false;
    let mut bracket = false;
    for c in code.chars() {
        match c {
            '"' => quoted = !quoted,
            '[' => bracket = true,
            ']' => bracket = false,
            _ if quoted || bracket => {}
            _ => plain.push(c.to_ascii_lowercase()),
        }
    }
    let plain = plain.split(';').next().unwrap_or("").to_string();
    let has_date = plain.contains('y') || plain.contains('d') || (plain.contains('m') && !plain.contains("mm:") && !plain.contains(":mm"));
    let has_time = plain.contains('h') || plain.contains("ss");
    if has_date && has_time {
        return Format::DateTime;
    }
    if has_date {
        return Format::Date;
    }
    if has_time {
        return Format::Time;
    }
    let decimals = plain.split_once('.').map(|(_, d)| d.chars().take_while(|c| *c == '0').count() as u8).unwrap_or(0);
    if plain.contains('%') {
        return Format::Percent(decimals);
    }
    if plain.contains('0') || plain.contains('#') {
        return Format::Fixed(decimals, plain.contains(','));
    }
    Format::General
}

fn format_number(raw: &str, format: Format, date1904: bool) -> String {
    let Ok(value) = raw.parse::<f64>() else { return raw.to_string() };
    match format {
        Format::Date => serial_date(value, date1904).0,
        Format::DateTime => {
            let (date, time) = serial_date(value, date1904);
            format!("{date} {time}")
        }
        Format::Time => serial_date(value, date1904).1,
        Format::Percent(d) => format!("{:.*}%", usize::from(d), value * 100.0),
        Format::Fixed(d, thousands) => {
            let text = format!("{:.*}", usize::from(d), value);
            if thousands {
                group_thousands(&text)
            } else {
                text
            }
        }
        Format::General => general(value),
    }
}

fn general(value: f64) -> String {
    if value.fract() == 0.0 && value.abs() < 1e15 {
        format!("{value:.0}")
    } else {
        let text = format!("{value:.10}");
        text.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

fn group_thousands(text: &str) -> String {
    let (int, frac) = text.split_once('.').map(|(a, b)| (a, Some(b))).unwrap_or((text, None));
    let (sign, digits) = int.strip_prefix('-').map(|d| ("-", d)).unwrap_or(("", int));
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    match frac {
        Some(f) => format!("{sign}{out}.{f}"),
        None => format!("{sign}{out}"),
    }
}

/// Spreadsheet serial day → ("yyyy-mm-dd", "hh:mm[:ss]").
pub fn serial_date(serial: f64, date1904: bool) -> (String, String) {
    let mut days = serial.floor() as i64;
    let seconds = ((serial - serial.floor()) * 86400.0).round() as i64;
    if date1904 {
        days += 1462;
    }
    // The format's 1900 leap-year bug: serial 60 is the non-existent 1900-02-29.
    if days > 59 {
        days -= 1;
    }
    // Days since 1899-12-31 → civil date (Howard Hinnant's algorithm from 1970-01-01).
    let z = days - 25568 + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    let (h, min, s) = (seconds / 3600, (seconds % 3600) / 60, seconds % 60);
    let time = if s == 0 { format!("{h:02}:{min:02}") } else { format!("{h:02}:{min:02}:{s:02}") };
    (format!("{y:04}-{m:02}-{d:02}"), time)
}

/// What calamine does not give for an .xls: each cell's style (number format, bold, italic,
/// alignment) and the merged ranges, read from the BIFF8 records of the Workbook stream.
#[derive(Default)]
struct XlsLook {
    date1904: bool,
    sheets: HashMap<String, XlsSheet>,
}

#[derive(Default)]
struct XlsSheet {
    cells: HashMap<(usize, usize), CellStyle>,
    merges: Vec<(usize, usize, usize, usize)>,
}

fn xls_look(bytes: &[u8]) -> XlsLook {
    let mut look = XlsLook::default();
    let Ok(mut file) = cfb::CompoundFile::open(std::io::Cursor::new(bytes)) else { return look };
    let mut stream = Vec::new();
    {
        use std::io::Read;
        let Ok(mut s) = file.open_stream("/Workbook") else { return look };
        if s.read_to_end(&mut stream).is_err() {
            return look;
        }
    }
    let u16_at = |d: &[u8], i: usize| d.get(i..i + 2).map(|b| u16::from_le_bytes([b[0], b[1]])).unwrap_or(0);
    let u32_at = |d: &[u8], i: usize| d.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).unwrap_or(0);
    // XLUnicodeString chars: a flags byte (bit 0: two bytes a char) then `count` chars.
    let chars = |d: &[u8], at: usize, count: usize| -> String {
        let wide = d.get(at).is_some_and(|f| f & 1 == 1);
        let body = d.get(at + 1..).unwrap_or(&[]);
        if wide {
            let units: Vec<u16> = body.chunks_exact(2).take(count).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
            String::from_utf16_lossy(&units)
        } else {
            body.iter().take(count).map(|&b| b as char).collect()
        }
    };
    let records = |from: usize| {
        let stream = &stream;
        let mut at = from;
        std::iter::from_fn(move || {
            let kind = u16_at(stream, at);
            let len = u16_at(stream, at + 2) as usize;
            let data = stream.get(at + 4..at + 4 + len)?;
            at += 4 + len;
            Some((kind, data))
        })
    };
    let mut fonts: Vec<(bool, bool)> = Vec::new();
    let mut codes: HashMap<u32, String> = HashMap::new();
    let mut xfs: Vec<CellStyle> = Vec::new();
    let mut xf_raw: Vec<(usize, u32, u8)> = Vec::new();
    let mut sheets: Vec<(String, usize)> = Vec::new();
    for (kind, data) in records(0) {
        match kind {
            0x000A => break,
            0x0022 => look.date1904 = u16_at(data, 0) == 1,
            0x0031 => fonts.push((u16_at(data, 6) >= 700, u16_at(data, 2) & 2 != 0)),
            0x041E => {
                let count = u16_at(data, 2) as usize;
                codes.insert(u32::from(u16_at(data, 0)), chars(data, 4, count));
            }
            0x00E0 => xf_raw.push((u16_at(data, 0) as usize, u32::from(u16_at(data, 2)), data.get(6).copied().unwrap_or(0) & 7)),
            0x0085 => {
                let count = data.get(6).copied().unwrap_or(0) as usize;
                if data.get(5) == Some(&0) {
                    sheets.push((chars(data, 7, count), u32_at(data, 0) as usize));
                }
            }
            _ => {}
        }
    }
    for (font, format, align) in xf_raw {
        // Font index 4 is never written: indices above it are one further on.
        let (bold, italic) = fonts.get(if font > 4 { font - 1 } else { font }).copied().unwrap_or_default();
        xfs.push(CellStyle {
            bold,
            italic,
            align: match align {
                1 => "left",
                2 | 6 => "center",
                3 => "right",
                5 => "justify",
                _ => "",
            }
            .into(),
            format: number_format(format, codes.get(&format).map(String::as_str)),
            ..Default::default()
        });
    }
    for (name, offset) in sheets {
        let mut sheet = XlsSheet::default();
        let mut put = |r: u16, c: u16, xf: u16| {
            if let Some(style) = xfs.get(xf as usize) {
                sheet.cells.insert((r as usize, c as usize), style.clone());
            }
        };
        for (kind, data) in records(offset).skip(1) {
            match kind {
                0x000A | 0x0809 => break,
                0x0203 | 0x027E | 0x00FD | 0x0204 | 0x0006 | 0x0205 | 0x0201 => put(u16_at(data, 0), u16_at(data, 2), u16_at(data, 4)),
                0x00BD | 0x00BE => {
                    let step = if kind == 0x00BD { 6 } else { 2 };
                    let (row, first) = (u16_at(data, 0), u16_at(data, 2));
                    let count = data.len().saturating_sub(6) / step;
                    for i in 0..count {
                        put(row, first + i as u16, u16_at(data, 4 + i * step));
                    }
                }
                0x00E5 => {
                    for i in 0..u16_at(data, 0) as usize {
                        let at = 2 + i * 8;
                        let (r0, r1, c0, c1) = (u16_at(data, at), u16_at(data, at + 2), u16_at(data, at + 4), u16_at(data, at + 6));
                        sheet.merges.push((r0 as usize, c0 as usize, r1 as usize, c1 as usize));
                    }
                }
                _ => {}
            }
        }
        look.sheets.insert(name, sheet);
    }
    look
}

/// OpenDocument spreadsheets read directly: each cell keeps the text the app displayed
/// (formats such as 25 % or 1,200.50 included), its spans, bold/italic/colour/fill and alignment.
fn read_ods(bytes: &[u8]) -> util::Result<Vec<Grid>> {
    let mut zip = ZipIn::open(bytes)?;
    let text = zip.text("content.xml").ok_or("no content.xml")?;
    let xml = util::parse_xml(&text)?;
    let root = xml.root_element();
    let mut styles: HashMap<String, CellStyle> = HashMap::new();
    if let Some(auto) = child(root, "automatic-styles") {
        for style in children(auto, "style").filter(|s| attr(*s, "family") == Some("table-cell")) {
            let mut cs = CellStyle::default();
            if let Some(p) = child(style, "table-cell-properties") {
                cs.fill = attr(p, "background-color").filter(|c| *c != "transparent").map(util::normalize_color).unwrap_or_default();
                if cs.fill == "#ffffff" {
                    cs.fill.clear();
                }
            }
            if let Some(t) = child(style, "text-properties") {
                cs.bold = attr(t, "font-weight").is_some_and(|w| w == "bold" || w.parse::<u32>().is_ok_and(|n| n >= 600));
                cs.italic = attr(t, "font-style") == Some("italic");
                cs.color = attr(t, "color").map(util::normalize_color).filter(|c| c != "#000000").unwrap_or_default();
            }
            if let Some(p) = child(style, "paragraph-properties") {
                cs.align = match attr(p, "text-align") {
                    Some("center") => "center",
                    Some("end" | "right") => "right",
                    Some("justify") => "justify",
                    Some("start" | "left") => "left",
                    _ => "",
                }
                .into();
            }
            if let Some(name) = attr(style, "name") {
                styles.insert(name.to_string(), cs);
            }
        }
    }
    let spreadsheet = root.descendants().find(|n| n.tag_name().name() == "spreadsheet").ok_or("no spreadsheet")?;
    let mut grids = Vec::new();
    for table in children(spreadsheet, "table") {
        let mut grid = Grid { name: attr(table, "name").unwrap_or("").to_string(), cells: HashMap::new(), merges: Vec::new(), widths: HashMap::new() };
        let mut rows = Vec::new();
        collect_rows(table, &mut rows);
        let mut r = 0usize;
        for row in rows {
            if r >= MAX_ROWS {
                break;
            }
            let repeat_rows: usize = attr(row, "number-rows-repeated").and_then(|v| v.parse().ok()).unwrap_or(1);
            let mut c = 0usize;
            let mut row_cells = Vec::new();
            for cell in row.children().filter(|n| n.is_element()) {
                let repeat: usize = attr(cell, "number-columns-repeated").and_then(|v| v.parse().ok()).unwrap_or(1);
                if cell.tag_name().name() == "table-cell" {
                    let value = ods_cell_text(cell);
                    if !value.is_empty() && c < MAX_COLUMNS {
                        let style = attr(cell, "style-name").and_then(|s| styles.get(s)).cloned().unwrap_or_default();
                        for k in 0..repeat.min(MAX_COLUMNS) {
                            row_cells.push((c + k, value.clone(), style.clone()));
                        }
                    }
                    let span_c: usize = attr(cell, "number-columns-spanned").and_then(|v| v.parse().ok()).unwrap_or(1);
                    let span_r: usize = attr(cell, "number-rows-spanned").and_then(|v| v.parse().ok()).unwrap_or(1);
                    if span_c > 1 || span_r > 1 {
                        grid.merges.push((r, c, r + span_r - 1, c + span_c - 1));
                    }
                }
                c = c.saturating_add(repeat);
            }
            // A repeated row with content is copied; empty repeated rows (often a million) only advance.
            let copies = if row_cells.is_empty() { 1 } else { repeat_rows.min(MAX_ROWS - r) };
            for k in 0..copies {
                for (col, value, style) in &row_cells {
                    grid.cells.insert((r + k, *col), (value.clone(), style.clone()));
                }
            }
            r = r.saturating_add(repeat_rows);
        }
        trim_grid(&mut grid);
        grids.push(grid);
    }
    Ok(grids)
}

fn collect_rows<'a, 'i>(node: Node<'a, 'i>, out: &mut Vec<Node<'a, 'i>>) {
    for n in node.children().filter(|n| n.is_element()) {
        match n.tag_name().name() {
            "table-row" => out.push(n),
            "table-header-rows" | "table-rows" | "table-row-group" => collect_rows(n, out),
            _ => {}
        }
    }
}

fn ods_cell_text(cell: Node) -> String {
    fn walk(node: Node, out: &mut String) {
        for n in node.children() {
            if n.is_text() {
                out.push_str(n.text().unwrap_or(""));
            } else if n.is_element() {
                match n.tag_name().name() {
                    "s" => out.push_str(&" ".repeat(attr(n, "c").and_then(|v| v.parse().ok()).unwrap_or(1))),
                    "tab" => out.push('\t'),
                    "line-break" => out.push('\n'),
                    "annotation" => {}
                    _ => walk(n, out),
                }
            }
        }
    }
    let mut lines = Vec::new();
    for p in children(cell, "p") {
        let mut line = String::new();
        walk(p, &mut line);
        lines.push(line);
    }
    if lines.is_empty() {
        return attr(cell, "value").unwrap_or("").to_string();
    }
    lines.join("\n")
}

fn read_calamine(bytes: &[u8], look: &XlsLook) -> util::Result<Vec<Grid>> {
    use calamine::{open_workbook_auto_from_rs, Data, Reader};
    let mut workbook = open_workbook_auto_from_rs(std::io::Cursor::new(bytes.to_vec())).map_err(|e| format!("could not read the spreadsheet: {e}"))?;
    let mut grids = Vec::new();
    let none = XlsSheet::default();
    for name in workbook.sheet_names().to_vec() {
        let Ok(range) = workbook.worksheet_range(&name) else { continue };
        let sheet = look.sheets.get(&name).unwrap_or(&none);
        let (r0, c0) = range.start().map(|(r, c)| (r as usize, c as usize)).unwrap_or((0, 0));
        let mut grid = Grid { name: name.clone(), cells: HashMap::new(), merges: sheet.merges.clone(), widths: HashMap::new() };
        for (r, row) in range.rows().enumerate().take(MAX_ROWS) {
            for (c, cell) in row.iter().enumerate().take(MAX_COLUMNS) {
                let style = sheet.cells.get(&(r + r0, c + c0)).cloned().unwrap_or_default();
                let value = match cell {
                    Data::Empty => continue,
                    Data::Float(f) if style.format != Format::General => format_number(&f.to_string(), style.format, look.date1904),
                    Data::Int(i) if style.format != Format::General => format_number(&i.to_string(), style.format, look.date1904),
                    Data::DateTime(dt) if matches!(style.format, Format::Date | Format::DateTime | Format::Time) => format_number(&dt.as_f64().to_string(), style.format, look.date1904),
                    Data::Float(f) => general(*f),
                    Data::Int(i) => i.to_string(),
                    Data::Bool(b) => if *b { "TRUE".into() } else { "FALSE".into() },
                    Data::DateTime(dt) => {
                        let (date, time) = serial_date(dt.as_f64(), false);
                        if dt.as_f64().fract() == 0.0 {
                            date
                        } else if dt.as_f64() < 1.0 {
                            time
                        } else {
                            format!("{date} {time}")
                        }
                    }
                    other => other.to_string(),
                };
                if !value.is_empty() {
                    grid.cells.insert((r + r0, c + c0), (value, style));
                }
            }
        }
        // Leading empty rows / columns of the used range are not part of the table.
        let min_r = grid.cells.keys().map(|(r, _)| *r).min().unwrap_or(0);
        let min_c = grid.cells.keys().map(|(_, c)| *c).min().unwrap_or(0);
        grid.cells = grid.cells.into_iter().map(|((r, c), v)| ((r - min_r, c - min_c), v)).collect();
        grid.merges = grid
            .merges
            .iter()
            .filter(|m| m.0 >= min_r && m.1 >= min_c)
            .map(|&(a, b, c, d)| (a - min_r, b - min_c, c - min_r, d - min_c))
            .collect();
        grids.push(grid);
    }
    Ok(grids)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_and_numbers() {
        assert_eq!(serial_date(45292.0, false).0, "2024-01-01");
        assert_eq!(serial_date(1.0, false).0, "1900-01-01");
        assert_eq!(serial_date(61.0, false).0, "1900-03-01");
        assert_eq!(serial_date(45292.5, false).1, "12:00");
        assert_eq!(group_thousands("-1234567.50"), "-1,234,567.50");
        assert_eq!(format_number("0.256", Format::Percent(1), false), "25.6%");
        assert_eq!(number_format(0, Some("yyyy\"년\" m\"월\"")), Format::Date);
        assert_eq!(cell_ref("AB12"), Some((11, 27)));
    }
}
