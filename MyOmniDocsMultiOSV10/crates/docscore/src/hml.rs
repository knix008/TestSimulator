//! HWPML (.hml): the XML form of the HWP document of the 2000s, before HWPX. One file: `HEAD` with the
//! summary, the fonts, character shapes, paragraph shapes, border fills and styles; `BODY` with the
//! sections and their paragraphs (`P` → `TEXT` runs → `CHAR` letters), tables, pictures, notes, headers
//! and footers; `TAIL` with the pictures' data (base64). Read into the model and written from it.

use crate::model::*;
use crate::util::{self, attr, xml_escape};
use base64::Engine;
use roxmltree::Node;
use std::collections::HashMap;
use std::io::Read;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;
const LANGS: [&str; 7] = ["Hangul", "Latin", "Hanja", "Japanese", "Other", "Symbol", "User"];
/// Points ↔ HWPUNIT (1/7200 inch).
const UNIT: f32 = 100.0;

pub fn is_hml(bytes: &[u8]) -> bool {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(1024)]).to_string();
    head.contains("<HWPML")
}

/// A colour as HWPML writes it (a COLORREF number, blue in the high byte) or #rrggbb.
fn color_of(v: Option<&str>) -> String {
    let Some(v) = v.map(str::trim) else { return String::new() };
    if v.starts_with('#') {
        return util::normalize_color(v);
    }
    match v.parse::<u32>() {
        Ok(n) if n <= 0xFF_FFFF => format!("#{:02x}{:02x}{:02x}", n & 0xFF, (n >> 8) & 0xFF, (n >> 16) & 0xFF),
        _ => String::new(),
    }
}
fn colorref(c: &str) -> u32 {
    util::rgb(c).map_or(0, |(r, g, b)| u32::from(r) | u32::from(g) << 8 | u32::from(b) << 16)
}
fn num(n: Node, name: &str) -> f32 {
    attr(n, name).and_then(|v| v.parse::<f32>().ok()).unwrap_or(0.0)
}
fn kid<'a, 'i>(n: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    n.children().find(|c| c.tag_name().name() == name)
}

// ───────────────────────── reading

#[derive(Default, Clone)]
struct Shape {
    marks: Marks,
}
#[derive(Default, Clone)]
struct ParaShape {
    align: String,
    left: f32,
    right: f32,
    first: f32,
    before: f32,
    after: f32,
    line: Option<f32>,
    heading: u8,
}

struct Reader {
    chars: HashMap<String, Shape>,
    paras: HashMap<String, ParaShape>,
    styles: HashMap<String, String>,
    pictures: HashMap<String, String>,
    doc: Document,
}

impl Reader {
    fn paragraph(&mut self, p: Node, out: &mut Vec<Block>) {
        let ps = attr(p, "ParaShape").and_then(|i| self.paras.get(i)).cloned().unwrap_or_default();
        let mut para = Paragraph {
            style: attr(p, "Style").and_then(|s| self.styles.get(s)).cloned().unwrap_or_else(|| "p".into()),
            align: ps.align.clone(),
            indent_left: ps.left,
            indent_right: ps.right,
            indent_first: ps.first,
            space_before: (ps.before > 0.0).then_some(ps.before),
            space_after: (ps.after > 0.0).then_some(ps.after),
            line_height: ps.line,
            page_break_before: attr(p, "PageBreak") == Some("true"),
            ..Default::default()
        };
        if para.style == "p" && (1..=6).contains(&ps.heading) {
            para.style = format!("h{}", ps.heading);
        }
        let mut after: Vec<Block> = Vec::new();
        for text in p.children().filter(|c| c.tag_name().name() == "TEXT") {
            let marks = attr(text, "CharShape").and_then(|i| self.chars.get(i)).map(|s| s.marks.clone()).unwrap_or_default();
            for c in text.children().filter(|c| c.is_element()) {
                match c.tag_name().name() {
                    "CHAR" => {
                        for piece in c.children() {
                            if piece.is_text() {
                                let t = piece.text().unwrap_or("");
                                if !t.is_empty() {
                                    para.inlines.push(Inline::Text(TextRun { text: t.to_string(), marks: marks.clone() }));
                                }
                            } else {
                                self.special(piece, &mut para.inlines);
                            }
                        }
                    }
                    "TABLE" => after.push(self.table(c)),
                    "PICTURE" => {
                        if let Some(img) = self.picture(c) {
                            para.inlines.push(Inline::Image(img));
                        }
                    }
                    "FOOTNOTE" | "ENDNOTE" => {
                        let endnote = c.tag_name().name() == "ENDNOTE";
                        let blocks = self.list(c);
                        let list = if endnote { &mut self.doc.endnotes } else { &mut self.doc.footnotes };
                        let id = format!("{}{}", if endnote { "e" } else { "f" }, list.len() + 1);
                        list.push(Note { id: id.clone(), blocks });
                        para.inlines.push(Inline::Note { id, endnote });
                    }
                    "HEADER" | "FOOTER" => {
                        let blocks = self.list(c);
                        let head = c.tag_name().name() == "HEADER";
                        match (head, attr(c, "ApplyPageType").unwrap_or("Both")) {
                            (true, "Even") => (self.doc.even_header = blocks, self.doc.different_odd_even = true).1,
                            (false, "Even") => (self.doc.even_footer = blocks, self.doc.different_odd_even = true).1,
                            (true, _) => self.doc.header = blocks,
                            (false, _) => self.doc.footer = blocks,
                        }
                    }
                    "SECDEF" => self.page(c),
                    other => {
                        let _ = other;
                        self.special(c, &mut para.inlines);
                    }
                }
            }
        }
        out.push(Block::Paragraph(para));
        out.extend(after);
    }

    fn special(&self, n: Node, inlines: &mut Vec<Inline>) {
        match n.tag_name().name() {
            "TAB" => inlines.push(Inline::Tab),
            "LINEBREAK" => inlines.push(Inline::Break),
            "AUTONUM" if attr(n, "NumberType") == Some("Page") => inlines.push(Inline::Field { field: "page".into() }),
            "AUTONUM" if attr(n, "NumberType") == Some("TotalPage") => inlines.push(Inline::Field { field: "pages".into() }),
            _ => {}
        }
    }

    fn list(&mut self, n: Node) -> Vec<Block> {
        let mut out = Vec::new();
        if let Some(list) = n.descendants().find(|d| d.tag_name().name() == "PARALIST") {
            for p in list.children().filter(|c| c.tag_name().name() == "P") {
                self.paragraph(p, &mut out);
            }
        }
        out
    }

    fn page(&mut self, sec: Node) {
        if let Some(def) = sec.descendants().find(|d| d.tag_name().name() == "PAGEDEF") {
            let mm = |v: f32| (v / 7200.0 * 25.4 * 10.0).round() / 10.0;
            let (w, h) = (mm(num(def, "Width")), mm(num(def, "Height")));
            if w > 0.0 && h > 0.0 {
                let landscape = attr(def, "Landscape").is_some_and(|v| v == "1" || v == "true" || v == "Wide");
                (self.doc.page.width, self.doc.page.height) = if landscape { (w.max(h), w.min(h)) } else { (w, h) };
            }
            if let Some(m) = kid(def, "PAGEMARGIN") {
                self.doc.page.margin_left = mm(num(m, "Left"));
                self.doc.page.margin_right = mm(num(m, "Right"));
                self.doc.page.margin_top = mm(num(m, "Top") + num(m, "Header"));
                self.doc.page.margin_bottom = mm(num(m, "Bottom") + num(m, "Footer"));
                self.doc.page.header_distance = mm(num(m, "Top"));
                self.doc.page.footer_distance = mm(num(m, "Bottom"));
            }
        }
    }

    fn table(&mut self, t: Node) -> Block {
        let mut rows = Vec::new();
        let mut widths: Vec<f32> = Vec::new();
        for row in t.children().filter(|c| c.tag_name().name() == "ROW") {
            let mut cells = Vec::new();
            let mut height: f32 = 0.0;
            for cell in row.children().filter(|c| c.tag_name().name() == "CELL") {
                let col = num(cell, "ColAddr") as usize;
                let span = (num(cell, "ColSpan") as u32).max(1);
                let w = num(cell, "Width") / UNIT;
                if span == 1 && w > 0.0 {
                    if widths.len() <= col {
                        widths.resize(col + 1, 0.0);
                    }
                    if widths[col] == 0.0 {
                        widths[col] = w;
                    }
                }
                height = height.max(num(cell, "Height") / UNIT);
                let valign = cell.descendants().find(|d| d.tag_name().name() == "PARALIST").and_then(|l| attr(l, "VertAlign")).map(|v| match v { "Center" => "middle", "Bottom" => "bottom", _ => "" }).unwrap_or("").to_string();
                let mut blocks = self.list(cell);
                if blocks.is_empty() {
                    blocks.push(Block::Paragraph(Paragraph { style: "p".into(), ..Default::default() }));
                }
                cells.push(Cell { blocks, colspan: span, rowspan: (num(cell, "RowSpan") as u32).max(1), valign, ..Default::default() });
            }
            rows.push(Row { cells, height: (height * 100.0).round() / 100.0 });
        }
        Block::Table(Table { rows, widths: if widths.iter().all(|w| *w > 0.0) { widths } else { Vec::new() }, borders: "grid".into(), header_rows: u32::from(attr(t, "RepeatHeader") == Some("true") && false), ..Default::default() })
    }

    fn picture(&self, p: Node) -> Option<Image> {
        let item = p.descendants().find(|d| d.tag_name().name() == "IMAGE").and_then(|i| attr(i, "BinItem"))?;
        let src = self.pictures.get(item)?.clone();
        let size = p.descendants().find(|d| d.tag_name().name() == "SIZE");
        Some(Image { src, width: size.map_or(0.0, |s| num(s, "Width") / UNIT), height: size.map_or(0.0, |s| num(s, "Height") / UNIT), ..Default::default() })
    }
}

pub fn read(bytes: &[u8]) -> util::Result<Document> {
    let text = util::decode_text(bytes);
    let xml = util::parse_xml(&text)?;
    let root = xml.root_element();
    if root.tag_name().name() != "HWPML" {
        return Err("not an HWPML document".into());
    }
    let mut r = Reader { chars: HashMap::new(), paras: HashMap::new(), styles: HashMap::new(), pictures: HashMap::new(), doc: Document::new() };
    // Fonts by language and id.
    let mut faces: HashMap<(String, String), String> = HashMap::new();
    for face in root.descendants().filter(|d| d.tag_name().name() == "FONTFACE") {
        let lang = attr(face, "Lang").unwrap_or("Hangul").to_string();
        for f in face.children().filter(|c| c.tag_name().name() == "FONT") {
            faces.insert((lang.clone(), attr(f, "Id").unwrap_or("0").to_string()), attr(f, "Name").unwrap_or("").to_string());
        }
    }
    for cs in root.descendants().filter(|d| d.tag_name().name() == "CHARSHAPE") {
        let mut m = Marks { size: num(cs, "Height") / UNIT, color: color_of(attr(cs, "TextColor")), ..Default::default() };
        if m.color == "#000000" {
            m.color.clear();
        }
        let shade = attr(cs, "ShadeColor").and_then(|v| v.parse::<u32>().ok()).filter(|v| *v <= 0xFF_FFFF).map(|_| color_of(attr(cs, "ShadeColor")));
        if let Some(s) = shade.filter(|s| s != "#ffffff") {
            m.highlight = s;
        }
        if let Some(ids) = kid(cs, "FONTID") {
            let pick = |lang: &str| attr(ids, lang).and_then(|id| faces.get(&(lang.to_string(), id.to_string()))).cloned().unwrap_or_default();
            m.font = pick("Latin");
            let asian = pick("Hangul");
            if m.font.is_empty() {
                m.font = asian.clone();
            } else if asian != m.font {
                m.x.asian_font = asian;
            }
        }
        if let Some(sp) = kid(cs, "CHARSPACING") {
            m.spacing = util::round2(m.size * num(sp, "Hangul") / 100.0);
        }
        m.bold = kid(cs, "BOLD").is_some();
        m.italic = kid(cs, "ITALIC").is_some();
        if let Some(u) = kid(cs, "UNDERLINE").filter(|u| attr(*u, "Type").is_some_and(|t| t != "None")) {
            m.underline = match attr(u, "Shape").unwrap_or("Solid") {
                "Dot" | "Circle" => "dotted",
                "Dash" | "LongDash" | "DashDot" | "DashDotDot" => "dashed",
                "Wave" | "DoubleWave" => "wavy",
                "Double" | "DoubleSlim" => "double",
                _ => "single",
            }
            .into();
        }
        m.strike = kid(cs, "STRIKEOUT").is_some_and(|s| attr(s, "Type").is_none_or(|t| t != "None"));
        m.sup = kid(cs, "SUPERSCRIPT").is_some();
        m.sub = kid(cs, "SUBSCRIPT").is_some();
        let mut e = crate::effects::Effect::default();
        if kid(cs, "OUTLINE").is_some_and(|o| attr(o, "Type").is_none_or(|t| t != "None")) {
            e.outline = Some(("#000000".into(), 0.5));
        }
        if let Some(s) = kid(cs, "SHADOW").filter(|s| attr(*s, "Type").is_some_and(|t| t != "None")) {
            let c = color_of(attr(s, "Color"));
            e.shadow = Some((if c.is_empty() { "#b2b2b2".into() } else { c }, m.size * num(s, "OffsetX") / 100.0, m.size * num(s, "OffsetY") / 100.0, 0.0));
        }
        if kid(cs, "EMBOSS").is_some() {
            e.relief = "emboss".into();
        } else if kid(cs, "ENGRAVE").is_some() {
            e.relief = "engrave".into();
        }
        m.effect = e.text();
        r.chars.insert(attr(cs, "Id").unwrap_or("0").to_string(), Shape { marks: m });
    }
    for ps in root.descendants().filter(|d| d.tag_name().name() == "PARASHAPE") {
        let mut s = ParaShape {
            align: match attr(ps, "Align").unwrap_or("Justify") {
                "Left" => "left",
                "Right" => "right",
                "Center" => "center",
                "Distribute" | "DistributeSpace" => "distribute",
                _ => "justify",
            }
            .into(),
            heading: if attr(ps, "HeadingType") == Some("Outline") { num(ps, "Level") as u8 + 1 } else { 0 },
            ..Default::default()
        };
        if let Some(m) = kid(ps, "PARAMARGIN") {
            let pt = |k: &str| util::round2(num(m, k) / UNIT);
            (s.left, s.right, s.first, s.before, s.after) = (pt("Left"), pt("Right"), pt("Indent"), pt("Prev"), pt("Next"));
            if attr(m, "LineSpacingType").is_none_or(|t| t == "Percent") && num(m, "LineSpacing") > 0.0 {
                s.line = Some(util::round2(num(m, "LineSpacing") / 160.0 * 1.0));
            }
        }
        r.paras.insert(attr(ps, "Id").unwrap_or("0").to_string(), s);
    }
    for st in root.descendants().filter(|d| d.tag_name().name() == "STYLE") {
        let name = attr(st, "Name").unwrap_or("");
        let eng = attr(st, "EngName").unwrap_or("");
        let level = |s: &str| s.strip_prefix("개요 ").or_else(|| s.strip_prefix("Outline ")).and_then(|n| n.trim().parse::<u8>().ok()).filter(|n| (1..=6).contains(n));
        let id = match level(name).or_else(|| level(eng)) {
            Some(n) => format!("h{n}"),
            None => crate::import::style_from_name(eng).or_else(|| crate::import::style_from_name(name)).unwrap_or("p").to_string(),
        };
        r.styles.insert(attr(st, "Id").unwrap_or("0").to_string(), id);
    }
    for bin in root.descendants().filter(|d| d.tag_name().name() == "BINDATA") {
        let data: String = bin.text().unwrap_or("").chars().filter(|c| !c.is_whitespace()).collect();
        let Ok(raw) = B64.decode(data.as_bytes()) else { continue };
        let bytes = if attr(bin, "Compress") == Some("true") {
            let mut out = Vec::new();
            if flate2::read::DeflateDecoder::new(&raw[..]).read_to_end(&mut out).is_ok() && !out.is_empty() { out } else { raw }
        } else {
            raw
        };
        let id = attr(bin, "Id").unwrap_or("0").to_string();
        let format = root.descendants().find(|d| d.tag_name().name() == "BINITEM" && attr(*d, "BinData") == Some(&id)).and_then(|b| attr(b, "Format")).unwrap_or("png").to_string();
        r.pictures.insert(id, util::data_url(&bytes, &format!("x.{format}")));
    }
    if let Some(sum) = root.descendants().find(|d| d.tag_name().name() == "DOCSUMMARY") {
        let get = |k: &str| kid(sum, k).and_then(|n| n.text()).unwrap_or("").to_string();
        r.doc.meta.title = get("TITLE");
        r.doc.meta.subject = get("SUBJECT");
        r.doc.meta.author = get("AUTHOR");
        r.doc.meta.keywords = get("KEYWORDS");
        r.doc.meta.description = get("COMMENTS");
    }
    let mut blocks = Vec::new();
    let body = root.children().find(|c| c.tag_name().name() == "BODY");
    for (n, sec) in body.into_iter().flat_map(|b| b.children().filter(|c| c.tag_name().name() == "SECTION")).enumerate() {
        if n > 0 {
            blocks.push(Block::PageBreak);
        }
        for p in sec.children().filter(|c| c.tag_name().name() == "P") {
            r.paragraph(p, &mut blocks);
        }
    }
    if blocks.is_empty() {
        blocks.push(Block::Paragraph(Paragraph { style: "p".into(), ..Default::default() }));
    }
    r.doc.blocks = blocks;
    Ok(r.doc)
}

// ───────────────────────── writing

struct Writer<'a> {
    doc: &'a Document,
    fonts: Vec<String>,
    chars: Vec<String>,
    paras: Vec<String>,
    bins: Vec<(String, Vec<u8>)>,
    styles: Vec<(&'static str, &'static str, &'static str)>,
}

impl Writer<'_> {
    fn font(&mut self, name: &str) -> usize {
        let name = if name.is_empty() { if self.doc.look.font.is_empty() { "함초롬바탕" } else { &self.doc.look.font } } else { name }.to_string();
        if let Some(i) = self.fonts.iter().position(|f| *f == name) {
            return i;
        }
        self.fonts.push(name);
        self.fonts.len() - 1
    }

    fn char_shape(&mut self, m: &Marks, base_size: f32) -> usize {
        let size = if m.size > 0.0 { m.size } else { base_size };
        let latin = self.font(&m.font);
        let hangul = self.font(if m.x.asian_font.is_empty() { &m.font } else { &m.x.asian_font });
        let ids: String = LANGS.iter().map(|l| format!(r#" {l}="{}""#, if *l == "Latin" { latin } else { hangul })).collect();
        let all = |v: &str| -> String { LANGS.iter().map(|l| format!(r#" {l}="{v}""#)).collect() };
        let spacing = if size > 0.0 { (m.spacing / size * 100.0).round().clamp(-50.0, 50.0) as i32 } else { 0 };
        let e = crate::effects::Effect::parse(&m.effect);
        let shade = if m.highlight.is_empty() { 4294967295 } else { colorref(&m.highlight) };
        let mut x = format!(
            r#"<CHARSHAPE Id="{{ID}}" Height="{}" TextColor="{}" ShadeColor="{shade}" UseFontSpace="false" UseKerning="false" SymMark="0" BorderFillId="0"><FONTID{ids}/><RATIO{}/><CHARSPACING{}/><RELSIZE{}/><CHAROFFSET{}/>"#,
            (size * UNIT).round() as i32,
            colorref(&m.color),
            all("100"),
            all(&spacing.to_string()),
            all("100"),
            all("0"),
        );
        if m.bold {
            x.push_str("<BOLD/>");
        }
        if m.italic {
            x.push_str("<ITALIC/>");
        }
        if !m.underline.is_empty() {
            let shape = match m.underline.as_str() { "dotted" => "Dot", "dashed" => "Dash", "wavy" => "Wave", "double" => "Double", _ => "Solid" };
            x.push_str(&format!(r#"<UNDERLINE Type="Bottom" Shape="{shape}" Color="{}"/>"#, colorref(&m.color)));
        }
        if m.strike {
            x.push_str(r#"<STRIKEOUT Type="Continuous" Shape="Solid" Color="0"/>"#);
        }
        if e.outline.is_some() {
            x.push_str(r#"<OUTLINE Type="Solid"/>"#);
        }
        if let Some((c, dx, dy, _)) = &e.shadow {
            let part = |v: f32| (v / size.max(1.0) * 100.0).round() as i32;
            x.push_str(&format!(r#"<SHADOW Type="Drop" Color="{}" OffsetX="{}" OffsetY="{}"/>"#, colorref(c), part(*dx), part(*dy)));
        }
        match e.relief.as_str() {
            "emboss" => x.push_str("<EMBOSS/>"),
            "engrave" => x.push_str("<ENGRAVE/>"),
            _ => {}
        }
        if m.sup {
            x.push_str("<SUPERSCRIPT/>");
        }
        if m.sub {
            x.push_str("<SUBSCRIPT/>");
        }
        x.push_str("</CHARSHAPE>");
        if let Some(i) = self.chars.iter().position(|c| *c == x) {
            return i;
        }
        self.chars.push(x);
        self.chars.len() - 1
    }

    fn para_shape(&mut self, p: &Paragraph) -> usize {
        let align = match p.align.as_str() { "left" => "Left", "right" => "Right", "center" => "Center", "distribute" => "Distribute", _ => "Justify" };
        let u = |v: f32| (v * UNIT).round() as i32;
        let heading = p.style.strip_prefix('h').and_then(|n| n.parse::<u8>().ok()).filter(|n| (1..=6).contains(n));
        let x = format!(
            r#"<PARASHAPE Id="{{ID}}" Align="{align}" VerAlign="Baseline" HeadingType="{}" Heading="0" Level="{}" TabDef="0" BreakLatinWord="KeepWord" BreakNonLatinWord="true" Condense="0" WidowOrphan="false" KeepWithNext="{}" KeepLines="false" PageBreakBefore="false" FontLineHeight="false" SnapToGrid="true" LineWrap="Break" AutoSpaceEAsianEng="true" AutoSpaceEAsianNum="true"><PARAMARGIN Indent="{}" Left="{}" Right="{}" Prev="{}" Next="{}" LineSpacingType="Percent" LineSpacing="{}"/><PARABORDER BorderFill="1" OffsetLeft="0" OffsetRight="0" OffsetTop="0" OffsetBottom="0" Connect="false" IgnoreMargin="false"/></PARASHAPE>"#,
            if heading.is_some() { "Outline" } else { "None" },
            heading.map_or(0, |n| n - 1),
            heading.is_some() || p.keep_with_next,
            u(p.indent_first),
            u(p.indent_left),
            u(p.indent_right),
            u(p.space_before.unwrap_or(0.0)),
            u(p.space_after.unwrap_or(0.0)),
            (p.line_height.unwrap_or(1.0) * 160.0).round() as i32,
        );
        if let Some(i) = self.paras.iter().position(|c| *c == x) {
            return i;
        }
        self.paras.push(x);
        self.paras.len() - 1
    }

    fn style_index(&self, id: &str) -> usize {
        self.styles.iter().position(|(s, _, _)| *s == id).unwrap_or(0)
    }

    fn size_of(&self, style: &str) -> f32 {
        let base = if self.doc.look.font_size > 0.0 { self.doc.look.font_size } else { 10.0 };
        match style {
            "title" => 20.0,
            "h1" => 16.0,
            "h2" => 14.0,
            "h3" => 12.0,
            _ => base,
        }
    }

    fn blocks(&mut self, blocks: &[Block], out: &mut String, first: &mut Option<String>) {
        let mut page_break = false;
        for b in blocks {
            match b {
                Block::Paragraph(p) => {
                    let extra = first.take().unwrap_or_default();
                    self.paragraph(p, out, page_break, &extra);
                    page_break = false;
                }
                Block::Table(t) => {
                    let extra = first.take().unwrap_or_default();
                    let table = self.table(t);
                    let cs = self.char_shape(&Marks::default(), self.size_of("p"));
                    out.push_str(&format!(r#"<P ParaShape="0" Style="0"{}><TEXT CharShape="{cs}">{extra}{table}</TEXT></P>"#, if page_break { r#" PageBreak="true""# } else { "" }));
                    page_break = false;
                }
                Block::PageBreak | Block::SectionBreak { .. } => page_break = true,
                _ => {}
            }
        }
        if let Some(extra) = first.take() {
            let cs = self.char_shape(&Marks::default(), self.size_of("p"));
            out.push_str(&format!(r#"<P ParaShape="0" Style="0"><TEXT CharShape="{cs}">{extra}</TEXT></P>"#));
        }
    }

    fn paragraph(&mut self, p: &Paragraph, out: &mut String, page_break: bool, extra: &str) {
        let ps = self.para_shape(p);
        let style = self.style_index(&p.style);
        let size = self.size_of(&p.style);
        out.push_str(&format!(r#"<P ParaShape="{ps}" Style="{style}"{}>"#, if page_break || p.page_break_before { r#" PageBreak="true""# } else { "" }));
        let mut put_extra = extra.to_string();
        let mut text_open: Option<usize> = None;
        let mut runs = String::new();
        let open = |runs: &mut String, cs: usize, put_extra: &mut String, text_open: &mut Option<usize>| {
            if *text_open != Some(cs) {
                if text_open.is_some() {
                    runs.push_str("</TEXT>");
                }
                runs.push_str(&format!(r#"<TEXT CharShape="{cs}">"#));
                runs.push_str(&std::mem::take(put_extra));
                *text_open = Some(cs);
            }
        };
        let plain = self.char_shape(&Marks::default(), size);
        for i in &p.inlines {
            match i {
                Inline::Text(t) => {
                    let cs = self.char_shape(&t.marks, size);
                    open(&mut runs, cs, &mut put_extra, &mut text_open);
                    let text = t.text.split('\t').map(xml_escape).collect::<Vec<_>>().join("<TAB/>");
                    runs.push_str(&format!("<CHAR>{text}</CHAR>"));
                }
                Inline::Tab => {
                    open(&mut runs, plain, &mut put_extra, &mut text_open);
                    runs.push_str("<CHAR><TAB/></CHAR>");
                }
                Inline::Break => {
                    open(&mut runs, plain, &mut put_extra, &mut text_open);
                    runs.push_str("<CHAR><LINEBREAK/></CHAR>");
                }
                Inline::Field { field } if field == "page" || field == "pages" => {
                    open(&mut runs, plain, &mut put_extra, &mut text_open);
                    runs.push_str(&format!(r#"<AUTONUM Number="1" NumberType="{}"/>"#, if field == "page" { "Page" } else { "TotalPage" }));
                }
                Inline::Image(img) => {
                    open(&mut runs, plain, &mut put_extra, &mut text_open);
                    let pic = self.picture(img);
                    runs.push_str(&pic);
                }
                Inline::Note { id, endnote } => {
                    open(&mut runs, plain, &mut put_extra, &mut text_open);
                    let list = if *endnote { &self.doc.endnotes } else { &self.doc.footnotes };
                    let blocks = list.iter().find(|n| n.id == *id).map(|n| n.blocks.clone()).unwrap_or_default();
                    let mut inner = String::new();
                    self.blocks(&blocks, &mut inner, &mut None);
                    let tag = if *endnote { "ENDNOTE" } else { "FOOTNOTE" };
                    runs.push_str(&format!(r#"<{tag}><PARALIST LineWrap="Break" LinkListID="0" LinkListIDNext="0" TextDirection="0" VertAlign="Top">{inner}</PARALIST></{tag}>"#));
                }
                _ => {}
            }
        }
        if text_open.is_none() {
            open(&mut runs, plain, &mut put_extra, &mut text_open);
        }
        runs.push_str("</TEXT>");
        out.push_str(&runs);
        out.push_str("</P>");
    }

    fn table(&mut self, t: &Table) -> String {
        let grid = t.grid();
        let cols = grid.first().map_or(1, Vec::len).max(1);
        let total = 481.9_f32;
        let widths: Vec<f32> = if t.widths.len() == cols { t.widths.clone() } else { vec![total / cols as f32; cols] };
        let u = |v: f32| (v * UNIT).round() as i32;
        let mut rows = String::new();
        let mut covered: Vec<u32> = vec![0; cols];
        for (r, row) in t.rows.iter().enumerate() {
            rows.push_str("<ROW>");
            let mut c = 0;
            for cell in &row.cells {
                while c < cols && covered[c] > 0 {
                    covered[c] -= 1;
                    c += 1;
                }
                let span = (cell.colspan.max(1) as usize).min(cols.saturating_sub(c).max(1));
                let w: f32 = widths[c.min(cols - 1)..(c + span).min(cols)].iter().sum();
                for k in c..(c + span).min(cols) {
                    covered[k] = cell.rowspan.max(1) - 1;
                }
                let mut inner = String::new();
                self.blocks(&cell.blocks, &mut inner, &mut None);
                let valign = match cell.valign.as_str() { "middle" => "Center", "bottom" => "Bottom", _ => "Top" };
                rows.push_str(&format!(
                    r#"<CELL Name="" ColAddr="{c}" RowAddr="{r}" ColSpan="{span}" RowSpan="{}" Width="{}" Height="{}" Header="false" HasMargin="false" Protect="false" Editable="false" Dirty="false" BorderFill="{}"><CELLMARGIN Left="510" Right="510" Top="141" Bottom="141"/><PARALIST LineWrap="Break" LinkListID="0" LinkListIDNext="0" TextDirection="0" VertAlign="{valign}">{inner}</PARALIST></CELL>"#,
                    cell.rowspan.max(1),
                    u(w),
                    u(row.height.max(14.0)),
                    if t.borders == "none" { 1 } else { 2 },
                ));
                c += span;
            }
            while c < cols {
                if covered[c] > 0 {
                    covered[c] -= 1;
                }
                c += 1;
            }
            rows.push_str("</ROW>");
        }
        let width: f32 = widths.iter().sum();
        format!(
            r#"<TABLE PageBreak="Cell" RepeatHeader="{}" RowCount="{}" ColCount="{cols}" CellSpacing="0" BorderFill="{}"><SHAPEOBJECT InstId="0" ZOrder="0" NumberingType="Table" TextWrap="TopAndBottom" TextFlow="BothSides" Lock="false"><SIZE Width="{}" Height="0" WidthRelTo="Absolute" HeightRelTo="Absolute" Protect="false"/><POSITION TreatAsChar="true" AffectLSpacing="false" VertRelTo="Para" VertAlign="Top" HorzRelTo="Para" HorzAlign="Left" VertOffset="0" HorzOffset="0" FlowWithText="true" AllowOverlap="false" HoldAnchorAndSO="false"/><OUTSIDEMARGIN Left="283" Right="283" Top="283" Bottom="283"/></SHAPEOBJECT><INSIDEMARGIN Left="510" Right="510" Top="141" Bottom="141"/>{rows}</TABLE>"#,
            t.header_rows > 0,
            t.rows.len(),
            if t.borders == "none" { 1 } else { 2 },
            u(width),
        )
    }

    fn picture(&mut self, img: &Image) -> String {
        let Some((mime, bytes)) = util::parse_data_url(&img.src) else { return String::new() };
        self.bins.push((util::extension_of_mime(&mime).to_string(), bytes.clone()));
        let id = self.bins.len();
        let (pw, ph) = util::image_size(&bytes).unwrap_or((100, 100));
        let w = if img.width > 0.0 { img.width } else { pw as f32 * 0.75 };
        let h = if img.height > 0.0 { img.height } else { ph as f32 * 0.75 };
        let (w, h) = ((w * UNIT).round() as i32, (h * UNIT).round() as i32);
        format!(
            r#"<PICTURE Reverse="false"><SHAPEOBJECT InstId="{id}" ZOrder="{id}" NumberingType="Figure" TextWrap="TopAndBottom" TextFlow="BothSides" Lock="false"><SIZE Width="{w}" Height="{h}" WidthRelTo="Absolute" HeightRelTo="Absolute" Protect="false"/><POSITION TreatAsChar="true" AffectLSpacing="false" VertRelTo="Para" VertAlign="Top" HorzRelTo="Para" HorzAlign="Left" VertOffset="0" HorzOffset="0" FlowWithText="true" AllowOverlap="false" HoldAnchorAndSO="false"/><OUTSIDEMARGIN Left="0" Right="0" Top="0" Bottom="0"/></SHAPEOBJECT><SHAPECOMPONENT HorzFlip="false" VertFlip="false" XPos="0" YPos="0" GroupLevel="0" OriWidth="{w}" OriHeight="{h}" CurWidth="{w}" CurHeight="{h}"><ROTATIONINFO Angle="0" CenterX="{}" CenterY="{}"/><RENDERINGINFO><TRANSMATRIX E1="1" E2="0" E3="0" E4="0" E5="1" E6="0"/><SCAMATRIX E1="1" E2="0" E3="0" E4="0" E5="1" E6="0"/><ROTMATRIX E1="1" E2="0" E3="0" E4="0" E5="1" E6="0"/></RENDERINGINFO></SHAPECOMPONENT><IMAGERECT X0="0" Y0="0" X1="{w}" Y1="0" X2="{w}" Y2="{h}" X3="0" Y3="{h}"/><IMAGECLIP Left="0" Top="0" Right="{w}" Bottom="{h}"/><INSIDEMARGIN Left="0" Right="0" Top="0" Bottom="0"/><IMAGE Bright="0" Contrast="0" Effect="RealPic" BinItem="{id}"/></PICTURE>"#,
            w / 2,
            h / 2
        )
    }
}

pub fn write(doc: &Document) -> util::Result<Vec<u8>> {
    let styles = vec![("p", "바탕글", "Normal"), ("h1", "개요 1", "Outline 1"), ("h2", "개요 2", "Outline 2"), ("h3", "개요 3", "Outline 3"), ("h4", "개요 4", "Outline 4"), ("h5", "개요 5", "Outline 5"), ("h6", "개요 6", "Outline 6"), ("title", "제목", "Title"), ("subtitle", "부제목", "Subtitle"), ("quote", "인용", "Quote"), ("caption", "캡션", "Caption"), ("code", "코드", "Code")];
    let mut w = Writer { doc, fonts: Vec::new(), chars: Vec::new(), paras: Vec::new(), bins: Vec::new(), styles };
    // The default shapes first: style i uses char and para shape of its own.
    let style_shapes: Vec<(usize, usize)> = w.styles.clone().iter().map(|(id, _, _)| {
        let p = Paragraph { style: id.to_string(), ..Default::default() };
        let size = w.size_of(id);
        let bold = id.starts_with('h') || *id == "title";
        (w.para_shape(&p), w.char_shape(&Marks { bold, ..Default::default() }, size))
    }).collect();
    let page = &doc.page;
    let hu = |mm: f32| (mm / 25.4 * 7200.0).round() as i32;
    let landscape = page.width > page.height;
    let mut secdef = format!(
        r#"<SECDEF CharGrid="0" FirstBorder="false" FirstFill="false" LineGrid="0" OutlineShape="1" SpaceColumns="1134" TabStop="8000" TextDirection="0" TextVerticalWidthHead="0"><STARTNUMBER Equation="0" Figure="0" Page="0" PageStartsOn="Both" Table="0"/><HIDE Border="false" EmptyLine="false" Fill="false" Footer="false" Header="false" MasterPage="false" PageNumPos="false"/><PAGEDEF GutterType="LeftOnly" Height="{}" Landscape="{}" Width="{}"><PAGEMARGIN Bottom="{}" Footer="{}" Gutter="0" Header="{}" Left="{}" Right="{}" Top="{}"/></PAGEDEF></SECDEF><COLDEF Count="{}" Layout="Left" SameGap="{}" SameSize="true" Type="Newspaper"/>"#,
        hu(page.height.max(page.width.min(page.height))),
        u8::from(landscape),
        hu(page.width.min(page.height)),
        hu(page.footer_distance),
        hu((page.margin_bottom - page.footer_distance).max(0.0)),
        hu((page.margin_top - page.header_distance).max(0.0)),
        hu(page.margin_left),
        hu(page.margin_right),
        hu(page.header_distance),
        page.columns.max(1),
        hu(page.column_gap),
    );
    if landscape {
        secdef = secdef.replace(&format!(r#"Height="{}""#, hu(page.height.max(page.width.min(page.height)))), &format!(r#"Height="{}""#, hu(page.width.max(page.height))));
    }
    // Headers and footers stand in the first paragraph.
    for (head, blocks, kind) in [(true, &doc.header, "Both"), (false, &doc.footer, "Both"), (true, &doc.even_header, "Even"), (false, &doc.even_footer, "Even")] {
        if blocks.is_empty() {
            continue;
        }
        let mut inner = String::new();
        w.blocks(blocks, &mut inner, &mut None);
        let tag = if head { "HEADER" } else { "FOOTER" };
        let kind = if kind == "Both" && doc.different_odd_even { "Odd" } else { kind };
        secdef.push_str(&format!(r#"<{tag} ApplyPageType="{kind}" SeriesNum="1"><PARALIST LineWrap="Break" LinkListID="0" LinkListIDNext="0" TextDirection="0" VertAlign="Top">{inner}</PARALIST></{tag}>"#));
    }
    let mut body = String::new();
    let flat = crate::master::flattened(doc);
    w.blocks(&flat.blocks, &mut body, &mut Some(secdef));
    let faces: String = LANGS.iter().map(|l| format!(r#"<FONTFACE Count="{}" Lang="{l}">{}</FONTFACE>"#, w.fonts.len(), w.fonts.iter().enumerate().map(|(i, f)| format!(r#"<FONT Id="{i}" Name="{}" Type="ttf"/>"#, xml_escape(f))).collect::<String>())).collect();
    let chars: String = w.chars.iter().enumerate().map(|(i, c)| c.replacen("{ID}", &i.to_string(), 1)).collect();
    let paras: String = w.paras.iter().enumerate().map(|(i, c)| c.replacen("{ID}", &i.to_string(), 1)).collect();
    let styles: String = w.styles.iter().zip(&style_shapes).enumerate().map(|(i, ((_, name, eng), (ps, cs)))| format!(r#"<STYLE Id="{i}" Type="Para" Name="{name}" EngName="{eng}" ParaShape="{ps}" CharShape="{cs}" NextStyle="{}" LangId="1042" LockForm="0"/>"#, if i == 0 { 0 } else { 0 })).collect();
    let border = |t: &str| format!(r#"<LEFTBORDER Type="{t}" Width="0.12mm" Color="0"/><RIGHTBORDER Type="{t}" Width="0.12mm" Color="0"/><TOPBORDER Type="{t}" Width="0.12mm" Color="0"/><BOTTOMBORDER Type="{t}" Width="0.12mm" Color="0"/><DIAGONAL Type="Solid" Width="0.1mm" Color="0"/>"#);
    let fills = format!(r#"<BORDERFILLLIST Count="2"><BORDERFILL Id="1" ThreeD="false" Shadow="false" Slash="0" BackSlash="0" CrookedSlash="0" CounterSlash="0" CounterBackSlash="0" BreakCellSeparateLine="0">{}</BORDERFILL><BORDERFILL Id="2" ThreeD="false" Shadow="false" Slash="0" BackSlash="0" CrookedSlash="0" CounterSlash="0" CounterBackSlash="0" BreakCellSeparateLine="0">{}</BORDERFILL></BORDERFILLLIST>"#, border("None"), border("Solid"));
    let bin_list: String = w.bins.iter().enumerate().map(|(i, (ext, _))| format!(r#"<BINITEM BinData="{}" Format="{ext}" Type="Embedding"/>"#, i + 1)).collect();
    let bin_data: String = w.bins.iter().enumerate().map(|(i, (_, b))| format!(r#"<BINDATA Compress="false" Encoding="Base64" Id="{}" Size="{}">{}</BINDATA>"#, i + 1, b.len(), B64.encode(b))).collect();
    let m = &doc.meta;
    let out = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="no" ?><HWPML Style="embed" SubVersion="8.0.0.0" Version="2.8"><HEAD SecCnt="1"><DOCSUMMARY><TITLE>{}</TITLE><SUBJECT>{}</SUBJECT><AUTHOR>{}</AUTHOR><KEYWORDS>{}</KEYWORDS><COMMENTS>{}</COMMENTS></DOCSUMMARY><DOCSETTING><BEGINNUMBER Endnote="1" Equation="1" Footnote="1" Page="1" Picture="1" Table="1"/><CARETPOS List="0" Para="0" Pos="0"/></DOCSETTING><MAPPINGTABLE>{}<FACENAMELIST>{faces}</FACENAMELIST>{fills}<CHARSHAPELIST Count="{}">{chars}</CHARSHAPELIST><TABDEFLIST Count="1"><TABDEF AutoTabLeft="false" AutoTabRight="false" Id="0"/></TABDEFLIST><NUMBERINGLIST Count="0"/><PARASHAPELIST Count="{}">{paras}</PARASHAPELIST><STYLELIST Count="{}">{styles}</STYLELIST></MAPPINGTABLE></HEAD><BODY><SECTION Id="0">{body}</SECTION></BODY><TAIL>{}</TAIL></HWPML>"#,
        xml_escape(&m.title), xml_escape(&m.subject), xml_escape(&m.author), xml_escape(&m.keywords), xml_escape(&m.description),
        if bin_list.is_empty() { String::new() } else { format!(r#"<BINDATALIST Count="{}">{bin_list}</BINDATALIST>"#, w.bins.len()) },
        w.chars.len(), w.paras.len(), w.styles.len(),
        if bin_data.is_empty() { String::new() } else { format!("<BINDATASTORAGE>{bin_data}</BINDATASTORAGE>") },
    );
    Ok(out.into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_document_goes_there_and_back() {
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
        let doc: Document = serde_json::from_value(serde_json::json!({
            "meta": { "title": "문서", "author": "Ann" },
            "header": [{ "type": "paragraph", "style": "p", "inlines": [{ "type": "text", "text": "머리말" }] }],
            "footnotes": [{ "id": "f1", "blocks": [{ "type": "paragraph", "style": "p", "inlines": [{ "type": "text", "text": "각주" }] }] }],
            "blocks": [
                { "type": "paragraph", "style": "h1", "inlines": [{ "type": "text", "text": "제목입니다" }] },
                { "type": "paragraph", "style": "p", "align": "center", "inlines": [
                    { "type": "text", "text": "굵게", "bold": true, "color": "#c00000", "size": 14.0, "font": "Arial" },
                    { "type": "tab" }, { "type": "text", "text": "양각", "effect": "emboss" },
                    { "type": "note", "id": "f1", "endnote": false },
                    { "type": "image", "src": png, "width": 30.0, "height": 30.0 } ] },
                { "type": "table", "rows": [ { "cells": [ { "blocks": [{ "type": "paragraph", "style": "p", "inlines": [{ "type": "text", "text": "A" }] }] }, { "blocks": [{ "type": "paragraph", "style": "p", "inlines": [{ "type": "text", "text": "B" }] }] } ] } ], "widths": [100.0, 200.0], "borders": "grid" }
            ]
        })).unwrap();
        let bytes = write(&doc).unwrap();
        assert!(is_hml(&bytes));
        let back = read(&bytes).unwrap();
        let json = serde_json::to_string(&back).unwrap();
        for want in ["제목입니다", "\"style\":\"h1\"", "굵게", "\"bold\":true", "#c00000", "\"font\":\"Arial\"", "\"effect\":\"emboss\"", "\"align\":\"center\"", "머리말", "각주", "data:image/png", "\"title\":\"문서\"", "\"widths\":[100.0,200.0]"] {
            assert!(json.contains(want), "{want}: {json}");
        }
        assert!(back.blocks.iter().any(|b| matches!(b, Block::Table(t) if t.rows[0].cells.len() == 2)));
    }
}
