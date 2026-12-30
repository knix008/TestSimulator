//! Reads the older XML form of the format (HWPML, .hml).
use super::Build;
use crate::edit::table::new_cell;
use crate::model::*;
use roxmltree::Node;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::Read;

fn at<'a>(n: Node<'a, '_>, k: &str) -> &'a str {
    n.attribute(k).unwrap_or("")
}
fn int(n: Node, k: &str) -> i32 {
    at(n, k).trim().parse::<i64>().unwrap_or(0) as i32
}
fn yes(n: Node, k: &str) -> bool {
    at(n, k) == "true"
}
fn kid<'a, 'b>(n: Node<'a, 'b>, k: &str) -> Option<Node<'a, 'b>> {
    n.children().find(|c| c.tag_name().name() == k)
}
fn all<'a, 'b: 'a>(n: Node<'a, 'b>, k: &'a str) -> impl Iterator<Item = Node<'a, 'b>> + 'a {
    n.children().filter(move |c| c.tag_name().name() == k)
}
/// Colours are numbers, blue in front; the largest number is none.
fn color(n: Node, k: &str) -> Option<Value> {
    let c = at(n, k).trim().parse::<u32>().ok().filter(|c| *c <= 0xFF_FFFF)?;
    Some(json!(format!("#{:02x}{:02x}{:02x}", c & 255, c >> 8 & 255, c >> 16)))
}
fn line(n: Option<Node>) -> Value {
    let Some(n) = n.filter(|n| at(*n, "Type") != "None" && !at(*n, "Type").is_empty()) else { return json!({ "kind": "none" }) };
    let kind = match at(n, "Type") {
        "Dash" => "dash", "Dot" => "dot", "DashDot" => "dashdot", "DashDotDot" => "dashdotdot", "LongDash" => "longdash", "CircleDot" => "circle", "DoubleSlim" => "double", "SlimThick" => "thinthick", "ThickSlim" => "thickthin", "SlimThickSlim" => "triple", _ => "solid",
    };
    json!({ "kind": kind, "width": at(n, "Width").trim_end_matches("mm").trim().parse::<f64>().unwrap_or(0.12), "color": color(n, "Color").unwrap_or(json!("#000000")) })
}

struct Hml {
    b: Build,
    /// Looks by their numbers in the file.
    chars: HashMap<i32, u32>,
    paras: HashMap<i32, u16>,
    borders: HashMap<i32, u16>,
    styles: HashMap<i32, u8>,
    bins: HashMap<i32, Vec<u8>>,
}

pub fn read(s: &str) -> Result<Document, String> {
    let options = roxmltree::ParsingOptions { allow_dtd: true, ..Default::default() };
    let x = roxmltree::Document::parse_with_options(s.trim_start_matches('\u{FEFF}'), options).map_err(|e| format!("the document is damaged: {e}"))?;
    let root = x.root_element();
    if root.tag_name().name() != "HWPML" { return Err("not a document of this format".into()) }
    let mut r = Hml { b: Build::new(), chars: HashMap::new(), paras: HashMap::new(), borders: HashMap::new(), styles: HashMap::new(), bins: HashMap::new() };
    r.store(root);
    if let Some(h) = kid(root, "HEAD") { r.head(h) }
    for (i, sec) in kid(root, "BODY").ok_or("the document has no text")?.children().filter(|n| n.tag_name().name() == "SECTION").enumerate() {
        for (k, p) in all(sec, "P").enumerate() { r.para(p, i > 0 && k == 0) }
    }
    Ok(r.b.done())
}

impl Hml {
    /// Pictures are kept as text at the end; the list at the beginning says which number means which.
    fn store(&mut self, root: Node) {
        use base64::Engine;
        let mut data = HashMap::new();
        for n in root.descendants().filter(|n| n.tag_name().name() == "BINDATA") {
            let t: String = n.text().unwrap_or("").chars().filter(|c| !c.is_whitespace()).collect();
            let Ok(d) = base64::engine::general_purpose::STANDARD.decode(t) else { continue };
            let mut out = vec![];
            let ok = yes(n, "Compress") && flate2::read::DeflateDecoder::new(&d[..]).take(1 << 28).read_to_end(&mut out).is_ok() && !out.is_empty();
            data.insert(int(n, "Id"), if ok { out } else { d });
        }
        for (i, n) in root.descendants().filter(|n| n.tag_name().name() == "BINITEM").enumerate() {
            if let Some(d) = data.get(&int(n, "BinData")) { self.bins.insert(i as i32 + 1, d.clone()); }
        }
        if self.bins.is_empty() { self.bins = data }
    }
    fn head(&mut self, h: Node) {
        if let Some(d) = kid(h, "DOCSUMMARY") {
            let g = |k: &str| kid(d, k).and_then(|n| n.text()).unwrap_or("").trim().to_string();
            self.b.doc.meta = Meta { title: g("TITLE"), subject: g("SUBJECT"), author: g("AUTHOR"), keywords: g("KEYWORDS"), comments: g("COMMENTS"), ..Default::default() };
        }
        let Some(m) = kid(h, "MAPPINGTABLE") else { return };
        let list = |k: &str, item: &'static str| -> Vec<Node> { kid(m, k).map(|l| l.children().filter(|n| n.tag_name().name() == item).collect()).unwrap_or_default() };
        let mut fonts: HashMap<(String, i32), String> = HashMap::new();
        for f in list("FACENAMELIST", "FONTFACE") {
            for x in all(f, "FONT") { fonts.insert((at(f, "Lang").into(), int(x, "Id")), at(x, "Name").into()); }
        }
        for b in list("BORDERFILLLIST", "BORDERFILL") {
            let mut v = Map::new();
            for (k, n) in [("left", "LEFTBORDER"), ("right", "RIGHTBORDER"), ("top", "TOPBORDER"), ("bottom", "BOTTOMBORDER")] { v.insert(k.into(), line(kid(b, n))); }
            if let Some(c) = b.descendants().find(|n| n.tag_name().name() == "WINDOWBRUSH").and_then(|w| color(w, "FaceColor")) { v.insert("fill".into(), json!({ "color": c })); }
            let id = self.b.border(&Value::Object(v));
            self.borders.insert(int(b, "Id"), id);
        }
        for c in list("CHARSHAPELIST", "CHARSHAPE") {
            let mut v = Map::new();
            v.insert("size".into(), json!(int(c, "Height").max(100) as f64 / 100.0));
            if let Some(f) = kid(c, "FONTID") {
                let own: Map<String, Value> = ["Hangul", "Latin", "Hanja", "Japanese", "Other", "Symbol", "User"].iter().filter_map(|l| Some((l.to_lowercase(), json!(fonts.get(&(l.to_string(), int(f, l)))?)))).collect();
                v.insert("fonts".into(), Value::Object(own));
            }
            if let Some(x) = color(c, "TextColor") { v.insert("color".into(), x); }
            if let Some(x) = color(c, "ShadeColor").filter(|x| x != "#ffffff") { v.insert("shade".into(), x); }
            for (tag, k) in [("BOLD", "bold"), ("ITALIC", "italic"), ("EMBOSS", "emboss"), ("ENGRAVE", "engrave"), ("SUPERSCRIPT", "super"), ("SUBSCRIPT", "sub")] { if kid(c, tag).is_some() { v.insert(k.into(), json!(true)); } }
            if let Some(u) = kid(c, "UNDERLINE").filter(|u| at(*u, "Type") != "None") { v.insert("underline".into(), json!(if at(u, "Type") == "Top" { "top" } else { "bottom" })); if let Some(x) = color(u, "Color") { v.insert("underline_color".into(), x); } }
            if kid(c, "STRIKEOUT").is_some_and(|s| at(s, "Type") != "None") { v.insert("strike".into(), json!(true)); }
            for (tag, k) in [("RATIO", "ratio"), ("CHARSPACING", "spacing"), ("RELSIZE", "rel_size"), ("CHAROFFSET", "offset")] { if let Some(x) = kid(c, tag) { v.insert(k.into(), json!(int(x, "Hangul"))); } }
            let n = self.b.cs(0, &Value::Object(v));
            self.chars.insert(int(c, "Id"), n);
        }
        for p in list("PARASHAPELIST", "PARASHAPE") {
            let mut s = ParaShape::default();
            s.set_align(match at(p, "Align") { "Left" => 1, "Right" => 2, "Center" => 3, "Distribute" => 4, "DistributeSpace" => 5, _ => 0 });
            s.set_keep_next(yes(p, "KeepWithNext") as u32);
            s.set_keep_lines(yes(p, "KeepLines") as u32);
            s.set_page_before(yes(p, "PageBreakBefore") as u32);
            s.set_widow(yes(p, "WidowOrphan") as u32);
            s.set_level(int(p, "Level").clamp(0, 6) as u32);
            if at(p, "HeadingType") == "Outline" { s.set_head(1) }
            if let Some(m) = kid(p, "PARAMARGIN") {
                (s.indent, s.left, s.right, s.before, s.after) = (int(m, "Indent"), int(m, "Left"), int(m, "Right"), int(m, "Prev"), int(m, "Next"));
                s.set_spacing_kind(match at(m, "LineSpacingType") { "Fixed" => 1, "BetweenLines" => 2, "AtLeast" => 3, _ => 0 });
                s.spacing = int(m, "LineSpacing").max(1);
            }
            if let Some(b) = kid(p, "PARABORDER") { s.border = self.borders.get(&int(b, "BorderFill")).copied().unwrap_or(0) }
            let n = self.b.doc.ps_id(s);
            self.paras.insert(int(p, "Id"), n);
        }
        for s in list("STYLELIST", "STYLE") {
            let (cs, ps) = (self.chars.get(&int(s, "CharShape")).copied().unwrap_or(0), self.paras.get(&int(s, "ParaShape")).copied().unwrap_or(0));
            let l = &mut self.b.doc.info_mut().styles;
            let n = match l.iter().position(|x| x.name == at(s, "Name")) {
                Some(n) => { (l[n].cs, l[n].ps) = (cs as u16, ps); n }
                None if l.len() < 250 => { l.push(Style { name: at(s, "Name").into(), name_en: at(s, "EngName").into(), kind: (at(s, "Type") == "Char") as u8, next: l.len() as u8, lang: 1042, ps, cs: cs as u16 }); l.len() - 1 }
                None => 0,
            };
            self.styles.insert(int(s, "Id"), n as u8);
        }
    }
    fn para(&mut self, p: Node, page: bool) {
        self.b.close();
        self.b.open(0, &Value::Null);
        let (ps, style) = (self.paras.get(&int(p, "ParaShape")).copied(), self.styles.get(&int(p, "Style")).copied().unwrap_or(0));
        let q = self.b.para();
        if let Some(n) = ps { q.ps = n }
        q.style = style;
        q.brk = ((page || yes(p, "PageBreak")) as u8) << 2 | (yes(p, "ColumnBreak") as u8) << 3;
        for t in all(p, "TEXT") {
            let cs = self.chars.get(&int(t, "CharShape")).copied().unwrap_or(0);
            self.b.para().end_cs = cs;
            for k in t.children().filter(|k| k.is_element()) { self.piece(k, cs) }
        }
        self.b.close();
    }
    fn list(&mut self, n: Node) -> Vec<std::sync::Arc<Para>> {
        self.b.enter();
        if let Some(l) = n.descendants().find(|k| k.tag_name().name() == "PARALIST") { for p in all(l, "P") { self.para(p, false) } }
        self.b.leave()
    }
    fn piece(&mut self, n: Node, cs: u32) {
        match n.tag_name().name() {
            "CHAR" => for c in n.children() {
                let one = match c.tag_name().name() {
                    "TAB" => TAB, "LINEBREAK" => LINE, "HYPEN" | "HYPHEN" => HYPHEN, "NBSPACE" => NBSP, "FWSPACE" => FWSP,
                    _ => { if c.is_text() { self.b.para().push_str(&c.text().unwrap_or("").replace(['\r', '\n'], ""), cs) } continue }
                };
                self.b.para().text.push(Unit { c: one, cs });
            },
            "SECDEF" => if let Some(p) = kid(n, "PAGEDEF") {
                // The first section's paper holds for all.
                if self.b.doc.sections[0].def.page != PageDef::default() { return }
                let mut d = PageDef { w: int(p, "Width"), h: int(p, "Height"), attr: (at(p, "Landscape") == "1" || yes(p, "Landscape")) as u32, ..Default::default() };
                if let Some(m) = kid(p, "PAGEMARGIN") { (d.left, d.right, d.top, d.bottom, d.header, d.footer, d.gutter) = (int(m, "Left"), int(m, "Right"), int(m, "Top"), int(m, "Bottom"), int(m, "Header"), int(m, "Footer"), int(m, "Gutter")) }
                if d.w < 1000 || d.h < 1000 { return }
                self.b.width = (d.size().0 - d.left - d.right - d.gutter).max(1000);
                self.b.doc.sections[0].def.page = d;
            },
            "TABLE" => self.table(n),
            "PICTURE" => {
                let size = n.descendants().find(|k| k.tag_name().name() == "SIZE");
                let bin = n.descendants().find(|k| k.tag_name().name() == "IMAGE").map_or(0, |i| int(i, "BinItem"));
                let of = |k: &str| size.map(|s| int(s, k)).filter(|v| *v > 0);
                if let Some(d) = self.bins.get(&bin).cloned() { self.b.picture(d, of("Width"), of("Height"), "") }
            }
            "EQUATION" => if let Some(s) = kid(n, "SCRIPT").and_then(|s| s.text()) { self.b.equation(s) },
            "FOOTNOTE" | "ENDNOTE" => { let l = self.list(n); self.b.ctrl(Ctrl::Note { end: n.tag_name().name() == "ENDNOTE", num: 0, paras: l }) }
            "HEADER" | "FOOTER" => {
                let on = match at(n, "ApplyPageType") { "Even" => 1, "Odd" => 2, _ => 0 };
                let l = self.list(n);
                self.b.ctrl(Ctrl::Header { foot: n.tag_name().name() == "FOOTER", apply: on, paras: l });
            }
            "AUTONUM" => {
                let kind = match at(n, "NumberType") { "Footnote" => 1, "Endnote" => 2, "Figure" => 3, "Table" => 4, "Equation" => 5, "TotalPage" => 6, _ => 0 };
                let after = kid(n, "AUTONUMFORMAT").and_then(|f| at(f, "SuffixChar").chars().next()).map_or(0, |c| c as u16);
                self.b.ctrl(Ctrl::AutoNum { kind, fmt: 0, sup: false, num: 0, before: 0, after });
            }
            // The words of a drawing are kept, in the text.
            "RECTANGLE" | "ELLIPSE" | "POLYGON" | "CURVE" | "ARC" | "CONTAINER" => for l in n.descendants().filter(|k| k.tag_name().name() == "DRAWTEXT") {
                for q in self.list(l) { let t = q.plain(); if !t.is_empty() { self.b.para().push_str(&format!("{t} "), cs) } }
            },
            _ => {}
        }
    }
    fn table(&mut self, n: Node) {
        let mut cells = vec![];
        let mut cols: HashMap<u16, i32> = HashMap::new();
        for c in all(n, "ROW").flat_map(|r| r.children().filter(|c| c.tag_name().name() == "CELL").collect::<Vec<_>>()) {
            let border = self.borders.get(&int(c, "BorderFill")).copied().unwrap_or(1);
            let mut x = new_cell(int(c, "RowAddr") as u16, int(c, "ColAddr") as u16, int(c, "Width"), int(c, "Height"), border, 0, 0);
            (x.rs, x.cs) = (int(c, "RowSpan").clamp(1, 1000) as u16, int(c, "ColSpan").clamp(1, 63) as u16);
            if x.col > 200 || x.row > 20000 { continue }
            if x.cs == 1 { cols.insert(x.col, x.w); }
            x.set_valign(kid(c, "PARALIST").map_or(1, |l| match at(l, "VertAlign") { "Top" => 0, "Bottom" => 2, _ => 1 }));
            x.paras = self.list(c);
            cells.push(x);
        }
        let k = cells.iter().map(|c: &Cell| c.col + c.cs).max().unwrap_or(0);
        let widths: Vec<i32> = (0..k).map(|i| cols.get(&i).copied().unwrap_or(0)).collect();
        let w = n.descendants().find(|k| k.tag_name().name() == "SIZE").map_or(self.b.width, |s| int(s, "Width"));
        let (ps, style) = { let p = self.b.para(); (p.ps, p.style) };
        self.b.table(cells, widths, if w > 0 { w } else { self.b.width });
        // What follows the table in the same paragraph looks as before.
        self.b.open(0, &Value::Null);
        let q = self.b.para();
        (q.ps, q.style) = (ps, style);
    }
}
