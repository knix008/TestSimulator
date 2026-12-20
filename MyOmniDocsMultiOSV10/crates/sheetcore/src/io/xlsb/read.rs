//! Reading a binary workbook: its parts become the XML parts of a package, which the .xlsx reader takes.

use super::formula::{err_text, tokens, Book, DefName, Extern, Linked, Source, TableInfo, Tokens};
use super::names::*;
use super::pivot;
use super::records::{records, Cur};
use crate::addr::cell_name;
use crate::io::Loaded;
use crate::util::{attr, parse_xml, resolve_path, xml_escape, ZipIn, ZipOut};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fmt::Write as _;

pub(super) const MAIN: &str = "xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"";

#[derive(Clone)]
struct Rel {
    id: String,
    kind: String,
    target: String,
    external: bool,
}

fn rels_path(part: &str) -> String {
    let (dir, file) = part.rsplit_once('/').unwrap_or(("", part));
    if dir.is_empty() { format!("_rels/{file}.rels") } else { format!("{dir}/_rels/{file}.rels") }
}

fn rels_of(zip: &mut ZipIn, part: &str) -> Vec<Rel> {
    let dir = part.rsplit_once('/').map_or("", |x| x.0);
    let Some(text) = zip.text(&rels_path(part)) else { return Vec::new() };
    let Ok(xml) = parse_xml(&text) else { return Vec::new() };
    xml.descendants()
        .filter(|n| n.tag_name().name() == "Relationship")
        .filter_map(|n| {
            let external = attr(n, "TargetMode") == Some("External");
            let target = attr(n, "Target")?;
            Some(Rel {
                id: attr(n, "Id")?.to_string(),
                kind: attr(n, "Type").unwrap_or("").rsplit('/').next().unwrap_or("").to_string(),
                target: if external { target.to_string() } else { resolve_path(dir, target) },
                external,
            })
        })
        .collect()
}

fn xml_name(part: &str) -> String {
    format!("{}.xml", part.strip_suffix(".bin").unwrap_or(part))
}

/// Text of a cell: characters XML has no place for as `_x0007_`.
fn cell_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for (i, c) in s.char_indices() {
        match c {
            '\u{0}'..='\u{8}' | '\u{b}' | '\u{c}' | '\r' | '\u{e}'..='\u{1f}' => {
                let _ = write!(out, "_x{:04X}_", c as u32);
            }
            '_' if s.as_bytes().get(i + 1) == Some(&b'x') && s.as_bytes().get(i + 6) == Some(&b'_') => out.push_str("_x005F_"),
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(c),
        }
    }
    out
}

/// Text of an attribute: line ends stay what they are.
pub(super) fn attr_text(s: &str) -> String {
    xml_escape(s).replace('\r', "&#13;").replace('\n', "&#10;").replace('\t', "&#9;")
}

pub(super) fn num(v: f64) -> String {
    format!("{v}")
}

/// Four numbers of an area: first and last row, first and last column.
#[derive(Clone, Copy, Default)]
pub(super) struct Area {
    pub r1: u32,
    pub r2: u32,
    pub c1: u32,
    pub c2: u32,
}

impl Area {
    pub(super) fn of(c: &mut Cur) -> Area {
        Area { r1: c.u32(), r2: c.u32(), c1: c.u32(), c2: c.u32() }
    }
    fn has(&self, r: u32, c: u32) -> bool {
        (self.r1..=self.r2).contains(&r) && (self.c1..=self.c2).contains(&c)
    }
    pub(super) fn a1(&self) -> String {
        let a = cell_name(self.r1, self.c1);
        if (self.r1, self.c1) == (self.r2, self.c2) { a } else { format!("{a}:{}", cell_name(self.r2, self.c2)) }
    }
}

/// A counted list of areas: its first cell, and the text of all.
fn areas(c: &mut Cur) -> ((u32, u32), String) {
    let n = (c.u32() as usize).min(c.left() / 16);
    let list: Vec<Area> = (0..n).map(|_| Area::of(c)).collect();
    let first = list.first().map_or((0, 0), |a| (a.r1, a.c1));
    (first, list.iter().map(Area::a1).collect::<Vec<_>>().join(" "))
}

// ───────────────────────── looks

/// The attributes of a colour; None: no colour is set.
fn color(c: &mut Cur, palette: &[String]) -> Option<String> {
    let kind = c.u8();
    let index = c.u8() as usize;
    let tint = c.u16() as i16;
    let rgba = c.take(4);
    let tint = if tint == 0 { String::new() } else { format!(" tint=\"{}\"", tint as f64 / 32767.0) };
    match kind >> 1 {
        1 => Some(match palette.get(index) {
            Some(p) => format!(" rgb=\"FF{p}\"{tint}"),
            None => format!(" indexed=\"{index}\"{tint}"),
        }),
        2 if rgba.len() == 4 => Some(format!(" rgb=\"FF{:02X}{:02X}{:02X}\"{tint}", rgba[0], rgba[1], rgba[2])),
        // (The theme's colours are counted as in XML.)
        3 => Some(format!(" theme=\"{index}\"{tint}")),
        _ => None,
    }
}

/// The elements of a font.
fn font(b: &[u8], palette: &[String], rich: bool) -> String {
    let mut c = Cur::new(b);
    let (height, flags, weight, script) = (c.u16(), c.u16(), c.u16(), c.u16());
    let (line, family, charset) = (c.u8(), c.u8(), c.u8());
    c.u8();
    let col = color(&mut c, palette);
    let scheme = c.u8();
    let name = c.string();
    let mut x = String::new();
    for (on, tag) in [(weight >= 600, "b"), (flags & 2 != 0, "i"), (flags & 8 != 0, "strike"), (flags & 0x10 != 0, "outline"), (flags & 0x20 != 0, "shadow")] {
        if on {
            let _ = write!(x, "<{tag}/>");
        }
    }
    if let Some(u) = name_of(&UNDERLINES, line as u32) {
        let _ = write!(x, "<u val=\"{u}\"/>");
    }
    if let Some(v) = [None, Some("superscript"), Some("subscript")].get(script as usize).copied().flatten() {
        let _ = write!(x, "<vertAlign val=\"{v}\"/>");
    }
    let _ = write!(x, "<sz val=\"{}\"/>", height as f64 / 20.0);
    if let Some(a) = col {
        let _ = write!(x, "<color{a}/>");
    }
    let _ = write!(x, "<{} val=\"{}\"/>", if rich { "rFont" } else { "name" }, xml_escape(&name));
    if family > 0 {
        let _ = write!(x, "<family val=\"{family}\"/>");
    }
    if charset > 1 {
        let _ = write!(x, "<charset val=\"{charset}\"/>");
    }
    if let Some(s) = [None, Some("major"), Some("minor")].get(scheme as usize).copied().flatten() {
        let _ = write!(x, "<scheme val=\"{s}\"/>");
    }
    x
}

fn gradient(path: bool, v: &[f64; 5], stops: &str) -> String {
    let kind = if path { " type=\"path\"" } else { "" };
    format!("<gradientFill{kind} degree=\"{}\" left=\"{}\" right=\"{}\" top=\"{}\" bottom=\"{}\">{stops}</gradientFill>", v[0], v[1], v[2], v[3], v[4])
}

fn stop(at: f64, c: Option<String>) -> String {
    format!("<stop position=\"{at}\"><color{}/></stop>", c.unwrap_or_default())
}

fn fill(b: &[u8], palette: &[String]) -> String {
    let mut c = Cur::new(b);
    let pattern = c.u32();
    let (fg, bg) = (color(&mut c, palette), color(&mut c, palette));
    if pattern == GRADIENT {
        let path = c.u32() == 1;
        let v = [c.f64(), c.f64(), c.f64(), c.f64(), c.f64()];
        let n = (c.u32() as usize).min(c.left() / 16);
        let stops: String = (0..n)
            .map(|_| {
                let col = color(&mut c, palette);
                stop(c.f64(), col)
            })
            .collect();
        return format!("<fill>{}</fill>", gradient(path, &v, &stops));
    }
    let mut x = format!("<fill><patternFill patternType=\"{}\">", PATTERNS.get(pattern as usize).unwrap_or(&"none"));
    for (tag, col) in [("fgColor", fg), ("bgColor", bg)] {
        if let Some(a) = col {
            let _ = write!(x, "<{tag}{a}/>");
        }
    }
    x + "</patternFill></fill>"
}

fn edge(tag: &str, style: u16, col: Option<String>) -> String {
    match BORDERS.get(style as usize).filter(|_| style > 0) {
        Some(s) => format!("<{tag} style=\"{s}\">{}</{tag}>", col.map_or(String::new(), |a| format!("<color{a}/>"))),
        None => format!("<{tag}/>"),
    }
}

fn border(b: &[u8], palette: &[String]) -> String {
    let mut c = Cur::new(b);
    let flags = c.u8();
    let mut side = |tag| {
        let s = c.u16();
        edge(tag, s & 0xFF, color(&mut c, palette))
    };
    let (top, bottom, left, right, diagonal) = (side("top"), side("bottom"), side("left"), side("right"), side("diagonal"));
    let mut x = String::from("<border");
    if flags & 2 != 0 {
        x.push_str(" diagonalUp=\"1\"");
    }
    if flags & 1 != 0 {
        x.push_str(" diagonalDown=\"1\"");
    }
    x + ">" + &left + &right + &top + &bottom + &diagonal + "</border>"
}

fn xf(b: &[u8], cell: bool) -> String {
    let mut c = Cur::new(b);
    let (parent, fmt, font, fill, border) = (c.u16(), c.u16(), c.u16(), c.u16(), c.u16());
    let (turn, indent, flags, used) = (c.u8(), c.u8(), c.u16(), c.u16());
    let mut x = format!("<xf numFmtId=\"{fmt}\" fontId=\"{font}\" fillId=\"{fill}\" borderId=\"{border}\"");
    if cell {
        let _ = write!(x, " xfId=\"{}\"", if parent == 0xFFFF { 0 } else { parent });
    }
    for (i, n) in ["NumberFormat", "Font", "Alignment", "Border", "Fill", "Protection"].iter().enumerate() {
        // (For a named style the mark means that it leaves the matter alone.)
        if used >> i & 1 == 1 {
            let _ = write!(x, " apply{n}=\"{}\"", cell as u8);
        }
    }
    x.push('>');
    let mut a = String::new();
    if flags & 7 != 0 {
        let _ = write!(a, " horizontal=\"{}\"", H_ALIGN[(flags & 7) as usize]);
    }
    let v = (flags >> 3 & 7) as usize;
    if v != 2 && v < V_ALIGN.len() {
        let _ = write!(a, " vertical=\"{}\"", V_ALIGN[v]);
    }
    for (on, text) in [(turn > 0, format!(" textRotation=\"{turn}\"")), (flags & 0x40 != 0, " wrapText=\"1\"".into()), (indent > 0, format!(" indent=\"{indent}\"")), (flags & 0x80 != 0, " justifyLastLine=\"1\"".into()), (flags & 0x100 != 0, " shrinkToFit=\"1\"".into()), (flags >> 10 & 3 != 0, format!(" readingOrder=\"{}\"", flags >> 10 & 3))] {
        if on {
            a.push_str(&text);
        }
    }
    if !a.is_empty() {
        let _ = write!(x, "<alignment{a}/>");
    }
    if flags & 0x1000 == 0 || flags & 0x2000 != 0 {
        let _ = write!(x, "<protection locked=\"{}\" hidden=\"{}\"/>", flags >> 12 & 1, flags >> 13 & 1);
    }
    x + "</xf>"
}

/// A formatting of rules, filters and tables.
fn dxf(b: &[u8], palette: &[String], formats: &HashMap<u16, String>) -> String {
    let mut c = Cur::new(b);
    c.u32();
    let n = c.u16();
    let (mut font, mut num_fmt, mut lines, mut guard) = (String::new(), String::new(), BTreeMap::new(), String::new());
    let (mut pattern, mut fg, mut bg, mut grad, mut stops) = (None, None, None, None, String::new());
    let (mut up, mut down, mut fmt_id) = (false, false, None);
    for _ in 0..n {
        if c.left() < 4 {
            break;
        }
        let kind = c.u16();
        let size = (c.u16() as usize).saturating_sub(4);
        let mut d = Cur::new(c.take(size));
        match kind {
            0 => pattern = Some(d.u8()),
            1 => fg = color(&mut d, palette),
            2 => bg = color(&mut d, palette),
            3 => grad = Some((d.u32() == 1, [d.f64(), d.f64(), d.f64(), d.f64(), d.f64()])),
            4 => {
                d.u16();
                let at = d.f64();
                stops += &stop(at, color(&mut d, palette));
            }
            5 => {
                if let Some(a) = color(&mut d, palette) {
                    let _ = write!(font, "<color{a}/>");
                }
            }
            6..=10 => {
                let col = color(&mut d, palette);
                let i = [2, 3, 0, 1, 4][kind as usize - 6];
                lines.insert(i, edge(["left", "right", "top", "bottom", "diagonal"][i], d.u16() & 0xFF, col));
            }
            13 => up = d.u8() == 1,
            14 => down = d.u8() == 1,
            24 => {
                let n = d.u16() as usize;
                let _ = write!(font, "<name val=\"{}\"/>", xml_escape(&d.chars(n)));
            }
            25 => {
                let _ = write!(font, "<b val=\"{}\"/>", (d.u16() >= 600) as u8);
            }
            26 => {
                let _ = write!(font, "<u val=\"{}\"/>", name_of(&UNDERLINES, d.u16() as u32).unwrap_or("none"));
            }
            27 => {
                let _ = write!(font, "<vertAlign val=\"{}\"/>", ["baseline", "superscript", "subscript"].get(d.u16() as usize).unwrap_or(&"baseline"));
            }
            28 | 29 => {
                let _ = write!(font, "<{} val=\"{}\"/>", if kind == 28 { "i" } else { "strike" }, (d.u8() == 1) as u8);
            }
            36 => {
                let _ = write!(font, "<sz val=\"{}\"/>", d.u32() as f64 / 20.0);
            }
            38 => {
                let n = d.u16() as usize;
                num_fmt = d.chars(n);
            }
            41 => fmt_id = Some(d.u16()),
            43 => {
                let _ = write!(guard, " locked=\"{}\"", d.u8());
            }
            44 => {
                let _ = write!(guard, " hidden=\"{}\"", d.u8());
            }
            _ => {}
        }
    }
    let mut x = String::from("<dxf>");
    if !font.is_empty() {
        let _ = write!(x, "<font>{font}</font>");
    }
    if let Some(id) = fmt_id.or((!num_fmt.is_empty()).then_some(164)) {
        let code = if num_fmt.is_empty() { formats.get(&id).cloned().or_else(|| crate::io::xlsx::builtin_format(id as u32).map(String::from)).unwrap_or_default() } else { num_fmt };
        let _ = write!(x, "<numFmt numFmtId=\"{id}\" formatCode=\"{}\"/>", attr_text(&code));
    }
    if let Some((path, v)) = grad {
        let _ = write!(x, "<fill>{}</fill>", gradient(path, &v, &stops));
    } else if pattern.is_some() || fg.is_some() || bg.is_some() {
        x.push_str("<fill><patternFill");
        if let Some(p) = pattern.and_then(|p| PATTERNS.get(p as usize)) {
            let _ = write!(x, " patternType=\"{p}\"");
        }
        x.push('>');
        for (tag, col) in [("fgColor", fg), ("bgColor", bg)] {
            if let Some(a) = col {
                let _ = write!(x, "<{tag}{a}/>");
            }
        }
        x.push_str("</patternFill></fill>");
    }
    if !lines.is_empty() {
        let _ = write!(x, "<border diagonalUp=\"{}\" diagonalDown=\"{}\">{}</border>", up as u8, down as u8, lines.into_values().collect::<String>());
    }
    if !guard.is_empty() {
        let _ = write!(x, "<protection{guard}/>");
    }
    x + "</dxf>"
}

#[derive(Default)]
struct Looks {
    xml: String,
    /// The fonts as runs of text have them.
    runs: Vec<String>,
    palette: Vec<String>,
}

fn styles(data: &[u8]) -> Looks {
    // (Colours of its own stand behind all that use them.)
    let palette: Vec<String> = records(data).filter(|r| r.0 == 475 && r.1.len() >= 3).map(|(_, b)| format!("{:02X}{:02X}{:02X}", b[0], b[1], b[2])).collect();
    let mut formats = HashMap::new();
    let (mut fmts, mut fonts, mut fills, mut borders, mut base, mut cells, mut named, mut dxfs) = (String::new(), String::new(), String::new(), String::new(), String::new(), String::new(), String::new(), String::new());
    let mut runs = Vec::new();
    let mut in_cells = false;
    for (id, b) in records(data) {
        let mut c = Cur::new(b);
        match id {
            44 => {
                let (n, code) = (c.u16(), c.string());
                let _ = write!(fmts, "<numFmt numFmtId=\"{n}\" formatCode=\"{}\"/>", attr_text(&code));
                formats.insert(n, code);
            }
            43 => {
                let _ = write!(fonts, "<font>{}</font>", font(b, &palette, false));
                runs.push(format!("<rPr>{}</rPr>", font(b, &palette, true)));
            }
            45 => fills += &fill(b, &palette),
            46 => borders += &border(b, &palette),
            617 => in_cells = true,
            47 if in_cells => cells += &xf(b, true),
            47 => base += &xf(b, false),
            48 => {
                let (x, flags, builtin, level, name) = (c.u32(), c.u16(), c.u8(), c.u8(), c.string());
                let _ = write!(named, "<cellStyle name=\"{}\" xfId=\"{x}\"", attr_text(&name));
                if flags & 1 != 0 {
                    let _ = write!(named, " builtinId=\"{builtin}\"");
                    if matches!(builtin, 1 | 2) {
                        let _ = write!(named, " iLevel=\"{level}\"");
                    }
                }
                for (bit, k) in [(2, "hidden"), (4, "customBuiltin")] {
                    if flags & bit != 0 {
                        let _ = write!(named, " {k}=\"1\"");
                    }
                }
                named.push_str("/>");
            }
            507 => dxfs += &dxf(b, &palette, &formats),
            _ => {}
        }
    }
    let mut x = format!("<styleSheet {MAIN}>");
    for (tag, body) in [("numFmts", fmts), ("fonts", fonts), ("fills", fills), ("borders", borders), ("cellStyleXfs", base), ("cellXfs", cells), ("cellStyles", named), ("dxfs", dxfs)] {
        if !body.is_empty() {
            let _ = write!(x, "<{tag}>{body}</{tag}>");
        }
    }
    x.push_str("</styleSheet>");
    Looks { xml: x, runs, palette }
}

/// The pieces of a text with looks of its own.
fn rich(c: &mut Cur, looks: &Looks) -> String {
    let flags = c.u8();
    let text = c.string();
    let runs: Vec<(usize, usize)> = if flags & 1 != 0 {
        let n = (c.u32() as usize).min(c.left() / 4);
        (0..n).map(|_| (c.u16() as usize, c.u16() as usize)).collect()
    } else {
        Vec::new()
    };
    let plain = |s: &str| format!("<t xml:space=\"preserve\">{}</t>", cell_text(s));
    if runs.is_empty() {
        return plain(&text);
    }
    let units: Vec<u16> = text.encode_utf16().collect();
    let part = |a: usize, b: usize| String::from_utf16_lossy(&units[a.min(units.len())..b.min(units.len()).max(a.min(units.len()))]);
    let mut x = String::new();
    if runs[0].0 > 0 {
        let _ = write!(x, "<r>{}</r>", plain(&part(0, runs[0].0)));
    }
    for (i, (from, f)) in runs.iter().enumerate() {
        let to = runs.get(i + 1).map_or(units.len(), |r| r.0);
        let _ = write!(x, "<r>{}{}</r>", looks.runs.get(*f).map_or("", String::as_str), plain(&part(*from, to)));
    }
    x
}

fn strings(data: &[u8], looks: &Looks) -> String {
    let mut x = format!("<sst {MAIN}>");
    for (_, b) in records(data).filter(|r| r.0 == 19) {
        let _ = write!(x, "<si>{}</si>", rich(&mut Cur::new(b), looks));
    }
    x + "</sst>"
}

fn comments(data: &[u8], looks: &Looks) -> String {
    let mut x = format!("<comments {MAIN}><authors>");
    let mut list = false;
    for (id, b) in records(data) {
        let mut c = Cur::new(b);
        match id {
            632 => {
                let _ = write!(x, "<author>{}</author>", xml_escape(&c.string()));
            }
            633 => {
                list = true;
                x.push_str("</authors><commentList>");
            }
            635 => {
                let author = c.u32();
                let _ = write!(x, "<comment ref=\"{}\" authorId=\"{author}\">", Area::of(&mut c).a1());
            }
            637 => {
                let _ = write!(x, "<text>{}</text>", rich(&mut c, looks));
            }
            636 => x.push_str("</comment>"),
            _ => {}
        }
    }
    x + if list { "</commentList></comments>" } else { "</authors></comments>" }
}

// ───────────────────────── the parts formulas need first

fn table_info(data: &[u8], sheet: u32) -> TableInfo {
    let mut t = TableInfo { sheet, ..Default::default() };
    for (id, b) in records(data) {
        let mut c = Cur::new(b);
        match id {
            343 => {
                c.take(20);
                t.id = c.u32();
                c.take(40);
                let name = c.text();
                t.name = c.text().or(name).unwrap_or_default();
            }
            347 => {
                c.take(24);
                let (name, caption) = (c.text(), c.text());
                t.columns.push(caption.or(name).unwrap_or_default());
            }
            _ => {}
        }
    }
    t
}

/// What a name of another workbook means there.
fn far_place(c: &mut Cur, sheets: &[String]) -> String {
    let kind = c.u8();
    let (a, _) = (c.u16() as usize, c.u16());
    let sheet = sheets.get(a).filter(|_| matches!(kind, 0x3A | 0x3B));
    let Some(sheet) = sheet else { return "#REF!".into() };
    let rows = [c.u16() as u32, if kind == 0x3B { c.u16() as u32 } else { 0 }];
    let one = |r: u32, c: u16| format!("{}{}{}{}", if c & 0x4000 == 0 { "$" } else { "" }, crate::addr::col_name(c as u32 & 0x3FFF), if c & 0x8000 == 0 { "$" } else { "" }, r + 1);
    let mut x = format!("{}!{}", super::formula::quoted(sheet), one(rows[0], c.u16()));
    if kind == 0x3B {
        let _ = write!(x, ":{}", one(rows[1], c.u16()));
    }
    x
}

/// Another workbook: what formulas need of it, and its part.
fn link(data: &[u8]) -> (Linked, String) {
    let mut l = Linked::default();
    let mut x = format!("<externalLink {MAIN}>");
    let (mut names, mut cells, mut row, mut open) = (String::new(), String::new(), 0, false);
    let mut kind = 0;
    for (id, b) in records(data) {
        let mut c = Cur::new(b);
        match id {
            360 => {
                kind = c.u16();
                let rel = c.string();
                let _ = write!(x, "<externalBook r:id=\"{}\">", xml_escape(&rel));
            }
            359 => {
                let n = c.u32();
                l.sheets = (0..n).map_while(|_| c.text()).collect();
                x.push_str("<sheetNames>");
                for s in &l.sheets {
                    let _ = write!(x, "<sheetName val=\"{}\"/>", attr_text(s));
                }
                x.push_str("</sheetNames>");
            }
            577 => l.names.push(c.string()),
            585 => {
                c.u32();
                let to = far_place(&mut c, &l.sheets);
                let _ = write!(names, "<definedName name=\"{}\" refersTo=\"={}\"/>", attr_text(l.names.last().map_or("", String::as_str)), attr_text(&to));
            }
            363 => {
                let n = c.u32();
                let _ = write!(cells, "<sheetData sheetId=\"{n}\">");
            }
            366 => {
                if open {
                    cells.push_str("</row>");
                }
                row = c.u32();
                open = true;
                let _ = write!(cells, "<row r=\"{}\">", row + 1);
            }
            368..=371 => {
                let at = cell_name(row, c.u32());
                let (t, v) = match id {
                    368 => ("n", num(c.f64())),
                    369 => ("b", c.u8().to_string()),
                    370 => ("e", err_text(c.u8()).into()),
                    _ => ("str", cell_text(&c.string())),
                };
                let _ = write!(cells, "<cell r=\"{at}\" t=\"{t}\"><v>{v}</v></cell>");
            }
            364 => {
                cells.push_str(if open { "</row></sheetData>" } else { "</sheetData>" });
                open = false;
            }
            _ => {}
        }
    }
    if kind != 0 {
        // A link to another program, not to a workbook.
        return (l, format!("<externalLink {MAIN}/>"));
    }
    if !names.is_empty() {
        let _ = write!(x, "<definedNames>{names}</definedNames>");
    }
    if !cells.is_empty() {
        let _ = write!(x, "<sheetDataSet>{cells}</sheetDataSet>");
    }
    (l, x + "</externalBook></externalLink>")
}

fn table(data: &[u8], book: &Book, home: u32) -> String {
    let mut x = format!("<table {MAIN}");
    let mut filter = String::new();
    let (mut cols, mut tail, mut col) = (String::new(), String::new(), String::new());
    let mut base = (0, 0);
    for (id, b) in records(data) {
        let mut c = Cur::new(b);
        match id {
            343 => {
                let at = Area::of(&mut c);
                base = (at.r1, at.c1);
                c.u32();
                let (n, header, totals) = (c.u32(), c.u32(), c.u32());
                c.take(32);
                let name = c.text();
                let shown = c.text().or(name.clone()).unwrap_or_default();
                let _ = write!(x, " id=\"{n}\" name=\"{}\" displayName=\"{}\" ref=\"{}\" headerRowCount=\"{header}\" totalsRowCount=\"{totals}\">", attr_text(&name.unwrap_or_default()), attr_text(&shown), at.a1());
            }
            347 => {
                let (n, total) = (c.u32(), c.u32());
                c.take(16);
                let (name, caption, label) = (c.text(), c.text(), c.text());
                col = format!("<tableColumn id=\"{n}\" name=\"{}\"", attr_text(&caption.or(name).unwrap_or_default()));
                if let Some(t) = name_of(&TOTALS, total).filter(|_| total > 0) {
                    let _ = write!(col, " totalsRowFunction=\"{t}\"");
                } else if let Some(l) = label.filter(|l| !l.is_empty()) {
                    let _ = write!(col, " totalsRowLabel=\"{}\"", attr_text(&l));
                }
                col.push('>');
            }
            351 => {
                c.u8();
                if let Some(t) = book.text(&tokens(&mut c), base, Some(home)) {
                    let _ = write!(col, "<calculatedColumnFormula>{}</calculatedColumnFormula>", xml_escape(&t));
                }
            }
            348 => cols += &(std::mem::take(&mut col) + "</tableColumn>"),
            513 => {
                let flags = c.u16();
                tail = String::from("<tableStyleInfo");
                if let Some(n) = c.text().filter(|n| !n.is_empty()) {
                    let _ = write!(tail, " name=\"{}\"", attr_text(&n));
                }
                for (i, k) in ["showFirstColumn", "showLastColumn", "showRowStripes", "showColumnStripes"].iter().enumerate() {
                    let _ = write!(tail, " {k}=\"{}\"", flags >> i & 1);
                }
                tail.push_str("/>");
            }
            _ => auto_filter(id, b, &mut filter),
        }
    }
    let _ = write!(x, "{filter}<tableColumns>{cols}</tableColumns>{tail}</table>");
    x
}

/// The records of a filter, as elements.
pub(super) fn auto_filter(id: u32, b: &[u8], x: &mut String) {
    let mut c = Cur::new(b);
    let _ = match id {
        161 => write!(x, "<autoFilter ref=\"{}\">", Area::of(&mut c).a1()),
        162 => write!(x, "</autoFilter>"),
        163 => {
            let (col, flags) = (c.u32(), c.u16());
            write!(x, "<filterColumn colId=\"{col}\"{}>", if flags & 1 != 0 { " hiddenButton=\"1\"" } else { "" })
        }
        164 => write!(x, "</filterColumn>"),
        165 => write!(x, "<filters{}>", if c.u32() == 1 { " blank=\"1\"" } else { "" }),
        166 => write!(x, "</filters>"),
        167 => write!(x, "<filter val=\"{}\"/>", attr_text(&c.string())),
        175 => {
            let v = [c.u16() as u32, c.u16() as u32, c.u32(), c.u16() as u32, c.u16() as u32, c.u16() as u32];
            c.take(6);
            let level = (c.u32() as usize).min(5);
            x.push_str("<dateGroupItem");
            for (k, v) in DATE_PARTS.iter().zip(v).take(level + 1) {
                let _ = write!(x, " {k}=\"{v}\"");
            }
            write!(x, " dateTimeGrouping=\"{}\"/>", DATE_PARTS[level])
        }
        168 => {
            let (d, cell) = (c.u32(), c.u32());
            write!(x, "<colorFilter dxfId=\"{d}\" cellColor=\"{}\"/>", (cell != 0) as u8)
        }
        169 => {
            let (set, icon) = (c.u32(), c.u32());
            write!(x, "<iconFilter iconSet=\"{}\"", ICON_SETS.get(set as usize).unwrap_or(&ICON_SETS[0])).and_then(|_| if icon == u32::MAX { write!(x, "/>") } else { write!(x, " iconId=\"{icon}\"/>") })
        }
        170 => {
            let (flags, v) = (c.u8(), c.f64());
            write!(x, "<top10 top=\"{}\" percent=\"{}\" val=\"{v}\"/>", flags & 1, flags >> 1 & 1)
        }
        171 => {
            let kind = c.u32();
            let flags = c.u8();
            let (a, z) = (c.f64(), c.f64());
            let _ = write!(x, "<dynamicFilter type=\"{}\"", name_of(&PERIODS, kind).unwrap_or("null"));
            if flags & 1 != 0 || z != 0.0 {
                let _ = write!(x, " val=\"{a}\" maxVal=\"{z}\"");
            }
            write!(x, "/>")
        }
        172 => write!(x, "<customFilters{}>", if c.u32() == 0 { " and=\"1\"" } else { "" }),
        173 => write!(x, "</customFilters>"),
        174 => {
            let (kind, op) = (c.u8(), c.u8());
            let mut raw = Cur::new(c.take(8));
            let v = match kind {
                4 => num(raw.f64()),
                8 => if raw.u8() == 1 { "TRUE" } else { "FALSE" }.into(),
                0x0C | 0x0E => " ".into(),
                _ => c.text().unwrap_or_default(),
            };
            let op = name_of(&FILTER_OPS, op as u32).unwrap_or("equal");
            write!(x, "<customFilter operator=\"{op}\" val=\"{}\"/>", attr_text(&v))
        }
        _ => Ok(()),
    };
}

// ───────────────────────── a sheet

/// A password check: turns, hash, salt, method.
fn password(c: &mut Cur, flags: usize, names: &[&str; 4]) -> (Vec<u32>, String) {
    let spin = c.u32();
    let list: Vec<u32> = (0..flags).map(|_| c.u32()).collect();
    (list, password_tail(c, spin, names))
}
fn password_tail(c: &mut Cur, spin: u32, names: &[&str; 4]) -> String {
    let n = c.u32() as usize;
    let hash = crate::util::b64(c.take(n));
    let n = c.u32() as usize;
    let salt = crate::util::b64(c.take(n));
    let method = c.string();
    format!(" {}=\"{}\" {}=\"{hash}\" {}=\"{salt}\" {}=\"{spin}\"", names[0], xml_escape(&method), names[1], names[2], names[3])
}

struct Cell {
    r: u32,
    c: u32,
    style: u32,
    kind: &'static str,
    value: String,
    f: Option<Tokens>,
}

struct Sheet<'a> {
    book: &'a Book,
    home: u32,
}

impl Sheet<'_> {
    fn text(&self, f: &Tokens, base: (u32, u32)) -> Option<String> {
        self.book.text(f, base, Some(self.home))
    }

    fn rows(&self, data: &[u8]) -> String {
        struct Row {
            attrs: String,
            cells: Vec<Cell>,
        }
        let mut rows: BTreeMap<u32, Row> = BTreeMap::new();
        let mut at = (0u32, 0u32);
        // What several cells have in common, by the cell it begins at.
        let mut arrays: HashMap<(u32, u32), (Area, Tokens)> = HashMap::new();
        let mut shared: Vec<((u32, u32), Area, Tokens)> = Vec::new();
        let mut tables: HashMap<(u32, u32), String> = HashMap::new();
        for (id, b) in records(data).skip_while(|r| r.0 != 145).take_while(|r| r.0 != 146) {
            let mut c = Cur::new(b);
            match id {
                0 => {
                    let (r, style, height, _, f) = (c.u32(), c.u32(), c.u16(), c.u8(), c.u8());
                    at.0 = r;
                    let mut a = format!(" ht=\"{}\"", height as f64 / 20.0);
                    for (bit, k) in [(0x20, "customHeight"), (0x10, "hidden"), (0x08, "collapsed")] {
                        if f & bit != 0 {
                            let _ = write!(a, " {k}=\"1\"");
                        }
                    }
                    if f & 7 != 0 {
                        let _ = write!(a, " outlineLevel=\"{}\"", f & 7);
                    }
                    if f & 0x40 != 0 {
                        let _ = write!(a, " s=\"{style}\" customFormat=\"1\"");
                    }
                    rows.insert(r, Row { attrs: a, cells: Vec::new() });
                }
                1..=11 => {
                    let col = c.u32();
                    let style = c.u32() & 0xFF_FFFF;
                    at.1 = col;
                    let (kind, value) = match id {
                        1 => ("", String::new()),
                        2 => {
                            let v = c.i32();
                            let n = if v & 2 != 0 { (v >> 2) as f64 } else { f64::from_bits(((v as u32 & !3) as u64) << 32) };
                            ("", num(if v & 1 != 0 { n / 100.0 } else { n }))
                        }
                        3 | 11 => (" t=\"e\"", err_text(c.u8()).to_string()),
                        4 | 10 => (" t=\"b\"", c.u8().to_string()),
                        5 | 9 => ("", num(c.f64())),
                        6 | 8 => (" t=\"str\"", cell_text(&c.string())),
                        _ => (" t=\"s\"", c.u32().to_string()),
                    };
                    let f = (id >= 8).then(|| {
                        c.u16();
                        tokens(&mut c)
                    });
                    rows.entry(at.0).or_insert_with(|| Row { attrs: String::new(), cells: Vec::new() }).cells.push(Cell { r: at.0, c: col, style, kind, value, f });
                }
                426 => {
                    let a = Area::of(&mut c);
                    c.u8();
                    arrays.insert(at, (a, tokens(&mut c)));
                }
                427 => {
                    let a = Area::of(&mut c);
                    shared.push((at, a, tokens(&mut c)));
                }
                428 => {
                    let a = Area::of(&mut c);
                    let (r1, c1, r2, c2, f) = (c.u32(), c.u32(), c.u32(), c.u32(), c.u8());
                    let mut x = format!("<f t=\"dataTable\" ref=\"{}\" dt2D=\"{}\" dtr=\"{}\" r1=\"{}\"", a.a1(), f >> 1 & 1, f & 1, cell_name(r1, c1));
                    if f & 2 != 0 {
                        let _ = write!(x, " r2=\"{}\"", cell_name(r2, c2));
                    }
                    tables.insert(at, x + "/>");
                }
                _ => {}
            }
        }
        let mut x = String::from("<sheetData>");
        for (r, row) in &rows {
            let _ = write!(x, "<row r=\"{}\"{}>", r + 1, row.attrs);
            for cell in &row.cells {
                let _ = write!(x, "<c r=\"{}\" s=\"{}\"{}>", cell_name(*r, cell.c), cell.style, cell.kind);
                if let Some(f) = &cell.f {
                    x += &self.cell_formula(cell, f, &arrays, &shared, &tables);
                }
                if !cell.value.is_empty() || cell.kind == " t=\"str\"" {
                    let _ = write!(x, "<v>{}</v>", cell.value);
                }
                x.push_str("</c>");
            }
            x.push_str("</row>");
        }
        x + "</sheetData>"
    }

    #[allow(clippy::type_complexity)]
    fn cell_formula(&self, cell: &Cell, f: &Tokens, arrays: &HashMap<(u32, u32), (Area, Tokens)>, shared: &[((u32, u32), Area, Tokens)], tables: &HashMap<(u32, u32), String>) -> String {
        let here = (cell.r, cell.c);
        let plain = |t: Option<String>| t.map_or(String::new(), |t| format!("<f>{}</f>", xml_escape(&t)));
        if f.rgce.first() != Some(&0x01) {
            return plain(self.text(f, here));
        }
        let main = (Cur::new(&f.rgce[1..]).u32(), Cur::new(&f.rgcb).u32());
        if let Some((area, f)) = arrays.get(&main) {
            if here != main {
                return String::new();
            }
            return self.text(f, here).map_or(String::new(), |t| format!("<f t=\"array\" ref=\"{}\">{}</f>", area.a1(), xml_escape(&t)));
        }
        if let Some(t) = tables.get(&main) {
            return if here == main { t.clone() } else { String::new() };
        }
        // (The last one before the cell counts when several begin at the same row.)
        match shared.iter().rev().find(|s| s.0 == main && s.1.has(here.0, here.1)).or_else(|| shared.iter().rev().find(|s| s.1.has(here.0, here.1))) {
            Some(s) => plain(self.text(&s.2, here)),
            None => String::new(),
        }
    }

    fn xml(&self, data: &[u8], palette: &[String]) -> String {
        let mut x = format!("<worksheet {MAIN}>");
        let mut later = BTreeMap::<u32, String>::new(); // what stands behind the cells, in the order of the XML
        let mut filter = String::new();
        // Views kept under a name repeat many of these records, and newer programs add some of their own.
        let mut inside = 0;
        let mut newer = false; // a protected range said twice: the first time with the newer kind of password
        for (id, b) in records(data) {
            let mut c = Cur::new(b);
            match id {
                423 | 35 | 37 => inside += 1,
                424 | 36 | 38 => inside -= 1,
                _ => {}
            }
            if inside > 0 {
                continue;
            }
            match id {
                147 => {
                    let flags = c.u8() as u32 | (c.u16() as u32) << 8;
                    let tab = color(&mut c, palette);
                    c.take(8);
                    let code = c.string();
                    x.push_str("<sheetPr");
                    if !code.is_empty() {
                        let _ = write!(x, " codeName=\"{}\"", attr_text(&code));
                    }
                    if flags & 0x1_0000 != 0 {
                        x.push_str(" filterMode=\"1\"");
                    }
                    x.push('>');
                    if let Some(a) = tab.filter(|a| !a.contains("indexed=\"64\"")) {
                        let _ = write!(x, "<tabColor{a}/>");
                    }
                    let _ = write!(x, "<outlinePr summaryBelow=\"{}\" summaryRight=\"{}\"/><pageSetUpPr fitToPage=\"{}\"/></sheetPr>", flags >> 6 & 1, flags >> 7 & 1, flags >> 8 & 1);
                }
                133 => x.push_str("<sheetViews>"),
                134 => x.push_str("</sheetViews>"),
                137 => {
                    let (f, view) = (c.u16(), c.u32());
                    let top = cell_name(c.u32(), c.u32());
                    c.u32();
                    let zoom = c.u16();
                    let _ = write!(x, "<sheetView showFormulas=\"{}\" showGridLines=\"{}\" showRowColHeaders=\"{}\" showZeros=\"{}\" rightToLeft=\"{}\" tabSelected=\"{}\"", f >> 1 & 1, f >> 2 & 1, f >> 3 & 1, f >> 4 & 1, f >> 5 & 1, f >> 6 & 1);
                    if let Some(v) = [None, Some("pageBreakPreview"), Some("pageLayout")].get(view as usize).copied().flatten() {
                        let _ = write!(x, " view=\"{v}\"");
                    }
                    if zoom > 0 {
                        let _ = write!(x, " zoomScale=\"{zoom}\"");
                    }
                    let _ = write!(x, " topLeftCell=\"{top}\" workbookViewId=\"0\">");
                }
                138 => x.push_str("</sheetView>"),
                151 => {
                    let (cols, rows) = (c.f64(), c.f64());
                    let top = cell_name(c.u32(), c.u32());
                    let (pane, f) = (c.u32(), c.u8());
                    let state = ["split", "frozenSplit", "split", "frozen"][(f & 3) as usize];
                    let _ = write!(x, "<pane xSplit=\"{cols}\" ySplit=\"{rows}\" topLeftCell=\"{top}\" activePane=\"{}\" state=\"{state}\"/>", PANES.get(pane as usize).unwrap_or(&PANES[3]));
                }
                152 => {
                    let pane = c.u32();
                    let active = cell_name(c.u32(), c.u32());
                    c.u32();
                    let _ = write!(x, "<selection pane=\"{}\" activeCell=\"{active}\" sqref=\"{}\"/>", PANES.get(pane as usize).unwrap_or(&PANES[3]), areas(&mut c).1);
                }
                485 => {
                    let (w, base, h) = (c.u32(), c.u16(), c.u16());
                    let f = c.u16();
                    let _ = write!(x, "<sheetFormatPr baseColWidth=\"{base}\"");
                    if w != u32::MAX {
                        let _ = write!(x, " defaultColWidth=\"{}\"", w as f64 / 256.0);
                    }
                    let _ = write!(x, " defaultRowHeight=\"{}\" customHeight=\"{}\" zeroHeight=\"{}\"/>", h as f64 / 20.0, f & 1, f >> 1 & 1);
                }
                390 => x.push_str("<cols>"),
                391 => x.push_str("</cols>"),
                60 => {
                    let (a, z, w, s, f) = (c.u32(), c.u32(), c.u32(), c.u32(), c.u16());
                    let _ = write!(x, "<col min=\"{}\" max=\"{}\" width=\"{}\" style=\"{s}\" hidden=\"{}\" customWidth=\"{}\" outlineLevel=\"{}\" collapsed=\"{}\"/>", a + 1, z + 1, w as f64 / 256.0, f & 1, f >> 1 & 1, f >> 8 & 7, f >> 12 & 1);
                }
                145 => x += &self.rows(data),
                678 | 535 => {
                    let (list, tail) = if id == 678 {
                        password(&mut c, 16, &["algorithmName", "hashValue", "saltValue", "spinCount"])
                    } else {
                        let p = c.u16();
                        ((0..16).map(|_| c.u32()).collect(), if p == 0 { String::new() } else { format!(" password=\"{p:04X}\"") })
                    };
                    let mut s = format!("<sheetProtection{tail}");
                    for (i, (k, v)) in GUARDS.iter().zip(&list).enumerate() {
                        let _ = write!(s, " {k}=\"{}\"", if i == 0 { *v != 0 } else { *v == 0 } as u8);
                    }
                    later.entry(1).or_insert(s + "/>");
                }
                536 if std::mem::take(&mut newer) => {}
                680 | 536 => {
                    newer = id == 680;
                    let tail = if id == 680 {
                        // (The password stands behind the rest here.)
                        None
                    } else {
                        Some(c.u16())
                    };
                    let spin = if id == 680 { c.u32() } else { 0 };
                    let at = areas(&mut c).1;
                    let title = c.string();
                    let p = match tail {
                        Some(0) => String::new(),
                        Some(p) => format!(" password=\"{p:04X}\""),
                        None => {
                            let n = c.u32() as usize;
                            c.take(n);
                            password_tail(&mut c, spin, &["algorithmName", "hashValue", "saltValue", "spinCount"])
                        }
                    };
                    let _ = write!(later.entry(2).or_default(), "<protectedRange{p} sqref=\"{at}\" name=\"{}\"/>", attr_text(&title));
                }
                500 => later.entry(3).or_default().push_str("<scenarios>"),
                502 => {
                    let n = c.u16();
                    let (locked, hidden) = (c.u32(), c.u32());
                    let (name, comment, user) = (c.string(), c.string(), c.string());
                    let _ = write!(later.entry(3).or_default(), "<scenario name=\"{}\" locked=\"{}\" hidden=\"{}\" count=\"{n}\" user=\"{}\" comment=\"{}\">", attr_text(&name), locked & 1, hidden & 1, attr_text(&user), attr_text(&comment));
                }
                504 => {
                    let at = cell_name(c.u32(), c.u32());
                    c.take(10);
                    let v = c.string();
                    let _ = write!(later.entry(3).or_default(), "<inputCells r=\"{at}\" val=\"{}\"/>", attr_text(&v));
                }
                503 => later.entry(3).or_default().push_str("</scenario>"),
                501 => later.entry(3).or_default().push_str("</scenarios>"),
                161..=175 => auto_filter(id, b, &mut filter),
                177 => later.entry(5).or_default().push_str("<mergeCells>"),
                176 => {
                    let _ = write!(later.entry(5).or_default(), "<mergeCell ref=\"{}\"/>", Area::of(&mut c).a1());
                }
                178 => later.entry(5).or_default().push_str("</mergeCells>"),
                64 => {
                    if let Some(d) = self.check(&mut c) {
                        later.entry(7).or_default().push_str(&d);
                    }
                }
                494 => {
                    let at = Area::of(&mut c).a1();
                    let (rel, place, tip, shown) = (c.string(), c.string(), c.string(), c.string());
                    let h = later.entry(8).or_default();
                    let _ = write!(h, "<hyperlink ref=\"{at}\"");
                    for (k, v) in [("r:id", rel), ("location", place), ("tooltip", tip), ("display", shown)] {
                        if !v.is_empty() {
                            let _ = write!(h, " {k}=\"{}\"", attr_text(&v));
                        }
                    }
                    h.push_str("/>");
                }
                477 => {
                    let f = c.u16();
                    let _ = write!(later.entry(9).or_default(), "<printOptions horizontalCentered=\"{}\" verticalCentered=\"{}\" headings=\"{}\" gridLines=\"{}\"/>", f & 1, f >> 1 & 1, f >> 2 & 1, f >> 3 & 1);
                }
                476 => {
                    let p = later.entry(10).or_default();
                    p.push_str("<pageMargins");
                    for k in ["left", "right", "top", "bottom", "header", "footer"] {
                        let _ = write!(p, " {k}=\"{}\"", c.f64());
                    }
                    p.push_str("/>");
                }
                478 => {
                    let v: Vec<u32> = (0..8).map(|_| c.u32()).collect();
                    let f = c.u16();
                    let p = later.entry(11).or_default();
                    p.push_str("<pageSetup");
                    for (k, v) in ["paperSize", "scale", "horizontalDpi", "verticalDpi", "copies", "firstPageNumber", "fitToWidth", "fitToHeight"].iter().zip(&v) {
                        let _ = write!(p, " {k}=\"{v}\"");
                    }
                    let _ = write!(p, " pageOrder=\"{}\"", if f & 1 != 0 { "overThenDown" } else { "downThenOver" });
                    if f & 0x40 == 0 {
                        let _ = write!(p, " orientation=\"{}\"", if f & 2 != 0 { "landscape" } else { "portrait" });
                    }
                    let notes = if f & 0x20 == 0 { "none" } else if f & 0x100 != 0 { "atEnd" } else { "asDisplayed" };
                    let _ = write!(p, " blackAndWhite=\"{}\" draft=\"{}\" useFirstPageNumber=\"{}\" cellComments=\"{notes}\" errors=\"{}\"/>", f >> 3 & 1, f >> 4 & 1, f >> 7 & 1, ["displayed", "blank", "dash", "NA"][(f >> 9 & 3) as usize]);
                }
                479 => {
                    let f = c.u16();
                    let p = later.entry(12).or_default();
                    let _ = write!(p, "<headerFooter differentOddEven=\"{}\" differentFirst=\"{}\" scaleWithDoc=\"{}\" alignWithMargins=\"{}\">", f & 1, f >> 1 & 1, f >> 2 & 1, f >> 3 & 1);
                    for k in ["oddHeader", "oddFooter", "evenHeader", "evenFooter", "firstHeader", "firstFooter"] {
                        if let Some(t) = c.text() {
                            let _ = write!(p, "<{k} xml:space=\"preserve\">{}</{k}>", xml_escape(&t));
                        }
                    }
                    p.push_str("</headerFooter>");
                }
                392 => later.entry(13).or_default().push_str("<rowBreaks>"),
                393 => later.entry(13).or_default().push_str("</rowBreaks>"),
                394 => later.entry(14).or_default().push_str("<colBreaks>"),
                395 => later.entry(14).or_default().push_str("</colBreaks>"),
                396 => {
                    let n = if later.contains_key(&14) { 14 } else { 13 };
                    let (i, a, z, man) = (c.u32(), c.u32(), c.u32(), c.u32());
                    let _ = write!(later.entry(n).or_default(), "<brk id=\"{i}\" min=\"{a}\" max=\"{z}\" man=\"{man}\"/>");
                }
                648 => later.entry(15).or_default().push_str("<ignoredErrors>"),
                649 => {
                    let f = c.u32();
                    let at = areas(&mut c).1;
                    let p = later.entry(15).or_default();
                    let _ = write!(p, "<ignoredError sqref=\"{at}\"");
                    for (i, k) in ERRORS_LEFT.iter().enumerate() {
                        if f >> i & 1 == 1 {
                            let _ = write!(p, " {k}=\"1\"");
                        }
                    }
                    p.push_str("/>");
                }
                650 => later.entry(15).or_default().push_str("</ignoredErrors>"),
                550 | 551 | 562 => {
                    let (n, tag) = match id {
                        550 => (16, "drawing"),
                        551 => (17, "legacyDrawing"),
                        _ => (18, "picture"),
                    };
                    let _ = write!(later.entry(n).or_default(), "<{tag} r:id=\"{}\"/>", xml_escape(&c.string()));
                }
                639 => {
                    // A file as an object: how it is drawn, when it is refreshed, its shape, whether it is elsewhere.
                    let (look, _, shape, f) = (c.u32(), c.u32(), c.u32(), c.u16());
                    let prog = c.string();
                    if f & 1 == 0 {
                        let list = later.entry(19).or_default();
                        let look = if look == 4 { "DVASPECT_ICON" } else { "DVASPECT_CONTENT" };
                        let _ = write!(list, "<oleObject progId=\"{}\" dvAspect=\"{look}\" shapeId=\"{shape}\" r:id=\"{}\"/>", xml_escape(&prog), xml_escape(&c.string()));
                    }
                }
                661 => {
                    let _ = write!(later.entry(20).or_default(), "<tablePart r:id=\"{}\"/>", xml_escape(&c.string()));
                }
                _ => {}
            }
        }
        if !filter.is_empty() {
            later.insert(4, filter);
        }
        let rules = self.rules(data, palette);
        if !rules.is_empty() {
            later.insert(6, rules);
        }
        for (n, part) in later {
            let tag = match n {
                2 => "protectedRanges",
                7 => "dataValidations",
                8 => "hyperlinks",
                19 => "oleObjects",
                20 => "tableParts",
                _ => "",
            };
            x += &if tag.is_empty() { part } else { format!("<{tag}>{part}</{tag}>") };
        }
        x + "</worksheet>"
    }

    /// A check of entries.
    fn check(&self, c: &mut Cur) -> Option<String> {
        let f = c.u32();
        let (base, at) = areas(c);
        let texts: Vec<Option<String>> = (0..4).map(|_| c.text()).collect();
        let (a, b) = (tokens(c), tokens(c));
        let kind = CHECKS.get((f & 15) as usize)?;
        let mut x = format!("<dataValidation type=\"{kind}\" sqref=\"{at}\" errorStyle=\"{}\" allowBlank=\"{}\" showDropDown=\"{}\" showInputMessage=\"{}\" showErrorMessage=\"{}\" operator=\"{}\"", ["stop", "warning", "information"].get((f >> 4 & 7) as usize).unwrap_or(&"stop"), f >> 8 & 1, f >> 9 & 1, f >> 18 & 1, f >> 19 & 1, CHECK_OPS.get((f >> 20 & 15) as usize).unwrap_or(&"between"));
        for (k, t) in ["errorTitle", "error", "promptTitle", "prompt"].iter().zip(&texts) {
            if let Some(t) = t.as_ref().filter(|t| !t.is_empty()) {
                let _ = write!(x, " {k}=\"{}\"", attr_text(t));
            }
        }
        x.push('>');
        for (i, f) in [a, b].iter().enumerate().filter(|f| !f.1.rgce.is_empty()) {
            let mut t = self.text(f, base)?;
            if i == 0 && *kind == "list" && t.starts_with('"') {
                // (The entries of a list are parted by a character of their own.)
                t = t.replace('\0', ",");
            }
            let _ = write!(x, "<formula{n}>{}</formula{n}>", xml_escape(&t), n = i + 1);
        }
        Some(x + "</dataValidation>")
    }

    /// Conditional formats.
    fn rules(&self, data: &[u8], palette: &[String]) -> String {
        let mut x = String::new();
        let mut base = (0, 0);
        let (mut rule, mut tail) = (String::new(), String::new());
        let mut colors = String::new();
        for (id, b) in records(data) {
            let mut c = Cur::new(b);
            match id {
                461 => {
                    c.u32();
                    let pivot = c.u32();
                    let (first, at) = areas(&mut c);
                    base = first;
                    let _ = write!(x, "<conditionalFormatting sqref=\"{at}\"{}>", if pivot != 0 { " pivot=\"1\"" } else { "" });
                }
                462 => x.push_str("</conditionalFormatting>"),
                463 => {
                    (rule, tail) = self.rule(&mut c, base);
                }
                464 => {
                    x += &std::mem::take(&mut rule);
                    x += &std::mem::take(&mut tail);
                    x.push_str("</cfRule>");
                }
                469 => rule.push_str("<colorScale>"),
                467 => {
                    let (min, max, show) = (c.u8(), c.u8(), c.u8());
                    let _ = write!(rule, "<dataBar minLength=\"{min}\" maxLength=\"{max}\" showValue=\"{show}\">");
                }
                465 => {
                    let (set, f) = (c.u32(), c.u16());
                    let _ = write!(rule, "<iconSet iconSet=\"{}\" showValue=\"{}\" reverse=\"{}\">", ICON_SETS.get(set as usize).unwrap_or(&ICON_SETS[0]), (f & 2 == 0) as u8, f >> 2 & 1);
                }
                471 => {
                    let (kind, v) = (c.u32(), c.f64());
                    c.u32();
                    let gte = c.u32();
                    let text = if c.u32() > 0 {
                        self.text(&tokens(&mut c), base).unwrap_or_default()
                    } else {
                        num(v)
                    };
                    let kind = name_of(&POINTS, kind).unwrap_or("num");
                    let val = if matches!(kind, "min" | "max") { String::new() } else { format!(" val=\"{}\"", attr_text(&text)) };
                    let _ = write!(rule, "<cfvo type=\"{kind}\"{val}{}/>", if gte == 0 { " gte=\"0\"" } else { "" });
                }
                564 => {
                    let _ = write!(colors, "<color{}/>", color(&mut c, palette).unwrap_or_default());
                }
                466 => rule.push_str("</iconSet>"),
                468 => rule += &(std::mem::take(&mut colors) + "</dataBar>"),
                470 => rule += &(std::mem::take(&mut colors) + "</colorScale>"),
                _ => {}
            }
        }
        x
    }

    /// The beginning of a rule, and its formulas.
    fn rule(&self, c: &mut Cur, base: (u32, u32)) -> (String, String) {
        let (kind, template, dxf, priority, param) = (c.u32(), c.u32(), c.u32(), c.u32(), c.u32());
        c.take(8);
        let f = c.u16();
        let sizes = [c.u32(), c.u32(), c.u32()];
        let text = c.text();
        let mut formulas = String::new();
        for _ in sizes.iter().filter(|n| **n > 0) {
            if let Some(t) = self.text(&tokens(c), base) {
                let _ = write!(formulas, "<formula>{}</formula>", xml_escape(&t));
            }
        }
        let bit = |n: u16| (f & n != 0) as u8;
        let (name, more) = match (kind, template) {
            (1, _) => ("cellIs", format!(" operator=\"{}\"", RULE_OPS.get((param as usize).wrapping_sub(1)).unwrap_or(&"equal"))),
            (3, _) => ("colorScale", String::new()),
            (4, _) => ("dataBar", String::new()),
            (5, _) => ("top10", format!(" rank=\"{param}\" bottom=\"{}\" percent=\"{}\"", bit(8), bit(0x10))),
            (6, _) => ("iconSet", String::new()),
            (_, 7) => ("uniqueValues", String::new()),
            (_, 27) => ("duplicateValues", String::new()),
            (_, 8) => {
                let (k, op) = TEXT_RULES[(param as usize).min(3)];
                (k, format!(" operator=\"{op}\" text=\"{}\"", attr_text(&text.unwrap_or_default())))
            }
            (_, 9) => ("containsBlanks", String::new()),
            (_, 10) => ("notContainsBlanks", String::new()),
            (_, 11) => ("containsErrors", String::new()),
            (_, 12) => ("notContainsErrors", String::new()),
            (_, 15..=24) => ("timePeriod", format!(" timePeriod=\"{}\"", name_of(&DAYS, param).unwrap_or("today"))),
            (_, 25 | 26 | 29 | 30) => {
                let dev = if param > 0 { format!(" stdDev=\"{param}\"") } else { String::new() };
                ("aboveAverage", format!(" aboveAverage=\"{}\" equalAverage=\"{}\"{dev}", (template % 4 == 1) as u8, (template > 28) as u8))
            }
            _ => ("expression", String::new()),
        };
        let mut x = format!("<cfRule type=\"{name}\" priority=\"{priority}\"");
        if dxf != u32::MAX {
            let _ = write!(x, " dxfId=\"{dxf}\"");
        }
        if f & 2 != 0 {
            x.push_str(" stopIfTrue=\"1\"");
        }
        (x + &more + ">", formulas)
    }
}

// ───────────────────────── the book

fn workbook(data: &[u8], book: &Book, link_rels: &[String]) -> String {
    let (mut pr, mut guard, mut view, mut sheets, mut names, mut calc) = (String::new(), String::new(), String::new(), String::new(), String::new(), String::new());
    for (id, b) in records(data) {
        let mut c = Cur::new(b);
        match id {
            153 => {
                let f = c.u32();
                c.u32();
                let _ = write!(pr, "<workbookPr date1904=\"{}\"", f & 1);
                let code = c.string();
                if !code.is_empty() {
                    let _ = write!(pr, " codeName=\"{}\"", attr_text(&code));
                }
                pr.push_str("/>");
            }
            677 => {
                let spin = c.u32();
                let _rev = c.u32();
                let f = c.u16();
                let p = password_tail(&mut c, spin, &["workbookAlgorithmName", "workbookHashValue", "workbookSaltValue", "workbookSpinCount"]);
                guard = format!("<workbookProtection{p} lockStructure=\"{}\" lockWindows=\"{}\"/>", f & 1, f >> 1 & 1);
            }
            534 if guard.is_empty() => {
                let (p, _, f) = (c.u16(), c.u16(), c.u16());
                let p = if p == 0 { String::new() } else { format!(" workbookPassword=\"{p:04X}\"") };
                guard = format!("<workbookProtection{p} lockStructure=\"{}\" lockWindows=\"{}\"/>", f & 1, f >> 1 & 1);
            }
            158 if view.is_empty() => {
                c.take(24);
                view = format!("<bookViews><workbookView activeTab=\"{}\"/></bookViews>", c.u32());
            }
            156 => {
                let (state, n, rel, name) = (c.u32(), c.u32(), c.string(), c.string());
                let state = [None, Some("hidden"), Some("veryHidden")].get(state as usize).copied().flatten();
                let _ = write!(sheets, "<sheet name=\"{}\" sheetId=\"{n}\"{} r:id=\"{}\"/>", attr_text(&name), state.map_or(String::new(), |s| format!(" state=\"{s}\"")), xml_escape(&rel));
            }
            39 => {
                let f = c.u32();
                c.u8();
                let scope = c.u32();
                let name = c.string();
                let t = tokens(&mut c);
                let comment = c.text().unwrap_or_default();
                // Functions and variables are named so too, but they are no names of the user's.
                if f & 0x0E != 0 || name.starts_with("_xl") || t.rgce.is_empty() {
                    continue;
                }
                let Some(text) = book.text(&t, (0, 0), None) else { continue };
                let _ = write!(names, "<definedName name=\"{}{}\"", if f & 0x20 != 0 { "_xlnm." } else { "" }, attr_text(&name));
                if scope != u32::MAX {
                    let _ = write!(names, " localSheetId=\"{scope}\"");
                }
                if f & 1 != 0 {
                    names.push_str(" hidden=\"1\"");
                }
                if !comment.is_empty() {
                    let _ = write!(names, " comment=\"{}\"", attr_text(&comment));
                }
                let _ = write!(names, ">{}</definedName>", xml_escape(&text));
            }
            157 => {
                c.u32();
                let (mode, count, delta) = (c.u32(), c.u32(), c.f64());
                c.u32();
                let f = c.u16();
                calc = format!("<calcPr calcMode=\"{}\" iterateCount=\"{count}\" iterateDelta=\"{delta}\" refMode=\"{}\" iterate=\"{}\" fullPrecision=\"{}\"/>", ["manual", "auto", "autoNoTable"].get(mode as usize).unwrap_or(&"auto"), if f & 2 != 0 { "A1" } else { "R1C1" }, f >> 2 & 1, f >> 3 & 1);
            }
            _ => {}
        }
    }
    let mut x = format!("<workbook {MAIN}>{pr}{guard}{view}<sheets>{sheets}</sheets>");
    if !link_rels.is_empty() {
        let list: String = link_rels.iter().map(|id| format!("<externalReference r:id=\"{}\"/>", xml_escape(id))).collect();
        let _ = write!(x, "<externalReferences>{list}</externalReferences>");
    }
    if !names.is_empty() {
        let _ = write!(x, "<definedNames>{names}</definedNames>");
    }
    x + &calc + "</workbook>"
}

/// What the workbook part says of sheets, names and links: the sheets' and the links' relations.
fn outline(data: &[u8]) -> (Book, Vec<String>, Vec<String>) {
    let mut book = Book::default();
    let (mut sheets, mut links) = (Vec::new(), Vec::new());
    for (id, b) in records(data) {
        let mut c = Cur::new(b);
        match id {
            156 => {
                c.u32();
                c.u32();
                sheets.push(c.string());
                book.sheets.push(c.string());
            }
            355 => {
                links.push(c.string());
                book.sources.push(Source::Link(links.len()));
            }
            357 | 358 => book.sources.push(Source::Own),
            667 => book.sources.push(Source::Addin),
            362 => {
                let n = (c.u32() as usize).min(c.left() / 12);
                book.externs = (0..n).map(|_| Extern { book: c.u32(), first: c.i32(), last: c.i32() }).collect();
            }
            39 => {
                c.u32();
                c.u8();
                let scope = c.u32();
                book.names.push(DefName { name: c.string(), scope: (scope != u32::MAX).then_some(scope) });
            }
            _ => {}
        }
    }
    (book, sheets, links)
}

/// The fields of the parts `more` was made of: if one has changed since, it no longer holds.
pub(super) fn checksum(parts: &BTreeMap<String, Vec<u8>>) -> String {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for (name, data) in parts {
        for b in name.bytes().chain([0]).chain(data.iter().copied()) {
            h = (h ^ b as u64).wrapping_mul(0x100_0000_01b3);
        }
    }
    format!("{h:016x}")
}

fn main_part(zip: &mut ZipIn) -> String {
    rels_of(zip, "").into_iter().find(|r| r.kind == "officeDocument").map_or_else(|| "xl/workbook.bin".into(), |r| r.target)
}

/// The .xlsx package a binary workbook is the same as.
pub fn to_package(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut zip = ZipIn::open(bytes)?;
    let main = main_part(&mut zip);
    let data = zip.bytes(&main).ok_or("not a spreadsheet package (no workbook part)")?;
    if !main.ends_with(".bin") {
        return Ok(bytes.to_vec());
    }
    let (mut book, sheet_ids, link_ids) = outline(&data);
    book.own = zip.text("docProps/app.xml").is_some_and(|t| t.contains("<Application>MyOmniDocs<"));
    let rels = rels_of(&mut zip, &main);
    let target = |id: &str| rels.iter().find(|r| r.id == id && !r.external).map(|r| r.target.clone());
    let of = |kind: &str| rels.iter().find(|r| r.kind == kind && !r.external).map(|r| r.target.clone());
    // (old name, XML)
    let mut made: Vec<(String, String)> = Vec::new();
    let looks = of("styles").and_then(|p| Some((zip.bytes(&p)?, p))).map(|(b, p)| {
        let mut l = styles(&b);
        made.push((p, std::mem::take(&mut l.xml)));
        l
    });
    let looks = looks.unwrap_or_default();
    if let Some(p) = of("sharedStrings") {
        if let Some(b) = zip.bytes(&p) {
            made.push((p, strings(&b, &looks)));
        }
    }
    for id in &link_ids {
        let part = target(id).and_then(|p| Some((zip.bytes(&p)?, p)));
        let (l, x) = part.as_ref().map_or_else(|| (Linked::default(), String::new()), |(b, _)| link(b));
        book.links.push(l);
        if let Some((_, p)) = part {
            made.push((p, x));
        }
    }
    let sheets: Vec<Option<(String, Vec<Rel>)>> = sheet_ids
        .iter()
        .map(|id| {
            let p = target(id)?;
            let r = rels_of(&mut zip, &p);
            Some((p, r))
        })
        .collect();
    let mut tables = Vec::new();
    for (i, s) in sheets.iter().enumerate() {
        for r in s.iter().flat_map(|s| &s.1).filter(|r| r.kind == "table" && !r.external) {
            if let Some(b) = zip.bytes(&r.target) {
                book.tables.push(table_info(&b, i as u32));
                tables.push((i as u32, r.target.clone(), b));
            }
        }
    }
    for (i, part, b) in tables {
        let x = table(&b, &book, i);
        made.push((part, x));
    }
    let mut caches = Vec::new();
    for (i, s) in sheets.iter().enumerate() {
        let Some((part, rels)) = s else { continue };
        if let Some(b) = zip.bytes(part).filter(|_| part.ends_with(".bin")) {
            let sheet = Sheet { book: &book, home: i as u32 };
            made.push((part.clone(), sheet.xml(&b, &looks.palette)));
        }
        for r in rels.iter().filter(|r| r.kind == "pivotTable" && !r.external && r.target.ends_with(".bin")) {
            let Some(b) = zip.bytes(&r.target) else { continue };
            caches.extend(rels_of(&mut zip, &r.target).into_iter().filter(|c| c.kind == "pivotCacheDefinition" && !c.external).map(|c| c.target));
            made.push((r.target.clone(), pivot::table(&b)));
        }
        for r in rels.iter().filter(|r| r.kind == "comments" && !r.external) {
            if let Some(b) = zip.bytes(&r.target) {
                made.push((r.target.clone(), comments(&b, &looks)));
            }
        }
    }
    for part in caches.into_iter().filter(|p| p.ends_with(".bin")).collect::<BTreeSet<_>>() {
        let Some(b) = zip.bytes(&part) else { continue };
        let (x, kinds) = pivot::cache(&b);
        for r in rels_of(&mut zip, &part).into_iter().filter(|r| r.kind == "pivotCacheRecords" && !r.external) {
            if let Some(b) = zip.bytes(&r.target) {
                made.push((r.target, pivot::rows(&b, &kinds)));
            }
        }
        made.push((part, x));
    }
    made.push((main, workbook(&data, &book, &link_ids)));
    let new: HashSet<String> = made.iter().map(|m| m.0.clone()).filter(|p| p.ends_with(".bin")).collect();
    let mut out = ZipOut::new();
    let mut seen = HashSet::new();
    for (part, x) in &made {
        if seen.insert(part.clone()) {
            out.add_text(&xml_name(part), &format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n{x}"))?;
        }
    }
    for name in zip.names() {
        if name.ends_with('/') || new.contains(&name) || seen.contains(&name) || name == "[Content_Types].xml" || name.starts_with("myomnidocs/") {
            continue;
        }
        let Some(data) = zip.bytes(&name) else { continue };
        let owner = name.strip_suffix(".rels").map(|n| n.replacen("_rels/", "", 1));
        let Some(owner) = owner else {
            if name.ends_with(".bin") && !name.ends_with("vbaProject.bin") && !name.starts_with("xl/embeddings/") {
                continue;
            }
            out.add(&name, &data, false)?;
            continue;
        };
        // The relations of a part follow it to its new name, and so do those that lead to it.
        let dir = owner.rsplit_once('/').map_or("", |x| x.0).to_string();
        let mut text = crate::util::decode_text(&data);
        if let Ok(xml) = parse_xml(&text.clone()) {
            for t in xml.descendants().filter(|n| attr(*n, "TargetMode") != Some("External")).filter_map(|n| attr(n, "Target")) {
                if new.contains(&resolve_path(&dir, t)) {
                    text = text.replace(&format!("\"{t}\""), &format!("\"{}\"", xml_name(t)));
                }
            }
        }
        out.add_text(&rels_path(&if new.contains(&owner) { xml_name(&owner) } else { owner }), &text)?;
    }
    out.finish()
}

pub fn read(bytes: &[u8]) -> Result<Loaded, String> {
    let mut zip = ZipIn::open(bytes)?;
    // What this format has no place for was saved beside it; it holds as long as nobody changed the rest.
    let more = zip.names().into_iter().find(|n| n.starts_with("myomnidocs/more-") && n.ends_with(".xlsx"));
    if let Some(name) = more {
        let parts: BTreeMap<String, Vec<u8>> = zip.names().into_iter().filter(|n| super::counts(n)).filter_map(|n| Some((n.clone(), zip.bytes(&n)?))).collect();
        if name == format!("myomnidocs/more-{}.xlsx", checksum(&parts)) {
            if let Some(l) = zip.bytes(&name).and_then(|b| crate::io::xlsx::read(&b).ok()) {
                return Ok(l);
            }
        }
    }
    crate::io::xlsx::read(&to_package(bytes)?)
}
