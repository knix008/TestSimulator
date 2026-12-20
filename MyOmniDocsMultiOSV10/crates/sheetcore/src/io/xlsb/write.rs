//! Writing a binary workbook: the .xlsx package of the book, its XML parts turned into records.
//!
//! What the binary parts have no place for (or this writer does not put there) is not lost: the .xlsx package goes
//! into the file too, and counts as long as the other parts are the ones written with it.

use super::formula::{err_code, Book, DefName, Linked, Source, TableInfo, Tokens, Want, Where};
use super::names::*;
use super::read::checksum;
use super::records::{Body, Part};
use crate::addr::{parse_cell, Rect};
use crate::formula::{self, Expr};
use crate::util::{attr, child, children, parse_xml, resolve_path, unb64, xml_escape, Node, ZipIn, ZipOut};
use crate::value::ErrKind;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt::Write as _;

const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
const CT_BOOK: &str = "application/vnd.ms-excel.sheet.binary.macroEnabled.main";

fn on(n: Node, k: &str, usual: bool) -> bool {
    attr(n, k).map_or(usual, |v| v == "1" || v == "true")
}
fn bit(v: bool, b: u32) -> u32 {
    if v { b } else { 0 }
}
fn int(n: Node, k: &str, usual: u32) -> u32 {
    attr(n, k).and_then(|v| v.parse().ok()).unwrap_or(usual)
}
fn real(n: Node, k: &str, usual: f64) -> f64 {
    attr(n, k).and_then(|v| v.parse().ok()).unwrap_or(usual)
}
fn text<'a>(n: Option<Node<'a, '_>>) -> &'a str {
    n.and_then(|n| n.text()).unwrap_or("")
}
fn area(b: Body, r: &Rect) -> Body {
    b.u32(r.r1).u32(r.r2).u32(r.c1).u32(r.c2)
}
fn areas(b: Body, list: &[Rect]) -> Body {
    list.iter().fold(b.u32(list.len() as u32), area)
}
fn rects(s: &str) -> Vec<Rect> {
    s.split_whitespace().filter_map(Rect::parse).collect()
}
/// The id of a relation an element names.
fn rel<'a>(n: Node<'a, '_>) -> &'a str {
    n.attributes().find(|a| a.name() == "id" && a.namespace().is_some()).map_or("", |a| a.value())
}
/// The marks of a list of on/off attributes, the first in the lowest place.
fn marks(n: Node, list: &[(&str, bool)]) -> u32 {
    list.iter().enumerate().map(|(i, (k, usual))| bit(on(n, k, *usual), 1 << i)).sum()
}

// ───────────────────────── looks

fn color(n: Option<Node>) -> [u8; 8] {
    let Some(n) = n else { return [1, 0, 0, 0, 0, 0, 0, 0] };
    let tint = ((real(n, "tint", 0.0) * 32767.0).round() as i16).to_le_bytes();
    let (kind, index, rgb) = if let Some(v) = attr(n, "rgb").and_then(|v| u32::from_str_radix(v, 16).ok()) {
        (5, 0xFF, v)
    } else if let Some(v) = attr(n, "theme").and_then(|v| v.parse::<u8>().ok()) {
        (6, v, 0)
    } else if let Some(v) = attr(n, "indexed").and_then(|v| v.parse::<u8>().ok()) {
        (3, v, if v == 65 { 0xFF_FFFF } else { 0 })
    } else {
        return [1, 0, 0, 0, 0, 0, 0, 0];
    };
    [kind, index, tint[0], tint[1], (rgb >> 16) as u8, (rgb >> 8) as u8, rgb as u8, 0xFF]
}

/// One of these words of a child element's `val`.
fn word<'a>(n: Node<'a, '_>, name: &str) -> Option<&'a str> {
    child(n, name).map(|c| attr(c, "val").unwrap_or(""))
}
fn has(n: Node, name: &str) -> bool {
    word(n, name).is_some_and(|v| !matches!(v, "0" | "false" | "none"))
}
fn underline(n: Node) -> u32 {
    word(n, "u").map_or(0, |v| if v.is_empty() { 1 } else { number_of(&UNDERLINES, v).unwrap_or(0) })
}
fn raised(n: Node) -> u32 {
    word(n, "vertAlign").and_then(|v| index_of(&["baseline", "superscript", "subscript"], v)).unwrap_or(0)
}

fn font(n: Node) -> Body {
    let num = |k: &str, d: f64| word(n, k).and_then(|v| v.parse::<f64>().ok()).unwrap_or(d);
    let flags = bit(has(n, "i"), 2) | bit(has(n, "strike"), 8) | bit(has(n, "outline"), 0x10) | bit(has(n, "shadow"), 0x20);
    let scheme = word(n, "scheme").and_then(|v| index_of(&["none", "major", "minor"], v)).unwrap_or(0);
    Body::new()
        .u16((num("sz", 11.0) * 20.0).round() as u16)
        .u16(flags as u16)
        .u16(if has(n, "b") { 700 } else { 400 })
        .u16(raised(n) as u16)
        .u8(underline(n) as u8)
        .u8(num("family", 0.0) as u8)
        .u8(num("charset", 1.0) as u8)
        .u8(0)
        .bytes(&color(child(n, "color")))
        .u8(scheme as u8)
        .text(word(n, "name").or(word(n, "rFont")).unwrap_or("Calibri"))
}

fn gradient(g: Node) -> Body {
    ["degree", "left", "right", "top", "bottom"].iter().fold(Body::new().u32((attr(g, "type") == Some("path")) as u32), |b, k| b.f64(real(g, k, 0.0)))
}

fn fill(n: Node) -> Body {
    let (none, white) = ([3, 64, 0, 0, 0, 0, 0, 0xFF], [3, 65, 0, 0, 0xFF, 0xFF, 0xFF, 0xFF]);
    if let Some(g) = child(n, "gradientFill") {
        let stops: Vec<Node> = children(g, "stop").collect();
        let b = Body::new().u32(GRADIENT).bytes(&none).bytes(&white).bytes(&gradient(g).0).u32(stops.len() as u32);
        return stops.iter().fold(b, |b, s| b.bytes(&color(child(*s, "color"))).f64(real(*s, "position", 0.0)));
    }
    let p = child(n, "patternFill");
    let kind = p.and_then(|p| attr(p, "patternType")).and_then(|v| index_of(&PATTERNS, v)).unwrap_or(0);
    let of = |tag: &str, usual: [u8; 8]| p.and_then(|p| child(p, tag)).map_or(usual, |c| color(Some(c)));
    Body::new().u32(kind).bytes(&of("fgColor", none)).bytes(&of("bgColor", white)).u32(0).bytes(&[0; 40]).u32(0)
}

fn line(n: Node, tag: &str) -> (u16, [u8; 8]) {
    let side = child(n, tag);
    (side.and_then(|s| attr(s, "style")).and_then(|v| index_of(&BORDERS, v)).unwrap_or(0) as u16, color(side.and_then(|s| child(s, "color"))))
}

fn border(n: Node) -> Body {
    let b = Body::new().u8((bit(on(n, "diagonalDown", false), 1) | bit(on(n, "diagonalUp", false), 2)) as u8);
    ["top", "bottom", "left", "right", "diagonal"].iter().fold(b, |b, k| {
        let (s, c) = line(n, k);
        b.u16(s).bytes(&c)
    })
}

fn xf(n: Node, cell: bool) -> Body {
    let a = child(n, "alignment");
    let p = child(n, "protection");
    let at = |k: &str| a.and_then(|a| attr(a, k));
    let yes = |k: &str| a.is_some_and(|a| on(a, k, false));
    let flags = at("horizontal").and_then(|v| index_of(&H_ALIGN, v)).unwrap_or(0)
        | at("vertical").and_then(|v| index_of(&V_ALIGN, v)).unwrap_or(2) << 3
        | bit(yes("wrapText"), 0x40)
        | bit(yes("justifyLastLine"), 0x80)
        | bit(yes("shrinkToFit"), 0x100)
        | (a.map_or(0, |a| int(a, "readingOrder", 0)) & 3) << 10
        | bit(p.is_none_or(|p| on(p, "locked", true)), 0x1000)
        | bit(p.is_some_and(|p| on(p, "hidden", false)), 0x2000);
    let used = ["applyNumberFormat", "applyFont", "applyAlignment", "applyBorder", "applyFill", "applyProtection"].iter().enumerate().map(|(i, k)| bit(on(n, k, !cell) == cell, 1 << i)).sum::<u32>();
    Body::new()
        .u16(if cell { int(n, "xfId", 0) as u16 } else { 0xFFFF })
        .u16(int(n, "numFmtId", 0) as u16)
        .u16(int(n, "fontId", 0) as u16)
        .u16(int(n, "fillId", 0) as u16)
        .u16(int(n, "borderId", 0) as u16)
        .u8(a.map_or(0, |a| int(a, "textRotation", 0)) as u8)
        .u8(a.map_or(0, |a| int(a, "indent", 0)) as u8)
        .u16(flags as u16)
        .u16(used as u16)
}

fn dxf(n: Node) -> Body {
    let mut list: Vec<(u16, Body)> = Vec::new();
    let b = Body::new;
    if let Some(f) = child(n, "fill") {
        if let Some(g) = child(f, "gradientFill") {
            list.push((3, gradient(g)));
            for (i, s) in children(g, "stop").enumerate() {
                list.push((4, b().u16(i as u16).f64(real(s, "position", 0.0)).bytes(&color(child(s, "color")))));
            }
        } else if let Some(p) = child(f, "patternFill") {
            if let Some(k) = attr(p, "patternType").and_then(|v| index_of(&PATTERNS, v)) {
                list.push((0, b().u8(k as u8)));
            }
            for (id, tag) in [(1, "fgColor"), (2, "bgColor")] {
                if let Some(c) = child(p, tag) {
                    list.push((id, b().bytes(&color(Some(c)))));
                }
            }
        }
    }
    let f = child(n, "font");
    if let Some(c) = f.and_then(|f| child(f, "color")) {
        list.push((5, b().bytes(&color(Some(c)))));
    }
    if let Some(x) = child(n, "border") {
        for (id, tag) in [(6, "top"), (7, "bottom"), (8, "left"), (9, "right"), (10, "diagonal")] {
            let (s, c) = line(x, tag);
            if s > 0 {
                list.push((id, b().bytes(&c).u16(s)));
            }
        }
        for (id, k) in [(13, "diagonalUp"), (14, "diagonalDown")] {
            if on(x, k, false) {
                list.push((id, b().u8(1)));
            }
        }
    }
    // A text counted in two bytes.
    let short = |s: &str| {
        let u: Vec<u16> = s.encode_utf16().collect();
        b().u16(u.len() as u16).bytes(&u.iter().flat_map(|c| c.to_le_bytes()).collect::<Vec<_>>())
    };
    if let Some(f) = f {
        if let Some(v) = word(f, "name") {
            list.push((24, short(v)));
        }
        if child(f, "b").is_some() {
            list.push((25, b().u16(if has(f, "b") { 700 } else { 400 })));
        }
        if child(f, "u").is_some() {
            list.push((26, b().u16(underline(f) as u16)));
        }
        if child(f, "vertAlign").is_some() {
            list.push((27, b().u16(raised(f) as u16)));
        }
        for (id, tag) in [(28, "i"), (29, "strike")] {
            if child(f, tag).is_some() {
                list.push((id, b().u8(has(f, tag) as u8)));
            }
        }
        if let Some(v) = word(f, "sz").and_then(|v| v.parse::<f64>().ok()) {
            list.push((36, b().u32((v * 20.0).round() as u32)));
        }
    }
    if let Some(x) = child(n, "numFmt") {
        list.push((38, short(attr(x, "formatCode").unwrap_or("General"))));
        list.push((41, b().u16(int(x, "numFmtId", 0) as u16)));
    }
    if let Some(p) = child(n, "protection") {
        list.push((43, b().u8(on(p, "locked", true) as u8)));
        list.push((44, b().u8(on(p, "hidden", false) as u8)));
    }
    let head = b().u16(0x8000).u16(0).u16(list.len() as u16);
    list.iter().fold(head, |h, (id, d)| h.u16(*id).u16(d.0.len() as u16 + 4).bytes(&d.0))
}

/// The fonts of the book; texts with looks of their own add theirs.
struct Fonts {
    list: Vec<Vec<u8>>,
    map: HashMap<Vec<u8>, usize>,
}

impl Fonts {
    fn id(&mut self, b: Body) -> u16 {
        if let Some(i) = self.map.get(&b.0) {
            return *i as u16;
        }
        self.map.insert(b.0.clone(), self.list.len());
        self.list.push(b.0);
        self.list.len() as u16 - 1
    }
}

fn styles(root: Node, fonts: &Fonts) -> Vec<u8> {
    let mut p = Part::default();
    let count = |n: usize| Body::new().u32(n as u32);
    let of = |list: &str, tag: &'static str| -> Vec<_> { child(root, list).into_iter().flat_map(|l| children(l, tag)).collect() };
    p.mark(278);
    let fmts = of("numFmts", "numFmt");
    if !fmts.is_empty() {
        p.add(615, count(fmts.len()));
        for f in fmts {
            p.add(44, Body::new().u16(int(f, "numFmtId", 0) as u16).text(attr(f, "formatCode").unwrap_or("General")));
        }
        p.mark(616);
    }
    p.add(611, count(fonts.list.len()));
    for f in &fonts.list {
        p.raw(43, f);
    }
    p.mark(612);
    for (begin, id, list, tag, make) in [(603, 45, "fills", "fill", fill as fn(Node) -> Body), (613, 46, "borders", "border", border)] {
        let list = of(list, tag);
        p.add(begin, count(list.len()));
        for n in list {
            p.add(id, make(n));
        }
        p.mark(begin + 1);
    }
    for (begin, list, cell) in [(626, "cellStyleXfs", false), (617, "cellXfs", true)] {
        let list = of(list, "xf");
        p.add(begin, count(list.len()));
        for n in list {
            p.add(47, xf(n, cell));
        }
        p.mark(begin + 1);
    }
    let named = of("cellStyles", "cellStyle");
    p.add(619, count(named.len()));
    for n in named {
        let builtin = attr(n, "builtinId").and_then(|v| v.parse::<u8>().ok());
        let flags = bit(builtin.is_some(), 1) | bit(on(n, "hidden", false), 2) | bit(on(n, "customBuiltin", false), 4);
        let level = if matches!(builtin, Some(1 | 2)) { int(n, "iLevel", 0) as u8 } else { 0xFF };
        p.add(48, Body::new().u32(int(n, "xfId", 0)).u16(flags as u16).u8(builtin.unwrap_or(0xFF)).u8(level).text(attr(n, "name").unwrap_or("")));
    }
    p.mark(620);
    let list = of("dxfs", "dxf");
    p.add(505, count(list.len()));
    for n in list {
        p.add(507, dxf(n));
    }
    p.mark(506);
    let t = child(root, "tableStyles");
    let name = |k: &str, usual: &'static str| t.and_then(|t| attr(t, k)).unwrap_or(usual).to_string();
    p.add(508, Body::new().u32(0).text(&name("defaultTableStyle", "TableStyleMedium2")).text(&name("defaultPivotStyle", "PivotStyleLight16")));
    p.mark(509);
    p.mark(279);
    p.0
}

/// A text with the looks of its parts.
fn rich(n: Node, fonts: &mut Fonts) -> Body {
    let mut all = String::new();
    let mut runs: Vec<(u16, u16)> = Vec::new();
    for r in children(n, "r") {
        let at = all.encode_utf16().count() as u16;
        match child(r, "rPr") {
            Some(p) => runs.push((at, fonts.id(font(p)))),
            // (Back to the font of the cell.)
            None if at > 0 => runs.push((at, 0)),
            None => {}
        }
        all.push_str(text(child(r, "t")));
    }
    if all.is_empty() {
        all = text(child(n, "t")).to_string();
    }
    let b = Body::new().u8(!runs.is_empty() as u8).text(&all);
    if runs.is_empty() {
        return b;
    }
    runs.iter().fold(b.u32(runs.len() as u32), |b, r| b.u16(r.0).u16(r.1))
}

fn strings(root: Node, fonts: &mut Fonts) -> Vec<u8> {
    let mut p = Part::default();
    let list: Vec<Node> = children(root, "si").collect();
    p.add(159, Body::new().u32(int(root, "count", list.len() as u32)).u32(list.len() as u32));
    for n in list {
        p.add(19, rich(n, fonts));
    }
    p.mark(160);
    p.0
}

fn comments(root: Node, fonts: &mut Fonts) -> Vec<u8> {
    let mut p = Part::default();
    p.mark(628);
    p.mark(630);
    for a in child(root, "authors").into_iter().flat_map(|a| children(a, "author")) {
        p.add(632, Body::new().text(a.text().unwrap_or("")));
    }
    p.mark(631);
    p.mark(633);
    for (i, c) in child(root, "commentList").into_iter().flat_map(|a| children(a, "comment")).enumerate() {
        let Some(at) = attr(c, "ref").and_then(Rect::parse) else { continue };
        // (Each has a number of its own.)
        let mut id = [0u8; 16];
        id[..8].copy_from_slice(&(((i as u64 + 1) << 32) | (at.r1 as u64) << 14 | at.c1 as u64).to_le_bytes());
        p.add(635, area(Body::new().u32(int(c, "authorId", 0)), &at).bytes(&id));
        if let Some(t) = child(c, "text") {
            let mut b = rich(t, fonts);
            // (The text of a note always has a run.)
            if b.0[0] == 0 {
                b.0[0] = 1;
                b = b.u32(1).u16(0).u16(0);
            }
            p.add(637, b);
        }
        p.mark(636);
    }
    p.mark(634);
    p.mark(629);
    p.0
}

// ───────────────────────── sheets

/// Password checks: turns, hash and salt, method. None: there is no newer one.
fn password(n: Node, names: &[&str; 4]) -> Option<(u32, Body)> {
    let (hash, salt) = (unb64(attr(n, names[1])?).ok()?, unb64(attr(n, names[2])?).ok()?);
    Some((int(n, names[3], 0), Body::new().u32(hash.len() as u32).bytes(&hash).u32(salt.len() as u32).bytes(&salt).text(attr(n, names[0]).unwrap_or("SHA-512"))))
}
fn old_password(n: Node, k: &str) -> u16 {
    attr(n, k).and_then(|v| u16::from_str_radix(v, 16).ok()).unwrap_or(0)
}
const NEW: [&str; 4] = ["algorithmName", "hashValue", "saltValue", "spinCount"];

struct Writer {
    book: Book,
    /// Something had no place in the binary parts.
    lossy: bool,
}

impl Writer {
    /// A formula, or the mark that there is no form for it.
    fn formula(&mut self, t: &str, at: Where, want: Want) -> Option<Tokens> {
        let f = self.book.tokens(t, at, want);
        self.lossy |= f.is_none();
        f
    }

    fn sheet(&mut self, root: Node, home: u32) -> Vec<u8> {
        let mut p = Part::default();
        p.mark(129);
        let pr = child(root, "sheetPr");
        let of = |k: &str| pr.and_then(|p| child(p, k));
        let flags = 0x02_0409
            | bit(of("outlinePr").is_none_or(|o| on(o, "summaryBelow", true)), 0x40)
            | bit(of("outlinePr").is_none_or(|o| on(o, "summaryRight", true)), 0x80)
            | bit(of("pageSetUpPr").is_some_and(|o| on(o, "fitToPage", false)), 0x100)
            | bit(pr.is_some_and(|o| on(o, "filterMode", false)), 0x1_0000);
        let tab = of("tabColor").map_or([0, 0x40, 0, 0, 0, 0, 0, 0], |c| color(Some(c)));
        p.add(147, Body::new().bytes(&flags.to_le_bytes()[..3]).bytes(&tab).u32(u32::MAX).u32(u32::MAX).text(pr.and_then(|p| attr(p, "codeName")).unwrap_or("")));
        let mut row_height = 300;
        for n in root.children().filter(|n| n.is_element()) {
            match n.tag_name().name() {
                "sheetPr" => {}
                "dimension" => {
                    let r = attr(n, "ref").and_then(Rect::parse).unwrap_or(Rect::cell(0, 0));
                    p.add(148, area(Body::new(), &r));
                }
                "sheetViews" => views(&mut p, n),
                "sheetFormatPr" => {
                    row_height = (real(n, "defaultRowHeight", 15.0) * 20.0).round() as u16;
                    let w = attr(n, "defaultColWidth").and_then(|v| v.parse::<f64>().ok()).map_or(u32::MAX, |w| (w * 256.0).round() as u32);
                    let flags = bit(on(n, "customHeight", false), 1) | bit(on(n, "zeroHeight", false), 2);
                    p.add(485, Body::new().u32(w).u16(int(n, "baseColWidth", 8) as u16).u16(row_height).u16(flags as u16).u8(int(n, "outlineLevelRow", 0) as u8).u8(int(n, "outlineLevelCol", 0) as u8));
                }
                "cols" => {
                    p.mark(390);
                    for c in children(n, "col") {
                        let flags = bit(on(c, "hidden", false), 1) | bit(on(c, "customWidth", false), 2) | (int(c, "outlineLevel", 0) & 7) << 8 | bit(on(c, "collapsed", false), 0x1000);
                        p.add(60, Body::new().u32(int(c, "min", 1) - 1).u32(int(c, "max", 1) - 1).u32((real(c, "width", 8.43) * 256.0).round() as u32).u32(int(c, "style", 0)).u16(flags as u16));
                    }
                    p.mark(391);
                }
                "sheetData" => self.rows(&mut p, n, home, row_height),
                "sheetProtection" => {
                    let list = |b: Body| GUARDS.iter().enumerate().fold(b, |b, (i, k)| b.u32(if i == 0 { on(n, k, false) } else { !on(n, k, !matches!(*k, "objects" | "scenarios" | "selectLockedCells" | "selectUnlockedCells")) } as u32));
                    if let Some((spin, tail)) = password(n, &NEW) {
                        p.add(678, list(Body::new().u32(spin)).bytes(&tail.0));
                    }
                    p.add(535, list(Body::new().u16(old_password(n, "password"))));
                }
                "protectedRanges" => {
                    for r in children(n, "protectedRange") {
                        let body = |b: Body| areas(b, &rects(attr(r, "sqref").unwrap_or(""))).text(attr(r, "name").unwrap_or("")).u32(0);
                        if let Some((spin, tail)) = password(r, &NEW) {
                            p.add(680, body(Body::new().u32(spin)).bytes(&tail.0));
                        }
                        p.add(536, body(Body::new().u16(old_password(r, "password"))));
                    }
                }
                "scenarios" => {
                    p.add(500, Body::new().u16(0).u16(0xFFFF).u32(u32::MAX));
                    for s in children(n, "scenario") {
                        let cells: Vec<Node> = children(s, "inputCells").collect();
                        p.add(502, Body::new().u16(cells.len() as u16).u32(on(s, "locked", false) as u32).u32(on(s, "hidden", false) as u32).text(attr(s, "name").unwrap_or("")).text(attr(s, "comment").unwrap_or("")).text(attr(s, "user").unwrap_or("user")));
                        for c in cells {
                            let (r, col) = attr(c, "r").and_then(parse_cell).unwrap_or((0, 0));
                            p.add(504, Body::new().u32(r).u32(col).u32(0).u32(0).u16(0).text(attr(c, "val").unwrap_or("")));
                        }
                        p.mark(503);
                    }
                    p.mark(501);
                }
                "autoFilter" => filter(&mut p, n),
                "mergeCells" => {
                    let list: Vec<Rect> = children(n, "mergeCell").filter_map(|m| attr(m, "ref").and_then(Rect::parse)).collect();
                    p.add(177, Body::new().u32(list.len() as u32));
                    for r in &list {
                        p.add(176, area(Body::new(), r));
                    }
                    p.mark(178);
                }
                "conditionalFormatting" => self.rules(&mut p, n, home),
                "dataValidations" => self.checks(&mut p, n, home),
                "hyperlinks" => {
                    for h in children(n, "hyperlink") {
                        let Some(r) = attr(h, "ref").and_then(Rect::parse) else { continue };
                        p.add(494, ["location", "tooltip", "display"].iter().fold(area(Body::new(), &r).text(rel(h)), |b, k| b.text(attr(h, k).unwrap_or(""))));
                    }
                }
                "printOptions" => p.add(477, Body::new().u16(0x10 | marks(n, &[("horizontalCentered", false), ("verticalCentered", false), ("headings", false), ("gridLines", false)]) as u16)),
                "pageMargins" => p.add(476, [("left", 0.7), ("right", 0.7), ("top", 0.75), ("bottom", 0.75), ("header", 0.3), ("footer", 0.3)].iter().fold(Body::new(), |b, (k, d)| b.f64(real(n, k, *d)))),
                "pageSetup" => {
                    let notes = attr(n, "cellComments").unwrap_or("none");
                    let flags = bit(attr(n, "pageOrder") == Some("overThenDown"), 1)
                        | bit(attr(n, "orientation") == Some("landscape"), 2)
                        | bit(on(n, "blackAndWhite", false), 8)
                        | bit(on(n, "draft", false), 0x10)
                        | bit(notes != "none", 0x20)
                        | bit(attr(n, "orientation").is_none(), 0x40)
                        | bit(on(n, "useFirstPageNumber", false), 0x80)
                        | bit(notes == "atEnd", 0x100)
                        | attr(n, "errors").and_then(|v| index_of(&["displayed", "blank", "dash", "NA"], v)).unwrap_or(0) << 9;
                    let b = [("paperSize", 1), ("scale", 100), ("horizontalDpi", 600), ("verticalDpi", 600), ("copies", 1), ("firstPageNumber", 1), ("fitToWidth", 1), ("fitToHeight", 1)].iter().fold(Body::new(), |b, (k, d)| b.u32(int(n, k, *d)));
                    p.add(478, b.u16(flags as u16).u32(u32::MAX));
                }
                "headerFooter" => {
                    let flags = marks(n, &[("differentOddEven", false), ("differentFirst", false), ("scaleWithDoc", true), ("alignWithMargins", true)]);
                    let b = ["oddHeader", "oddFooter", "evenHeader", "evenFooter", "firstHeader", "firstFooter"].iter().fold(Body::new().u16(flags as u16), |b, k| b.maybe(child(n, k).and_then(|x| x.text())));
                    p.add(479, b);
                    p.mark(480);
                }
                tag @ ("rowBreaks" | "colBreaks") => {
                    let list: Vec<Node> = children(n, "brk").collect();
                    let begin = if tag == "rowBreaks" { 392 } else { 394 };
                    p.add(begin, Body::new().u32(list.len() as u32).u32(list.len() as u32));
                    for b in list {
                        p.add(396, Body::new().u32(int(b, "id", 0)).u32(int(b, "min", 0)).u32(int(b, "max", if begin == 392 { 16383 } else { 1_048_575 })).u32(1).u32(0));
                    }
                    p.mark(begin + 1);
                }
                "ignoredErrors" => {
                    p.mark(648);
                    for e in children(n, "ignoredError") {
                        p.add(649, areas(Body::new().u32(marks(e, &ERRORS_LEFT.map(|k| (k, false)))), &rects(attr(e, "sqref").unwrap_or(""))));
                    }
                    p.mark(650);
                }
                "drawing" => p.add(550, Body::new().text(rel(n))),
                "legacyDrawing" => p.add(551, Body::new().text(rel(n))),
                "picture" => p.add(562, Body::new().text(rel(n))),
                "oleObjects" => {
                    p.mark(638);
                    for o in n.children().filter(|o| o.is_element()) {
                        // What the records cannot say (the place, the picture) is in the old drawing part too.
                        let Some(o) = (if o.tag_name().name() == "AlternateContent" { child(o, "Fallback").and_then(|f| child(f, "oleObject")) } else { Some(o) }) else { continue };
                        let look = if attr(o, "dvAspect") == Some("DVASPECT_ICON") { 4 } else { 1 };
                        p.add(639, Body::new().u32(look).u32(0).u32(int(o, "shapeId", 1)).u16(0).text(attr(o, "progId").unwrap_or("Package")).text(rel(o)));
                    }
                    p.mark(640);
                }
                "tableParts" => {
                    let list: Vec<Node> = children(n, "tablePart").collect();
                    p.add(660, Body::new().u32(list.len() as u32));
                    for t in list {
                        p.add(661, Body::new().text(rel(t)));
                    }
                    p.mark(662);
                }
                _ => self.lossy = true,
            }
        }
        p.mark(130);
        p.0
    }

    fn rows(&mut self, p: &mut Part, data: Node, home: u32, row_height: u16) {
        p.mark(145);
        // The cells results of one formula lie in: where it stands.
        let mut lists: Vec<(Rect, (u32, u32))> = Vec::new();
        for row in children(data, "row") {
            let r = int(row, "r", 1) - 1;
            let cells: Vec<(u32, Node)> = children(row, "c").filter_map(|c| Some((attr(c, "r").and_then(parse_cell)?.1, c))).collect();
            let height = attr(row, "ht").and_then(|v| v.parse::<f64>().ok()).map_or(row_height, |h| (h * 20.0).round() as u16);
            let flags = (int(row, "outlineLevel", 0) & 7) | bit(on(row, "collapsed", false), 8) | bit(on(row, "hidden", false), 0x10) | bit(on(row, "customHeight", false), 0x20) | bit(on(row, "customFormat", false), 0x40);
            // Where cells may stand, for every 1024 columns.
            let mut spans: Vec<(u32, u32)> = Vec::new();
            for (c, _) in &cells {
                match spans.last_mut() {
                    Some(s) if s.0 / 1024 == c / 1024 => s.1 = *c,
                    _ => spans.push((*c, *c)),
                }
            }
            let head = Body::new().u32(r).u32(int(row, "s", 0)).u16(height).u8(0).u8(flags as u8).u8(0).u32(spans.len() as u32);
            p.add(0, spans.iter().fold(head, |b, s| b.u32(s.0).u32(s.1)));
            lists.retain(|l| l.0.r2 >= r);
            for (c, n) in cells {
                self.cell(p, (r, c), n, home, &mut lists);
            }
        }
        p.mark(146);
    }

    fn cell(&mut self, p: &mut Part, at: (u32, u32), n: Node, home: u32, lists: &mut Vec<(Rect, (u32, u32))>) {
        let head = Body::new().u32(at.1).u32(int(n, "s", 0) & 0xFF_FFFF);
        let v = child(n, "v").map(|v| v.text().unwrap_or(""));
        let kind = attr(n, "t").unwrap_or("n");
        self.lossy |= attr(n, "vm").is_some();
        let f = child(n, "f");
        let mut own: Option<Tokens> = None;
        // The record behind the cell its formula really stands in.
        let mut behind: Option<(u32, Body)> = None;
        let jump = |to: (u32, u32)| Tokens { rgce: Body::new().u8(1).u32(to.0).0, rgcb: Body::new().u32(to.1).0 };
        if let Some(f) = f {
            let area_of = attr(f, "ref").and_then(Rect::parse);
            match (attr(f, "t").unwrap_or("normal"), area_of) {
                ("array", Some(r)) => {
                    if let Some(t) = self.formula(f.text().unwrap_or(""), Where::cell(home), Want::Array) {
                        behind = Some((426, area(Body::new(), &r).u8(0).formula(&t)));
                        lists.push((r, at));
                        own = Some(jump(at));
                    }
                }
                ("dataTable", Some(r)) => {
                    let (two, across) = (on(f, "dt2D", false), on(f, "dtr", false));
                    let one = |k: &str| attr(f, k).and_then(parse_cell).unwrap_or((0, 0));
                    let (a, b) = (one("r1"), one("r2"));
                    behind = Some((428, area(Body::new(), &r).u32(a.0).u32(a.1).u32(b.0).u32(b.1).u8((bit(across, 1) | bit(two, 2)) as u8)));
                    lists.push((r, at));
                    own = Some(jump(at));
                }
                _ => own = self.formula(f.text().unwrap_or(""), Where::cell(home), Want::Value),
            }
        } else if let Some(l) = lists.iter().find(|l| l.0.contains(at.0, at.1)) {
            own = Some(jump(l.1));
        }
        match own {
            Some(t) => {
                let (id, b) = match (kind, v) {
                    ("s", _) => (8, None),
                    ("str" | "inlineStr", v) => (8, Some(head.clone().text(v.unwrap_or("")))),
                    ("b", v) => (10, Some(head.clone().u8((v == Some("1")) as u8))),
                    ("e", v) => (11, Some(head.clone().u8(code(v.unwrap_or(""))))),
                    (_, v) => (9, Some(head.clone().f64(v.and_then(|v| v.trim().parse().ok()).unwrap_or(0.0)))),
                };
                // (A shared text cannot be the result of a formula: the cell keeps it as it is.)
                match b {
                    Some(b) => p.add(id, b.u16(0).formula(&t)),
                    None => p.add(7, head.u32(v.and_then(|v| v.parse().ok()).unwrap_or(0))),
                }
                if let Some((id, b)) = behind {
                    p.add(id, b);
                }
            }
            None => match (kind, v) {
                (_, None) => p.add(1, head),
                ("s", Some(v)) => p.add(7, head.u32(v.parse().unwrap_or(0))),
                ("str", Some(v)) => p.add(6, head.text(v)),
                ("b", Some(v)) => p.add(4, head.u8((v == "1") as u8)),
                ("e", Some(v)) => p.add(3, head.u8(code(v))),
                (_, Some(v)) => match v.trim().parse::<f64>() {
                    Ok(x) if x.fract() == 0.0 && (-536_870_912.0..536_870_912.0).contains(&x) && !(x == 0.0 && x.is_sign_negative()) => p.add(2, head.u32(((x as i32) << 2) as u32 | 2)),
                    Ok(x) => p.add(5, head.f64(x)),
                    Err(_) => p.add(1, head),
                },
            },
        }
    }

    fn rules(&mut self, p: &mut Part, n: Node, home: u32) {
        let at = rects(attr(n, "sqref").unwrap_or(""));
        let Some(first) = at.first() else { return };
        let place = Where::rule(home, (first.r1, first.c1));
        let mut out = Part::default();
        let mut count = 0;
        for r in children(n, "cfRule") {
            let before = out.0.len();
            match self.rule(&mut out, r, place) {
                Some(()) => count += 1,
                None => {
                    out.0.truncate(before);
                    self.lossy = true;
                }
            }
        }
        if count > 0 {
            p.add(461, areas(Body::new().u32(count).u32(0), &at));
            p.0.extend(out.0);
            p.mark(462);
        }
    }

    fn rule(&mut self, p: &mut Part, r: Node, place: Where) -> Option<()> {
        let kind = attr(r, "type")?;
        let op = attr(r, "operator").unwrap_or("");
        let mut flags = bit(on(r, "stopIfTrue", false), 2);
        let (mut id, mut template, mut param, mut words) = (2, 1, 0, None);
        match kind {
            "cellIs" => (id, template, param) = (1, 0, index_of(&RULE_OPS, op)? + 1),
            "expression" => {}
            "uniqueValues" => template = 7,
            "duplicateValues" => template = 27,
            "containsBlanks" => template = 9,
            "notContainsBlanks" => template = 10,
            "containsErrors" => template = 11,
            "notContainsErrors" => template = 12,
            "timePeriod" => {
                let d = attr(r, "timePeriod")?;
                (template, param) = (number_of(&DAY_RULES, d)?, number_of(&DAYS, d)?);
            }
            "aboveAverage" => {
                let above = on(r, "aboveAverage", true);
                template = if above { 25 } else { 26 } + if on(r, "equalAverage", false) { 4 } else { 0 };
                param = int(r, "stdDev", 0);
                flags |= bit(above, 4);
            }
            "top10" => {
                (id, template, param) = (5, 5, int(r, "rank", 10));
                flags |= bit(on(r, "bottom", false), 8) | bit(on(r, "percent", false), 0x10);
            }
            "colorScale" => (id, template) = (3, 2),
            "dataBar" => (id, template) = (4, 3),
            "iconSet" => (id, template) = (6, 4),
            k => {
                param = TEXT_RULES.iter().position(|t| t.0 == k)? as u32;
                template = 8;
                words = Some(attr(r, "text").unwrap_or(""));
            }
        }
        let mut formulas = Vec::new();
        for f in children(r, "formula") {
            formulas.push(self.formula(f.text()?, place, Want::Value)?);
        }
        let scale = matches!(id, 3 | 4 | 6);
        let dxf = if scale { u32::MAX } else { int(r, "dxfId", u32::MAX) };
        let mut b = Body::new().u32(id).u32(template).u32(dxf).u32(int(r, "priority", 1)).u32(param).u32(0).u32(0).u16(flags as u16);
        for i in 0..3 {
            b = b.u32(formulas.get(i).map_or(0, |f| f.rgce.len() as u32));
        }
        b = b.maybe(words);
        b = formulas.iter().take(3).fold(b, |b, f| b.formula(f));
        p.add(463, b);
        self.lossy |= child(r, "extLst").is_some();
        let points = |w: &mut Writer, p: &mut Part, n: Node| -> Option<()> {
            for v in children(n, "cfvo") {
                let kind = number_of(&POINTS, attr(v, "type")?)?;
                let raw = attr(v, "val").unwrap_or("0");
                let f = match raw.parse::<f64>() {
                    _ if matches!(kind, 2 | 3) => None,
                    Ok(_) if kind != 7 => None,
                    _ => Some(w.formula(raw, place, Want::Value)?),
                };
                let b = Body::new().u32(kind).f64(if f.is_some() { 0.0 } else { raw.parse().unwrap_or(0.0) }).u32(1).u32(on(v, "gte", true) as u32);
                p.add(471, match f {
                    Some(f) => b.u32(f.rgce.len() as u32).formula(&f),
                    None => b.u32(0),
                });
            }
            for c in children(n, "color") {
                p.add(564, Body::new().bytes(&color(Some(c))));
            }
            Some(())
        };
        if scale {
            let n = child(r, kind)?;
            let begin = match id {
                3 => 469,
                4 => 467,
                _ => 465,
            };
            p.add(begin, match id {
                3 => Body::new(),
                4 => Body::new().u8(int(n, "minLength", 10) as u8).u8(int(n, "maxLength", 90) as u8).u8(on(n, "showValue", true) as u8),
                _ => Body::new().u32(index_of(&ICON_SETS, attr(n, "iconSet").unwrap_or("3TrafficLights1"))?).u16((bit(!on(n, "showValue", true), 2) | bit(on(n, "reverse", false), 4)) as u16),
            });
            points(self, p, n)?;
            p.mark(begin + 1);
        }
        p.mark(464);
        Some(())
    }

    fn checks(&mut self, p: &mut Part, n: Node, home: u32) {
        let mut list: Vec<Body> = Vec::new();
        for d in children(n, "dataValidation") {
            let at = rects(attr(d, "sqref").unwrap_or(""));
            let (Some(first), Some(kind)) = (at.first(), index_of(&CHECKS, attr(d, "type").unwrap_or("none"))) else { continue };
            let place = Where::check(home, (first.r1, first.c1));
            let mut formulas = Vec::new();
            let mut good = true;
            let mut literal = false;
            for k in ["formula1", "formula2"] {
                let t = text(child(d, k)).trim();
                if t.is_empty() {
                    formulas.push(Tokens::default());
                    continue;
                }
                literal |= kind == 3 && t.starts_with('"');
                match self.formula(t, place, if kind == 3 { Want::Ref } else { Want::Value }) {
                    Some(f) => formulas.push(f),
                    None => good = false,
                }
            }
            if !good {
                continue;
            }
            let flags = kind
                | index_of(&["stop", "warning", "information"], attr(d, "errorStyle").unwrap_or("stop")).unwrap_or(0) << 4
                | bit(literal, 0x80)
                | bit(on(d, "allowBlank", false), 0x100)
                | bit(on(d, "showDropDown", false), 0x200)
                | bit(on(d, "showInputMessage", false), 0x4_0000)
                | bit(on(d, "showErrorMessage", false), 0x8_0000)
                | index_of(&CHECK_OPS, attr(d, "operator").unwrap_or("between")).unwrap_or(0) << 20;
            let b = ["errorTitle", "error", "promptTitle", "prompt"].iter().fold(areas(Body::new().u32(flags), &at), |b, k| b.maybe(attr(d, k).filter(|t| !t.is_empty())));
            list.push(formulas.iter().fold(b, |b, f| b.formula(f)));
        }
        if !list.is_empty() {
            p.add(573, Body::new().u16(0).u32(0).u32(0).u32(0).u32(list.len() as u32));
            for b in list {
                p.add(64, b);
            }
            p.mark(574);
        }
    }

    fn table(&mut self, root: Node, home: u32) -> Vec<u8> {
        let mut p = Part::default();
        let at = attr(root, "ref").and_then(Rect::parse).unwrap_or(Rect::cell(0, 0));
        let totals = int(root, "totalsRowCount", 0);
        let name = attr(root, "displayName").unwrap_or("");
        let b = area(Body::new(), &at).u32(0).u32(int(root, "id", 1)).u32(int(root, "headerRowCount", 1)).u32(totals).u32(on(root, "totalsRowShown", true) as u32);
        let b = (0..6).fold(b, |b, _| b.u32(u32::MAX)).u32(0).text(attr(root, "name").unwrap_or(name)).text(name);
        p.add(343, (0..4).fold(b, |b, _| b.maybe(None)));
        if let Some(f) = child(root, "autoFilter") {
            filter(&mut p, f);
        }
        let cols: Vec<Node> = child(root, "tableColumns").into_iter().flat_map(|c| children(c, "tableColumn")).collect();
        p.add(345, Body::new().u32(cols.len() as u32));
        for c in cols {
            let total = attr(c, "totalsRowFunction").and_then(|f| number_of(&TOTALS, f)).unwrap_or(0);
            let name = attr(c, "name").unwrap_or("");
            let b = (0..3).fold(Body::new().u32(int(c, "id", 1)).u32(total), |b, _| b.u32(u32::MAX)).u32(0);
            let b = b.maybe(None).text(name).maybe(attr(c, "totalsRowLabel"));
            p.add(347, (0..3).fold(b, |b, _| b.maybe(None)));
            for (id, tag) in [(351, "calculatedColumnFormula"), (352, "totalsRowFormula")] {
                if let Some(f) = child(c, tag).and_then(|f| f.text()).and_then(|f| self.formula(f, Where::cell(home), Want::Value)) {
                    p.add(id, Body::new().u8(0).formula(&f));
                }
            }
            p.mark(348);
        }
        p.mark(346);
        if let Some(s) = child(root, "tableStyleInfo") {
            let flags = marks(s, &[("showFirstColumn", false), ("showLastColumn", false), ("showRowStripes", false), ("showColumnStripes", false)]);
            p.add(513, Body::new().u16(flags as u16).maybe(attr(s, "name")));
        }
        p.mark(344);
        p.0
    }

    fn workbook(&mut self, root: Node, names: &[Node]) -> Vec<u8> {
        // The formulas of names can ask for more names, so they come before the records.
        let mut own = Vec::new();
        for d in names {
            let home = attr(*d, "localSheetId").and_then(|v| v.parse().ok()).unwrap_or(0);
            let t = d.text().unwrap_or("");
            let f = self.formula(t, Where::name(home), Want::Ref).unwrap_or(Tokens { rgce: vec![0x1C, 0x17], rgcb: vec![] });
            own.push(f);
        }
        let mut p = Part::default();
        p.mark(131);
        p.add(128, Body::new().bytes(&[0; 16]).text("xl").text("7").text("7").text("22228"));
        let pr = child(root, "workbookPr");
        p.add(153, Body::new().u32(0x1_0020 | bit(pr.is_some_and(|x| on(x, "date1904", false)), 1)).u32(0).text(pr.and_then(|x| attr(x, "codeName")).unwrap_or("")));
        if let Some(g) = child(root, "workbookProtection") {
            let flags = (bit(on(g, "lockStructure", false), 1) | bit(on(g, "lockWindows", false), 2)) as u16;
            if let Some((spin, tail)) = password(g, &["workbookAlgorithmName", "workbookHashValue", "workbookSaltValue", "workbookSpinCount"]) {
                p.add(677, Body::new().u32(spin).u32(0).u16(flags).bytes(&tail.0).u32(0).u32(0).text(""));
            }
            p.add(534, Body::new().u16(old_password(g, "workbookPassword")).u16(0).u16(flags));
        }
        p.mark(135);
        let v = child(root, "bookViews").and_then(|v| child(v, "workbookView"));
        let active = v.map_or(0, |v| int(v, "activeTab", 0));
        p.add(158, Body::new().u32(0).u32(0).u32(v.map_or(28800, |v| int(v, "windowWidth", 28800))).u32(v.map_or(12300, |v| int(v, "windowHeight", 12300))).u32(600).u32(0).u32(active).u8(0x78));
        p.mark(136);
        p.mark(143);
        for s in child(root, "sheets").into_iter().flat_map(|s| children(s, "sheet")) {
            let state = index_of(&["visible", "hidden", "veryHidden"], attr(s, "state").unwrap_or("visible")).unwrap_or(0);
            p.add(156, Body::new().u32(state).u32(int(s, "sheetId", 1)).text(rel(s)).text(attr(s, "name").unwrap_or("")));
        }
        p.mark(144);
        if !self.book.externs.is_empty() || self.book.sources.len() > 1 {
            p.mark(353);
            for r in child(root, "externalReferences").into_iter().flat_map(|e| children(e, "externalReference")) {
                p.add(355, Body::new().text(rel(r)));
            }
            p.mark(357);
            let b = Body::new().u32(self.book.externs.len() as u32);
            p.add(362, self.book.externs.iter().fold(b, |b, x| b.u32(x.book).u32(x.first as u32).u32(x.last as u32)));
            p.mark(354);
        }
        for (i, n) in self.book.names.iter().enumerate() {
            let scope = n.scope.unwrap_or(u32::MAX);
            if let (Some(d), Some(f)) = (names.get(i), own.get(i)) {
                let builtin = attr(*d, "name").is_some_and(|n| n.starts_with("_xlnm."));
                let flags = bit(on(*d, "hidden", false), 1) | bit(builtin, 0x20);
                p.add(39, Body::new().u32(flags).u8(0).u32(scope).text(&n.name).formula(f).maybe(attr(*d, "comment")));
            } else if n.name.starts_with("_xlfn.") {
                // A newer function: hidden, a function, made by a macro.
                let b = Body::new().u32(0x0002_000B).u8(0).u32(scope).text(&n.name).formula(&super::formula::unknown());
                p.add(39, (0..5).fold(b, |b, _| b.maybe(None)));
            } else {
                // Functions of macros, variables of formulas and names nothing is known of.
                let hidden = n.name.starts_with("_xl") as u32;
                p.add(39, Body::new().u32(hidden).u8(0).u32(scope).text(&n.name).formula(&if hidden == 1 { super::formula::unknown() } else { Tokens::default() }).maybe(None));
            }
        }
        let c = child(root, "calcPr");
        let mode = match c.and_then(|c| attr(c, "calcMode")) {
            Some("manual") => 0,
            Some("autoNoTable") => 2,
            _ => 1,
        };
        let get = |k: &str, usual: bool| c.map_or(usual, |c| on(c, k, usual));
        let flags = 0x60 | bit(get("fullCalcOnLoad", false), 1) | bit(c.and_then(|c| attr(c, "refMode")) != Some("R1C1"), 2) | bit(get("iterate", false), 4) | bit(get("fullPrecision", true), 8);
        p.add(157, Body::new().u32(191_029).u32(mode).u32(c.map_or(100, |c| int(c, "iterateCount", 100))).f64(c.map_or(0.001, |c| real(c, "iterateDelta", 0.001))).u32(1).u16(flags as u16));
        p.mark(132);
        self.lossy |= child(root, "extLst").is_some() || child(root, "pivotCaches").is_some();
        p.0
    }
}

fn code(t: &str) -> u8 {
    ErrKind::parse(t.trim()).map_or(0x2A, err_code)
}

fn views(p: &mut Part, n: Node) {
    p.mark(133);
    for v in children(n, "sheetView") {
        let flags = bit(on(v, "windowProtection", false), 1)
            | bit(on(v, "showFormulas", false), 2)
            | bit(on(v, "showGridLines", true), 4)
            | bit(on(v, "showRowColHeaders", true), 8)
            | bit(on(v, "showZeros", true), 0x10)
            | bit(on(v, "rightToLeft", false), 0x20)
            | bit(on(v, "tabSelected", false), 0x40)
            | 0x380;
        let kind = index_of(&["normal", "pageBreakPreview", "pageLayout"], attr(v, "view").unwrap_or("normal")).unwrap_or(0);
        let top = attr(v, "topLeftCell").and_then(parse_cell).unwrap_or((0, 0));
        p.add(137, Body::new().u16(flags as u16).u32(kind).u32(top.0).u32(top.1).u8(0x40).u8(0).u16(0).u16(int(v, "zoomScale", 100) as u16).u16(int(v, "zoomScaleNormal", 0) as u16).u16(0).u16(0).u32(0));
        let pane_of = |n: Node, k: &str| attr(n, k).and_then(|v| index_of(&PANES, v)).unwrap_or(3);
        if let Some(x) = child(v, "pane") {
            let top = attr(x, "topLeftCell").and_then(parse_cell).unwrap_or((0, 0));
            let state = match attr(x, "state") {
                Some("frozen") => 3,
                Some("frozenSplit") => 1,
                _ => 0,
            };
            p.add(151, Body::new().f64(real(x, "xSplit", 0.0)).f64(real(x, "ySplit", 0.0)).u32(top.0).u32(top.1).u32(pane_of(x, "activePane")).u8(state));
        }
        for s in children(v, "selection") {
            let at = attr(s, "activeCell").and_then(parse_cell).unwrap_or((0, 0));
            let list = rects(attr(s, "sqref").unwrap_or("A1"));
            let i = list.iter().position(|r| r.contains(at.0, at.1)).unwrap_or(0);
            p.add(152, areas(Body::new().u32(pane_of(s, "pane")).u32(at.0).u32(at.1).u32(i as u32), &list));
        }
        p.mark(138);
    }
    p.mark(134);
}

pub(super) fn filter(p: &mut Part, n: Node) {
    let at = attr(n, "ref").and_then(Rect::parse).unwrap_or(Rect::cell(0, 0));
    p.add(161, area(Body::new(), &at));
    for c in children(n, "filterColumn") {
        p.add(163, Body::new().u32(int(c, "colId", 0)).u16((bit(on(c, "hiddenButton", false), 1) | bit(!on(c, "showButton", true), 2)) as u16));
        for x in c.children().filter(|x| x.is_element()) {
            match x.tag_name().name() {
                "filters" => {
                    p.add(165, Body::new().u32(on(x, "blank", false) as u32).u32(0));
                    for v in children(x, "filter") {
                        p.add(167, Body::new().text(attr(v, "val").unwrap_or("")));
                    }
                    for v in children(x, "dateGroupItem") {
                        let g = |k: &str| int(v, k, 0);
                        let level = index_of(&DATE_PARTS, attr(v, "dateTimeGrouping").unwrap_or("day")).unwrap_or(2);
                        p.add(175, Body::new().u16(g("year") as u16).u16(int(v, "month", 1) as u16).u32(int(v, "day", 1)).u16(g("hour") as u16).u16(g("minute") as u16).u16(g("second") as u16).u16(0).u32(0).u32(level));
                    }
                    p.mark(166);
                }
                "colorFilter" => p.add(168, Body::new().u32(int(x, "dxfId", u32::MAX)).u32(on(x, "cellColor", true) as u32)),
                "iconFilter" => p.add(169, Body::new().u32(attr(x, "iconSet").and_then(|s| index_of(&ICON_SETS, s)).unwrap_or(0)).u32(int(x, "iconId", u32::MAX))),
                "top10" => p.add(170, Body::new().u8(marks(x, &[("top", true), ("percent", false)]) as u8).f64(real(x, "val", 10.0)).f64(real(x, "filterVal", 0.0))),
                "dynamicFilter" => {
                    let flags = attr(x, "val").is_some() as u8;
                    p.add(171, Body::new().u32(attr(x, "type").and_then(|t| number_of(&PERIODS, t)).unwrap_or(0)).u8(flags).f64(real(x, "val", 0.0)).f64(real(x, "maxVal", 0.0)));
                }
                "customFilters" => {
                    p.add(172, Body::new().u32(!on(x, "and", false) as u32));
                    for v in children(x, "customFilter") {
                        let op = number_of(&FILTER_OPS, attr(v, "operator").unwrap_or("equal")).unwrap_or(2) as u8;
                        let t = attr(v, "val").unwrap_or("");
                        let (kind, raw) = match t.parse::<f64>() {
                            Ok(n) => (4, n.to_le_bytes()),
                            Err(_) if t.trim().is_empty() => (if op == 5 { 0x0E } else { 0x0C }, [0; 8]),
                            Err(_) => (6, [0; 8]),
                        };
                        let b = Body::new().u8(kind).u8(op).bytes(&raw);
                        p.add(174, if kind == 6 { b.text(t) } else { b });
                    }
                    p.mark(173);
                }
                _ => {}
            }
        }
        p.mark(164);
    }
    p.mark(162);
}

// ───────────────────────── other workbooks

/// What a name of another workbook means there (only plain places have a form).
fn far_place(t: &str, sheets: &[String]) -> Body {
    let none = || Body::new().u8(0x1C).u8(0x17);
    let Ok(Expr::Ref(r)) = formula::parse(t.trim_start_matches('=')) else { return none() };
    let Some(sheet) = r.sheet.as_deref().and_then(|s| sheets.iter().position(|x| x.eq_ignore_ascii_case(s))) else { return none() };
    let b = r.b.unwrap_or(r.a);
    let cell = |c: &formula::CRef| Some((u16::try_from(c.row?).ok()?, c.col? as u16 | if c.col_abs { 0 } else { 0x4000 } | if c.row_abs { 0 } else { 0x8000 }));
    let (Some(x), Some(y)) = (cell(&r.a), cell(&b)) else { return none() };
    let head = Body::new().u8(if r.b.is_some() { 0x3B } else { 0x3A }).u16(sheet as u16).u16(sheet as u16);
    if r.b.is_some() { head.u16(x.0).u16(y.0).u16(x.1).u16(y.1) } else { head.u16(x.0).u16(x.1) }
}

fn link(root: Node) -> (Linked, Vec<u8>) {
    let mut l = Linked::default();
    let mut p = Part::default();
    let Some(book) = child(root, "externalBook") else { return (l, p.0) };
    l.sheets = child(book, "sheetNames").into_iter().flat_map(|s| children(s, "sheetName")).map(|s| attr(s, "val").unwrap_or("").to_string()).collect();
    p.add(360, Body::new().u16(0).text(rel(book)).maybe(None));
    p.add(359, l.sheets.iter().fold(Body::new().u32(l.sheets.len() as u32), |b, s| b.text(s)));
    for d in child(book, "definedNames").into_iter().flat_map(|s| children(s, "definedName")) {
        let name = attr(d, "name").unwrap_or("");
        p.add(577, Body::new().text(name));
        let f = far_place(attr(d, "refersTo").unwrap_or(""), &l.sheets);
        p.add(585, Body::new().u32(f.0.len() as u32).bytes(&f.0));
        p.add(586, Body::new().u16(0).u32(0).u8(0));
        p.mark(587);
        l.names.push(name.to_string());
    }
    for d in child(book, "sheetDataSet").into_iter().flat_map(|s| children(s, "sheetData")) {
        p.add(363, Body::new().u32(int(d, "sheetId", 0)).u8(0));
        for row in children(d, "row") {
            p.add(366, Body::new().u32(int(row, "r", 1) - 1));
            for c in children(row, "cell") {
                let Some((_, col)) = attr(c, "r").and_then(parse_cell) else { continue };
                let v = text(child(c, "v"));
                let b = Body::new().u32(col);
                match attr(c, "t").unwrap_or("n") {
                    "b" => p.add(369, b.u8((v == "1") as u8)),
                    "e" => p.add(370, b.u8(code(v))),
                    "str" | "s" => p.add(371, b.text(v)),
                    _ => p.add(368, b.f64(v.trim().parse().unwrap_or(0.0))),
                }
            }
        }
        p.mark(364);
    }
    p.mark(588);
    (l, p.0)
}

// ───────────────────────── the package

/// The parts this format holds as records: the end of the content type of the XML part, and the type here.
const KINDS: [(&str, &str); 7] = [
    ("spreadsheetml.sheet.main+xml", CT_BOOK),
    ("spreadsheetml.worksheet+xml", "application/vnd.ms-excel.worksheet"),
    ("spreadsheetml.styles+xml", "application/vnd.ms-excel.styles"),
    ("spreadsheetml.sharedStrings+xml", "application/vnd.ms-excel.sharedStrings"),
    ("spreadsheetml.comments+xml", "application/vnd.ms-excel.comments"),
    ("spreadsheetml.table+xml", "application/vnd.ms-excel.table"),
    ("spreadsheetml.externalLink+xml", "application/vnd.ms-excel.externalLink"),
];

/// Parts that stay in the .xlsx package only.
fn left_out(part: &str) -> bool {
    ["pivot", "slicer", "timeline", "connections", "queryTable", "metadata", "richData", "calcChain"].iter().any(|k| part.strip_prefix("xl/").is_some_and(|p| p.starts_with(k)))
}

struct Package {
    zip: ZipIn,
    /// part → content type
    types: BTreeMap<String, String>,
    defaults: Vec<(String, String)>,
}

struct Rel {
    id: String,
    kind: String,
    target: String,
    external: bool,
}

impl Package {
    fn open(bytes: &[u8]) -> Result<Package, String> {
        let mut zip = ZipIn::open(bytes)?;
        let t = zip.text("[Content_Types].xml").ok_or("no content types")?;
        let xml = parse_xml(&t)?;
        let root = xml.root_element();
        let types = children(root, "Override").filter_map(|n| Some((attr(n, "PartName")?.trim_start_matches('/').to_string(), attr(n, "ContentType")?.to_string()))).collect();
        let defaults = children(root, "Default").filter_map(|n| Some((attr(n, "Extension")?.to_string(), attr(n, "ContentType")?.to_string()))).collect();
        Ok(Package { zip, types, defaults })
    }
    fn kind(&self, part: &str) -> Option<&'static str> {
        let t = self.types.get(part)?;
        KINDS.iter().find(|k| t.ends_with(k.0)).map(|k| k.1)
    }
    fn rels(&mut self, part: &str) -> Vec<Rel> {
        let (dir, file) = part.rsplit_once('/').unwrap_or(("", part));
        let path = if dir.is_empty() { format!("_rels/{file}.rels") } else { format!("{dir}/_rels/{file}.rels") };
        let Some(t) = self.zip.text(&path) else { return Vec::new() };
        let Ok(xml) = parse_xml(&t) else { return Vec::new() };
        children(xml.root_element(), "Relationship")
            .filter_map(|n| {
                let external = attr(n, "TargetMode") == Some("External");
                let t = attr(n, "Target")?;
                Some(Rel { id: attr(n, "Id")?.into(), kind: attr(n, "Type")?.into(), target: if external { t.into() } else { resolve_path(dir, t) }, external })
            })
            .collect()
    }
}

fn bin(part: &str) -> String {
    format!("{}.bin", part.strip_suffix(".xml").unwrap_or(part))
}

/// A drawing without the frames of filter buttons and time lines.
fn plain_drawing(t: &str) -> Option<String> {
    let xml = parse_xml(t).ok()?;
    let cut: Vec<_> = xml
        .root_element()
        .children()
        .filter(|n| n.is_element() && n.descendants().any(|d| matches!(d.tag_name().name(), "slicer" | "timeslicer")))
        .map(|n| n.range())
        .collect();
    if cut.is_empty() {
        return None;
    }
    let mut out = t.to_string();
    for r in cut.into_iter().rev() {
        out.replace_range(r, "");
    }
    Some(out)
}

/// The binary workbook a package is the same as.
pub fn from_package(xlsx: &[u8]) -> Result<Vec<u8>, String> {
    let mut pkg = Package::open(xlsx)?;
    let main = pkg.rels("").into_iter().find(|r| r.kind.ends_with("/officeDocument")).map(|r| r.target).ok_or("no workbook")?;
    let book_text = pkg.zip.text(&main).ok_or("no workbook")?;
    let book_xml = parse_xml(&book_text)?;
    let root = book_xml.root_element();
    let rels = pkg.rels(&main);
    let target = |id: &str| rels.iter().find(|r| r.id == id).map(|r| r.target.clone());
    let mut w = Writer { book: Book::default(), lossy: false };
    let mut made: BTreeMap<String, Vec<u8>> = BTreeMap::new();

    for (i, r) in child(root, "externalReferences").into_iter().flat_map(|e| children(e, "externalReference")).enumerate() {
        let Some(part) = target(rel(r)) else { continue };
        let t = pkg.zip.text(&part).unwrap_or_default();
        let (l, b) = parse_xml(&t).map_or_else(|_| (Linked::default(), Vec::new()), |x| link(x.root_element()));
        w.book.links.push(l);
        w.book.sources.push(Source::Link(i + 1));
        made.insert(bin(&part), b);
    }
    w.book.sources.push(Source::Own);
    let mut sheets: Vec<String> = Vec::new();
    for s in child(root, "sheets").into_iter().flat_map(|s| children(s, "sheet")) {
        w.book.sheets.push(attr(s, "name").unwrap_or("").to_string());
        sheets.push(target(rel(s)).unwrap_or_default());
    }
    let names: Vec<Node> = child(root, "definedNames").into_iter().flat_map(|s| children(s, "definedName")).collect();
    for d in &names {
        let n = attr(*d, "name").unwrap_or("");
        w.book.names.push(DefName { name: n.strip_prefix("_xlnm.").unwrap_or(n).to_string(), scope: attr(*d, "localSheetId").and_then(|v| v.parse().ok()) });
    }
    let mut tables: Vec<(u32, String, String)> = Vec::new();
    let mut notes: Vec<String> = Vec::new();
    for (i, s) in sheets.iter().enumerate() {
        for r in pkg.rels(s) {
            if r.kind.ends_with("/table") {
                let t = pkg.zip.text(&r.target).unwrap_or_default();
                if let Ok(x) = parse_xml(&t) {
                    let n = x.root_element();
                    let columns = child(n, "tableColumns").into_iter().flat_map(|c| children(c, "tableColumn")).map(|c| attr(c, "name").unwrap_or("").to_string()).collect();
                    w.book.tables.push(TableInfo { id: int(n, "id", 1), name: attr(n, "displayName").unwrap_or("").into(), columns, sheet: i as u32 });
                }
                tables.push((i as u32, r.target, t));
            } else if r.kind.ends_with("/comments") {
                notes.push(r.target);
            }
        }
    }

    // Texts with looks of their own add fonts, so the looks go last.
    let mut fonts = Fonts { list: Vec::new(), map: HashMap::new() };
    let style_part = rels.iter().find(|r| r.kind.ends_with("/styles")).map(|r| r.target.clone());
    let style_text = style_part.as_ref().and_then(|p| pkg.zip.text(p)).unwrap_or_else(|| "<styleSheet/>".into());
    let style_xml = parse_xml(&style_text)?;
    for f in child(style_xml.root_element(), "fonts").into_iter().flat_map(|f| children(f, "font")) {
        // (Cells name fonts by their place: equal ones keep theirs.)
        let b = font(f);
        fonts.map.entry(b.0.clone()).or_insert(fonts.list.len());
        fonts.list.push(b.0);
    }
    if let Some(r) = rels.iter().find(|r| r.kind.ends_with("/sharedStrings")) {
        let t = pkg.zip.text(&r.target).unwrap_or_default();
        made.insert(bin(&r.target), strings(parse_xml(&t)?.root_element(), &mut fonts));
    }
    for part in notes {
        let t = pkg.zip.text(&part).unwrap_or_default();
        made.insert(bin(&part), comments(parse_xml(&t)?.root_element(), &mut fonts));
    }
    for (i, part) in sheets.iter().enumerate() {
        let t = pkg.zip.text(part).unwrap_or_default();
        made.insert(bin(part), w.sheet(parse_xml(&t)?.root_element(), i as u32));
    }
    for (i, part, t) in &tables {
        made.insert(bin(part), w.table(parse_xml(t)?.root_element(), *i));
    }
    if let Some(p) = style_part {
        made.insert(bin(&p), styles(style_xml.root_element(), &fonts));
    }
    made.insert(bin(&main), w.workbook(root, &names));

    // Everything else goes along as it is.
    let mut parts = made;
    let all = pkg.zip.names();
    let gone: HashSet<&String> = all.iter().filter(|p| left_out(p)).collect();
    w.lossy |= !gone.is_empty();
    let mut types: BTreeMap<String, String> = BTreeMap::new();
    for name in &all {
        if name.ends_with('/') || name == "[Content_Types].xml" || gone.contains(name) {
            continue;
        }
        if let Some(t) = pkg.kind(name) {
            types.insert(bin(name), t.to_string());
            continue;
        }
        if let Some(owner) = name.strip_suffix(".rels").map(|n| n.replacen("_rels/", "", 1)) {
            if gone.contains(&owner) {
                continue;
            }
            let list = pkg.rels(&owner);
            let (dir, _) = owner.rsplit_once('/').unwrap_or(("", ""));
            let mut x = format!("{HEAD}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
            for r in list.iter().filter(|r| r.external || !gone.contains(&r.target)) {
                let to = if r.external {
                    r.target.clone()
                } else {
                    let t = if pkg.kind(&r.target).is_some() { bin(&r.target) } else { r.target.clone() };
                    relative(dir, &t)
                };
                let _ = write!(x, "<Relationship Id=\"{}\" Type=\"{}\" Target=\"{}\"{}/>", xml_escape(&r.id), xml_escape(&r.kind), xml_escape(&to), if r.external { " TargetMode=\"External\"" } else { "" });
            }
            x.push_str("</Relationships>");
            let new = if pkg.kind(&owner).is_some() { bin(&owner) } else { owner };
            let (d, f) = new.rsplit_once('/').unwrap_or(("", &new));
            parts.insert(if d.is_empty() { format!("_rels/{f}.rels") } else { format!("{d}/_rels/{f}.rels") }, x.into_bytes());
            continue;
        }
        let Some(mut data) = pkg.zip.bytes(name) else { continue };
        if name.starts_with("xl/drawings/") && name.ends_with(".xml") {
            if let Some(x) = plain_drawing(&String::from_utf8_lossy(&data)) {
                data = x.into_bytes();
            }
        }
        if let Some(t) = pkg.types.get(name) {
            types.insert(name.clone(), t.clone());
        }
        parts.insert(name.clone(), data);
    }
    if w.lossy {
        let counted: BTreeMap<String, Vec<u8>> = parts.iter().filter(|p| super::counts(p.0)).map(|(k, v)| (k.clone(), v.clone())).collect();
        let name = format!("myomnidocs/more-{}.xlsx", checksum(&counted));
        types.insert(name.clone(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet".into());
        parts.insert(name, xlsx.to_vec());
    }
    let mut ct = format!("{HEAD}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">");
    for (e, t) in &pkg.defaults {
        let _ = write!(ct, "<Default Extension=\"{}\" ContentType=\"{}\"/>", xml_escape(e), xml_escape(t));
    }
    for (p, t) in &types {
        let _ = write!(ct, "<Override PartName=\"/{}\" ContentType=\"{}\"/>", xml_escape(p), xml_escape(t));
    }
    ct.push_str("</Types>");
    let mut out = ZipOut::new();
    out.add_text("[Content_Types].xml", &ct)?;
    for (p, d) in &parts {
        // (A package inside is packed already.)
        out.add(p, d, p.starts_with("myomnidocs/"))?;
    }
    out.finish()
}

/// The way from a folder to a part.
fn relative(dir: &str, part: &str) -> String {
    if dir.is_empty() {
        return part.to_string();
    }
    match part.strip_prefix(dir).and_then(|p| p.strip_prefix('/')) {
        Some(p) => p.to_string(),
        None => format!("/{part}"),
    }
}
