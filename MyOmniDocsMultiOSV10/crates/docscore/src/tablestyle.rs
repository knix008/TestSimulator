//! The table styles: what each part of a table looks like. They are kept once, as JSON inside
//! src/editor/tablestyles.js (the editor's gallery and style sheet), which is read here at build time:
//! the style sheet of exported pages, the real table styles of .docx files, and the colours and lines
//! written into every cell for the formats that have no such thing.

use crate::cellborders;
use crate::model::{Block, Document, Inline, Paragraph, Table};
use crate::util::{self, attr, child, html_escape, Node};
use serde_json::Value;
use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::OnceLock;

const SOURCE: &str = include_str!("../../../src/editor/tablestyles.js");
/// The lines of a table no style colours.
pub const PLAIN_LINE: &str = "0.75pt solid #8c8c8c";

fn data() -> &'static Value {
    static DATA: OnceLock<Value> = OnceLock::new();
    DATA.get_or_init(|| {
        let json = SOURCE.split_once("/* styles:begin */").and_then(|(_, rest)| rest.split_once("/* styles:end */")).map_or("{}", |(json, _)| json);
        serde_json::from_str(json).unwrap_or_default()
    })
}

/// What one part of a table (its first row, every other row …) looks like.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Part {
    pub fill: String,
    pub color: String,
    pub bold: bool,
    pub italic: bool,
    pub top: String,
    pub bottom: String,
}

impl Part {
    fn is_empty(&self) -> bool {
        *self == Part::default()
    }
    fn css(&self) -> String {
        let mut out = Vec::new();
        for (name, v) in [("background-color", &self.fill), ("color", &self.color)] {
            if !v.is_empty() {
                out.push(format!("{name}:{v}"));
            }
        }
        if self.bold {
            out.push("font-weight:700".into());
        }
        if self.italic {
            out.push("font-style:italic".into());
        }
        for (name, v) in [("border-top", &self.top), ("border-bottom", &self.bottom)] {
            if !v.is_empty() {
                out.push(format!("{name}:{v}"));
            }
        }
        out.join(";")
    }
    /// Lays `over` on top of this part.
    fn add(&mut self, over: &Part) {
        for (mine, theirs) in [(&mut self.fill, &over.fill), (&mut self.color, &over.color), (&mut self.top, &over.top), (&mut self.bottom, &over.bottom)] {
            if !theirs.is_empty() {
                mine.clone_from(theirs);
            }
        }
        self.bold |= over.bold;
        self.italic |= over.italic;
    }
}

#[derive(Debug, Clone, Default)]
pub struct Style {
    pub borders: String,
    pub line: String,
    pub look: String,
    pub all: Part,
    pub first_row: Part,
    pub last_row: Part,
    pub first_col: Part,
    pub last_col: Part,
    pub rows: Part,
    pub cols: Part,
}

/// The style `id` ("dark", "band-blue"), its colours filled in.
pub fn get(id: &str) -> Option<Style> {
    let d = data();
    let (form, palette) = match d["single"].get(id) {
        Some(v) => (v, None),
        None => {
            let (form, color) = id.split_once('-')?;
            (d["forms"].get(form)?, Some(d["palettes"].get(color)?))
        }
    };
    // A letter of its own in a value is a colour of the palette.
    let paint = |v: &Value| -> String {
        let text = v.as_str().unwrap_or("");
        match palette {
            Some(p) => text.split(' ').map(|w| p.get(w).and_then(Value::as_str).unwrap_or(w)).collect::<Vec<_>>().join(" "),
            None => text.to_string(),
        }
    };
    let part = |key: &str| {
        let v = &form[key];
        Part { fill: paint(&v["fill"]), color: paint(&v["color"]), bold: v["bold"] == true, italic: v["italic"] == true, top: paint(&v["top"]), bottom: paint(&v["bottom"]) }
    };
    Some(Style {
        borders: form["borders"].as_str().unwrap_or("").into(),
        line: paint(&form["line"]),
        look: form["look"].as_str().unwrap_or("").into(),
        all: part("all"),
        first_row: part("h"),
        last_row: part("t"),
        first_col: part("f"),
        last_col: part("l"),
        rows: part("b"),
        cols: part("c"),
    })
}

/// The parts a table shows: its own choice (`TableX::look`), or what its style begins with.
pub fn look_of(table: &Table, style: &Style) -> String {
    if table.x.look.is_empty() { style.look.clone() } else { table.x.look.clone() }
}

/// The style sheet of one style (the editor's tableStyleCss writes the same rules).
pub fn css(id: &str) -> String {
    let Some(s) = get(id) else { return String::new() };
    let me = format!("table[data-style=\"{}\"][data-style][data-style]", html_escape(id));
    let mut out = Vec::new();
    if !s.line.is_empty() {
        out.push(format!("{me}[data-borders=\"grid\"] > * > tr > * {{ border:{}; }}", s.line));
        out.push(format!("{me}[data-borders=\"horizontal\"] > * > tr > * {{ border-bottom:{}; }}", s.line));
        out.push(format!("{me}[data-borders=\"outer\"] {{ border:{}; }}", s.line));
    }
    let on = |l: char| if s.look.contains(l) { format!(":is([data-look*=\"{l}\"], :not([data-look]))") } else { format!("[data-look*=\"{l}\"]") };
    let off = |l: char| if s.look.contains(l) { format!("[data-look]:not([data-look*=\"{l}\"])") } else { format!(":not([data-look*=\"{l}\"])") };
    let mut rule = |level: usize, when: String, cells: &str, part: &Part| {
        if !part.is_empty() {
            out.push(format!("{me}{}{when} > {cells} {{ {}; }}", "[data-style]".repeat(level), part.css()));
        }
    };
    rule(1, String::new(), "* > tr > *", &s.all);
    rule(2, on('c') + &on('f'), "* > tr > :is(:nth-child(2n):not([data-at]), [data-at~=\"even\"])", &s.cols);
    rule(2, on('c') + &off('f'), "* > tr > :is(:nth-child(2n+1):not([data-at]), [data-at~=\"odd\"])", &s.cols);
    rule(5, on('b') + &on('h'), "* > tr:nth-child(2n) > *", &s.rows);
    rule(5, on('b') + &off('h'), "* > tr:nth-child(2n+1) > *", &s.rows);
    rule(9, on('f'), "* > tr > :is(:first-child:not([data-at]), [data-at~=\"first\"])", &s.first_col);
    rule(9, on('l'), "* > tr > :is(:last-child:not([data-at]), [data-at~=\"last\"])", &s.last_col);
    rule(12, on('t'), "* > tr:last-child > *", &s.last_row);
    rule(12, on('h'), "* > tr:first-child > *", &s.first_row);
    out.join("\n")
}

/// Calls `f` for every table of the document, nested ones too.
pub fn each_table(blocks: &mut [Block], f: &mut dyn FnMut(&mut Table)) {
    for block in blocks {
        if let Block::Table(t) = block {
            for cell in t.rows.iter_mut().flat_map(|r| &mut r.cells) {
                each_table(&mut cell.blocks, f);
            }
            f(t);
        }
    }
}

/// The ids of the styles the document's tables have.
pub fn used(doc: &Document) -> Vec<String> {
    fn find(blocks: &[Block], out: &mut Vec<String>) {
        for block in blocks {
            if let Block::Table(t) = block {
                if !t.style.is_empty() && !out.contains(&t.style) && get(&t.style).is_some() {
                    out.push(t.style.clone());
                }
                t.rows.iter().flat_map(|r| &r.cells).for_each(|c| find(&c.blocks, out));
            }
        }
    }
    let mut out = Vec::new();
    find(&doc.blocks, &mut out);
    out
}

/// What a page needs for the document's tables: the style sheets of their styles and the rules of TableX.
pub const CSS: &str = r#"
table[style*="--cm"] > * > tr > * { padding: var(--cm); }
caption { font-size: 9pt; color: #44546a; font-style: italic; text-align: left; padding-block: 3pt; }
th { text-align: left; }
tr { break-inside: avoid; }
"#;

pub fn sheet(doc: &Document) -> String {
    used(doc).iter().fold(CSS.to_string(), |sheet, id| sheet + &css(id) + "\n")
}

/// What each cell of a table gets from its style: by row, then by cell of the row.
pub fn parts(table: &Table) -> Vec<Vec<Part>> {
    get(&table.style).map(|style| parts_of(table, &style)).unwrap_or_default()
}

/// Where the cells of each row begin (their column) and the last column they cover, and how many columns there are.
fn columns_of(table: &Table) -> (Vec<Vec<(usize, usize)>>, usize) {
    let grid = table.grid();
    let of = |line: &Vec<Option<&crate::model::Cell>>| line.iter().enumerate().filter_map(|(c, cell)| cell.map(|cell| (c, c + cell.colspan.max(1) as usize - 1))).collect();
    (grid.iter().map(of).collect(), grid.first().map_or(0, Vec::len))
}

/// Which column a cell of a styled table with merged cells stands in, as the style sheet asks for it
/// (`data-at`; the editor's tablestyles.js writes the same): row by row. Empty: the cells' own order says it.
pub fn marks(table: &Table) -> Vec<Vec<String>> {
    if table.style.is_empty() || !table.rows.iter().flat_map(|r| &r.cells).any(|c| c.colspan > 1 || c.rowspan > 1) {
        return Vec::new();
    }
    let (places, columns) = columns_of(table);
    let mark = |(a, b): &(usize, usize)| format!("{}{}{}", if a % 2 == 1 { "even" } else { "odd" }, if *a == 0 { " first" } else { "" }, if b + 1 >= columns { " last" } else { "" });
    places.iter().map(|row| row.iter().map(mark).collect()).collect()
}

fn parts_of(table: &Table, style: &Style) -> Vec<Vec<Part>> {
    let look = look_of(table, style);
    let has = |l: char| look.contains(l);
    let last_row = table.rows.len().saturating_sub(1);
    let (places, columns) = columns_of(table);
    let of = |r: usize, k: usize| {
        let (c, end) = places.get(r).and_then(|l| l.get(k)).copied().unwrap_or((k, k));
        let last = end + 1 >= columns;
        let mut p = style.all.clone();
        let on = [
            (has('c') && (c + usize::from(!has('f'))) % 2 == 1, &style.cols),
            (has('b') && (r + usize::from(!has('h'))) % 2 == 1, &style.rows),
            (has('f') && c == 0, &style.first_col),
            (has('l') && last, &style.last_col),
            (has('t') && r == last_row, &style.last_row),
            (has('h') && r == 0, &style.first_row),
        ];
        for (_, part) in on.iter().filter(|(on, _)| *on) {
            p.add(part);
        }
        p
    };
    table.rows.iter().enumerate().map(|(r, row)| (0..row.cells.len()).map(|c| of(r, c)).collect()).collect()
}

/// Writes the style into the cells themselves: colours, lines and bold letters, where a cell has none of its own.
pub fn flatten_table(t: &mut Table) {
    if let Some(style) = get(&t.style) {
        flatten_with(t, &style);
        t.style.clear();
        t.x.look.clear();
    }
}

fn flatten_with(t: &mut Table, style: &Style) {
    let looks = parts_of(t, style);
    // Where each cell stands on the grid (its column, how many it covers).
    let grid = t.grid();
    let columns = grid.first().map_or(0, Vec::len);
    let places: Vec<Vec<(usize, usize)>> = grid.iter().map(|line| line.iter().enumerate().filter_map(|(c, cell)| cell.map(|cell| (c, cell.colspan.max(1) as usize))).collect()).collect();
    let rows = t.rows.len();
    let base = t.borders.clone();
    for (r, row) in t.rows.iter_mut().enumerate() {
        for (c, cell) in row.cells.iter_mut().enumerate() {
            let Some(p) = looks.get(r).and_then(|l| l.get(c)) else { continue };
            if cell.shading.is_empty() {
                cell.shading.clone_from(&p.fill);
            }
            if !style.line.is_empty() || !p.top.is_empty() || !p.bottom.is_empty() {
                cell.borders.resize(4, String::new());
                let (at, span) = places.get(r).and_then(|l| l.get(c)).copied().unwrap_or((c, 1));
                let edge = [r == 0, at + span >= columns, r + cell.rowspan.max(1) as usize >= rows, at == 0];
                for side in 0..4 {
                    if !cell.borders[side].is_empty() {
                        continue;
                    }
                    let own = match side {
                        cellborders::TOP => p.top.as_str(),
                        cellborders::BOTTOM => p.bottom.as_str(),
                        _ => "",
                    };
                    let from_table = match base.as_str() {
                        "grid" => true,
                        "horizontal" => side == cellborders::BOTTOM,
                        "outer" => edge[side],
                        _ => false,
                    };
                    if !own.is_empty() {
                        cell.borders[side] = own.to_string();
                    } else if from_table {
                        cell.borders[side].clone_from(&style.line);
                    }
                }
                if cell.borders.iter().all(String::is_empty) {
                    cell.borders.clear();
                }
            }
            if p.bold || p.italic || !p.color.is_empty() {
                paint(&mut cell.blocks, p);
            }
        }
    }
    // Where a line of a part meets a neighbour's plain one, the part's is drawn: both cells say so.
    for r in 1..rows {
        if t.rows[r - 1].cells.len() != t.rows[r].cells.len() {
            continue;
        }
        for c in 0..t.rows[r].cells.len() {
            let (bottom, top) = (looks[r - 1][c].bottom.clone(), looks[r][c].top.clone());
            let plain = |cell: &crate::model::Cell, side: usize| cell.borders.get(side).is_some_and(|b| *b == style.line);
            if !bottom.is_empty() && top.is_empty() && plain(&t.rows[r].cells[c], cellborders::TOP) {
                t.rows[r].cells[c].borders[cellborders::TOP] = bottom;
            } else if !top.is_empty() && bottom.is_empty() && plain(&t.rows[r - 1].cells[c], cellborders::BOTTOM) {
                t.rows[r - 1].cells[c].borders[cellborders::BOTTOM] = top;
            }
        }
    }
}

/// Takes a style's colours and lines out of the cells again: what `flatten_table` wrote, when the file names the style.
pub fn unflatten_table(t: &mut Table) {
    let Some(style) = get(&t.style) else { return };
    let looks = parts_of(t, &style);
    let mut bare = t.clone();
    for cell in bare.rows.iter_mut().flat_map(|r| &mut r.cells) {
        cell.shading.clear();
        cell.borders.clear();
        cell.blocks.clear();
    }
    flatten_with(&mut bare, &style);
    for (r, row) in t.rows.iter_mut().enumerate() {
        for (c, cell) in row.cells.iter_mut().enumerate() {
            let Some(made) = bare.rows.get(r).and_then(|l| l.cells.get(c)) else { continue };
            if cell.shading == made.shading {
                cell.shading.clear();
            }
            let like = |a: &str, b: &str| match (cellborders::parts(a), cellborders::parts(b)) {
                (Some(a), Some(b)) => (a.0 - b.0).abs() < 0.06 && a.1 == b.1 && a.2 == b.2,
                (a, b) => a.is_none() && b.is_none(),
            };
            for (side, b) in cell.borders.iter_mut().enumerate() {
                if made.borders.get(side).is_some_and(|m| like(b, m)) {
                    b.clear();
                }
            }
            if cell.borders.iter().all(String::is_empty) {
                cell.borders.clear();
            }
            if let Some(p) = looks.get(r).and_then(|l| l.get(c)) {
                unpaint(&mut cell.blocks, p);
            }
        }
    }
}

fn unpaint(blocks: &mut [Block], part: &Part) {
    for block in blocks {
        if let Block::Paragraph(p) = block {
            for inline in &mut p.inlines {
                if let Inline::Text(run) = inline {
                    run.marks.bold &= !part.bold;
                    run.marks.italic &= !part.italic;
                    if run.marks.color == part.color {
                        run.marks.color.clear();
                    }
                }
            }
        }
    }
}

// ───────────────────────── captions

/// The document with every table's caption as a paragraph over or under it (files have no other place
/// that other programs show). `fold_captions` makes captions of them again.
pub fn lifted(doc: &Document) -> Cow<'_, Document> {
    fn has(blocks: &[Block]) -> bool {
        blocks.iter().any(|b| matches!(b, Block::Table(t) if !t.caption.is_empty() || t.rows.iter().flat_map(|r| &r.cells).any(|c| has(&c.blocks))))
    }
    fn lift(blocks: &mut Vec<Block>) {
        let mut out = Vec::with_capacity(blocks.len());
        for mut block in std::mem::take(blocks) {
            let mut caption = None;
            let mut below = false;
            if let Block::Table(t) = &mut block {
                t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| lift(&mut c.blocks));
                below = t.x.caption_side == "bottom";
                if !t.caption.is_empty() {
                    caption = Some(Block::Paragraph(Paragraph { align: t.align.clone(), keep_with_next: !below, ..Paragraph::text("caption", &std::mem::take(&mut t.caption)) }));
                }
            }
            match caption {
                Some(c) if below => out.extend([block, c]),
                Some(c) => out.extend([c, block]),
                None => out.push(block),
            }
        }
        *blocks = out;
    }
    if !has(&doc.blocks) {
        return Cow::Borrowed(doc);
    }
    let mut doc = doc.clone();
    lift(&mut doc.blocks);
    Cow::Owned(doc)
}

/// A caption paragraph of plain words right over or under a table is the table's caption (a numbered
/// one stays a paragraph: the lists of tables find it).
pub fn fold_captions(blocks: &mut Vec<Block>) {
    let words = |b: Option<&Block>| match b {
        Some(Block::Paragraph(p)) if p.style == "caption" && p.inlines.iter().all(|i| matches!(i, Inline::Text(r) if r.marks.ins.is_none() && r.marks.del.is_none() && r.marks.comment.is_empty())) => Some(p.plain().trim().to_string()).filter(|s| !s.is_empty()),
        _ => None,
    };
    let mut i = 0;
    while i < blocks.len() {
        if let Block::Table(t) = &mut blocks[i] {
            t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| fold_captions(&mut c.blocks));
            if t.caption.is_empty() {
                let above = i.checked_sub(1).and_then(|k| words(blocks.get(k)));
                let below = words(blocks.get(i + 1));
                let after_below = matches!(blocks.get(i + 2), Some(Block::Table(_)));
                if let Some(text) = above {
                    blocks.remove(i - 1);
                    i -= 1;
                    if let Block::Table(t) = &mut blocks[i] {
                        t.caption = text;
                    }
                } else if let Some(text) = below.filter(|_| !after_below) {
                    blocks.remove(i + 1);
                    if let Block::Table(t) = &mut blocks[i] {
                        t.caption = text;
                        t.x.caption_side = "bottom".into();
                    }
                }
            }
        }
        i += 1;
    }
}

fn paint(blocks: &mut [Block], part: &Part) {
    for block in blocks {
        if let Block::Paragraph(p) = block {
            for inline in &mut p.inlines {
                if let Inline::Text(run) = inline {
                    run.marks.bold |= part.bold;
                    run.marks.italic |= part.italic;
                    if run.marks.color.is_empty() {
                        run.marks.color.clone_from(&part.color);
                    }
                }
            }
        }
    }
}

/// The document with every table's style written into its cells (for formats without table styles).
pub fn flattened(doc: &Document) -> Cow<'_, Document> {
    if used(doc).is_empty() {
        return Cow::Borrowed(doc);
    }
    let mut doc = doc.clone();
    each_table(&mut doc.blocks, &mut flatten_table);
    Cow::Owned(doc)
}

/// The same, each table still naming its style and look (.odt: the colours for other programs, the name for this one).
pub fn painted(doc: &Document) -> Cow<'_, Document> {
    if used(doc).is_empty() {
        return Cow::Borrowed(doc);
    }
    let mut doc = doc.clone();
    each_table(&mut doc.blocks, &mut |t| {
        let (style, look) = (t.style.clone(), t.x.look.clone());
        flatten_table(t);
        t.style = style;
        t.x.look = look;
    });
    Cow::Owned(doc)
}

// ───────────────────────── .docx: real table styles

/// The name of a style in a .docx file ("tsBandBlue"), and back.
pub fn docx_id(id: &str) -> String {
    let word = |w: &str| w.chars().next().map(|c| c.to_ascii_uppercase().to_string() + &w[1..]).unwrap_or_default();
    format!("ts{}", id.split('-').map(word).collect::<String>())
}

pub fn from_docx_id(name: &str) -> Option<String> {
    let rest = name.strip_prefix("ts")?;
    let mut id = String::new();
    for c in rest.chars() {
        if c.is_ascii_uppercase() && !id.is_empty() {
            id.push('-');
        }
        id.push(c.to_ascii_lowercase());
    }
    get(&id).map(|_| id)
}

fn docx_line(name: &str, border: &str) -> String {
    cellborders::parts(border)
        .map(|(w, style, color)| {
            let val = if style == "solid" { "single" } else { style };
            // (A double line's width is that of one of its lines.)
            let w = if style == "double" { w / 3.0 } else { w };
            format!(r#"<w:{name} w:val="{val}" w:sz="{}" w:space="0" w:color="{}"/>"#, (w * 8.0).round().max(2.0), util::ooxml_color(&color))
        })
        .unwrap_or_default()
}

/// `<w:tblBorders>` of a table: its kind of lines as the style draws them.
pub fn docx_borders(borders: &str, line: &str) -> String {
    let line = if line.is_empty() { PLAIN_LINE } else { line };
    let all = ["top", "left", "bottom", "right", "insideH", "insideV"];
    let sides: &[&str] = match borders {
        "horizontal" => &["bottom", "insideH"],
        "outer" => &all[..4],
        "none" => &[],
        _ => &all,
    };
    format!("<w:tblBorders>{}</w:tblBorders>", all.iter().map(|s| if sides.contains(s) { docx_line(s, line) } else { format!(r#"<w:{s} w:val="nil"/>"#) }).collect::<String>())
}

/// The `<w:style>` elements of these styles.
pub fn docx_styles(ids: &[String]) -> String {
    let part = |kind: &str, p: &Part| {
        if p.is_empty() {
            return String::new();
        }
        let mut r = String::new();
        if p.bold {
            r.push_str("<w:b/><w:bCs/>");
        }
        if p.italic {
            r.push_str("<w:i/><w:iCs/>");
        }
        if !p.color.is_empty() {
            r.push_str(&format!(r#"<w:color w:val="{}"/>"#, util::ooxml_color(&p.color)));
        }
        let lines = docx_line("top", &p.top) + &docx_line("bottom", &p.bottom);
        let mut tc = if lines.is_empty() { String::new() } else { format!("<w:tcBorders>{lines}</w:tcBorders>") };
        if !p.fill.is_empty() {
            tc.push_str(&format!(r#"<w:shd w:val="clear" w:color="auto" w:fill="{}"/>"#, util::ooxml_color(&p.fill)));
        }
        let wrap = |name: &str, body: String| if body.is_empty() { String::new() } else { format!("<w:{name}>{body}</w:{name}>") };
        format!(r#"<w:tblStylePr w:type="{kind}">{}{}</w:tblStylePr>"#, wrap("rPr", r), wrap("tcPr", tc))
    };
    let one = |id: &String| {
        let s = get(id)?;
        Some(format!(
            r#"<w:style w:type="table" w:customStyle="1" w:styleId="{}"><w:name w:val="{}"/><w:basedOn w:val="TableNormal"/><w:uiPriority w:val="59"/><w:tblPr><w:tblStyleRowBandSize w:val="1"/><w:tblStyleColBandSize w:val="1"/>{}</w:tblPr>{}{}{}{}{}{}{}</w:style>"#,
            docx_id(id),
            html_escape(&format!("Table {}", id.replace('-', " "))),
            docx_borders(if s.borders.is_empty() { "grid" } else { &s.borders }, &s.line),
            part("wholeTable", &s.all),
            part("firstRow", &s.first_row),
            part("lastRow", &s.last_row),
            part("firstCol", &s.first_col),
            part("lastCol", &s.last_col),
            part("band1Vert", &s.cols),
            part("band1Horz", &s.rows),
        ))
    };
    ids.iter().filter_map(one).collect()
}

/// A style sheet (styles.xml) with the styles of the document's tables in it.
pub fn into_docx(sheet: String, doc: &Document) -> String {
    let styles = docx_styles(&used(doc));
    if styles.is_empty() { sheet } else { sheet.replacen("</w:styles>", &format!("{styles}</w:styles>"), 1) }
}

/// What a `<w:tblBorders>` draws: the kind of lines, and the line when it is not the usual thin black one.
pub fn read_borders(borders: Node) -> (String, String) {
    let side = |names: [&str; 2]| names.iter().find_map(|n| child(borders, n)).filter(|n| !matches!(attr(*n, "val"), None | Some("nil" | "none")));
    let [top, left, bottom, across, down] = [["top", "top"], ["left", "start"], ["bottom", "bottom"], ["insideH", "insideH"], ["insideV", "insideV"]].map(side);
    let kind = match (top.or(left), across, down) {
        (_, _, Some(_)) => "grid",
        (_, Some(_), None) if left.is_none() => "horizontal",
        (_, Some(_), None) => "grid",
        (Some(_), None, None) if left.is_some() => "outer",
        (_, None, None) if bottom.is_some() || top.is_some() => "horizontal",
        _ => "none",
    };
    let line = across.or(down).or(top).or(bottom).map(crate::fmtx::border_of).unwrap_or_default();
    let plain = cellborders::parts(&line).is_none_or(|(w, style, color)| w <= 0.8 && style == "solid" && color == "#000000");
    (kind.into(), if plain { String::new() } else { line })
}

/// The table styles of a .docx file, by id: those of this program by name, others as they look.
fn styles_of(sheet: &str) -> HashMap<String, Style> {
    let mut out = HashMap::new();
    let Ok(xml) = util::parse_xml(sheet) else { return out };
    let nodes: HashMap<&str, Node> = xml.root_element().children().filter(|n| n.tag_name().name() == "style" && attr(*n, "type") == Some("table")).filter_map(|n| Some((attr(n, "styleId")?, n))).collect();
    let part = |n: Node| {
        let fill = child(n, "tcPr").and_then(|p| child(p, "shd")).and_then(|s| attr(s, "fill")).map(util::normalize_color).unwrap_or_default();
        let on = |name: &str| child(n, "rPr").and_then(|r| util::on_off(r, name)) == Some(true);
        let line = |name: &str| child(n, "tcPr").and_then(|p| child(p, "tcBorders")).and_then(|b| child(b, name)).map(crate::fmtx::border_of).filter(|b| cellborders::parts(b).is_some()).unwrap_or_default();
        let color = child(n, "rPr").and_then(|r| child(r, "color")).and_then(|c| attr(c, "val")).filter(|c| *c != "auto").map(util::normalize_color).unwrap_or_default();
        Part { fill, color, bold: on("b"), italic: on("i"), top: line("top"), bottom: line("bottom") }
    };
    for (id, node) in &nodes {
        // From the style it is based on down to itself.
        let mut chain = vec![*node];
        while let Some(base) = child(chain[chain.len() - 1], "basedOn").and_then(|b| attr(b, "val")).and_then(|b| nodes.get(b)) {
            if chain.len() > 8 {
                break;
            }
            chain.push(*base);
        }
        let mut s = Style::default();
        for n in chain.iter().rev() {
            s.all.add(&part(*n));
            if let Some(b) = child(*n, "tblPr").and_then(|p| child(p, "tblBorders")) {
                (s.borders, s.line) = read_borders(b);
            }
            let mut second = Part::default();
            for p in n.children().filter(|c| c.tag_name().name() == "tblStylePr") {
                let look = part(p);
                match attr(p, "type").unwrap_or("") {
                    "wholeTable" => s.all.add(&look),
                    "firstRow" => s.first_row.add(&look),
                    "lastRow" => s.last_row.add(&look),
                    "firstCol" => s.first_col.add(&look),
                    "lastCol" => s.last_col.add(&look),
                    "band1Horz" => s.rows.add(&look),
                    "band1Vert" => s.cols.add(&look),
                    "band2Horz" => second = look,
                    _ => {}
                }
            }
            if !second.fill.is_empty() {
                s.all.fill = second.fill;
            }
        }
        out.insert((*id).to_string(), s);
    }
    out
}

/// After a .docx file is read: its tables have this program's styles again, or the colours and lines of
/// the file's own ones in their cells; captions over and under tables are the tables' own.
pub fn after_docx(doc: &mut Document, sheet: &str) {
    let mut styles = None;
    each_table(&mut doc.blocks, &mut |t| {
        let line = std::mem::take(&mut t.x.line);
        if let Some(id) = from_docx_id(&t.style) {
            t.style = id;
            let usual = get(&t.style).map(|s| s.look).unwrap_or_default();
            let same = |a: &str, b: &str| a.len() == b.len() && a.chars().all(|c| b.contains(c));
            if same(&t.x.look, &usual) {
                t.x.look.clear();
            }
            return;
        }
        let known = styles.get_or_insert_with(|| styles_of(sheet));
        let mut style = known.get(&t.style).cloned().unwrap_or_default();
        if !line.is_empty() {
            style.line = line;
        }
        let drawn = [&style.all, &style.first_row, &style.last_row, &style.first_col, &style.last_col, &style.rows, &style.cols].iter().any(|p| !p.is_empty());
        if drawn || !style.line.is_empty() {
            if t.x.look.is_empty() {
                t.x.look = "-".into();
            }
            flatten_with(t, &style);
        }
        t.x.look.clear();
    });
    fold_captions(&mut doc.blocks);
}

/// `<w:tblLook>` of a look.
pub fn docx_look(look: &str) -> String {
    let on = |l: char| look.contains(l);
    let flags = [("firstRow", on('h'), 0x20), ("lastRow", on('t'), 0x40), ("firstColumn", on('f'), 0x80), ("lastColumn", on('l'), 0x100), ("noHBand", !on('b'), 0x200), ("noVBand", !on('c'), 0x400)];
    let value: u32 = flags.iter().filter(|f| f.1).map(|f| f.2).sum();
    format!(r#"<w:tblLook w:val="{value:04X}"{}/>"#, flags.iter().map(|(name, on, _)| format!(r#" w:{name}="{}""#, u8::from(*on))).collect::<String>())
}

/// A look read from a `<w:tblLook>` ("-": no part at all).
pub fn look_from_docx(look: Node) -> String {
    let value = attr(look, "val").and_then(|v| u32::from_str_radix(v, 16).ok()).unwrap_or(0x4A0);
    let on = |name: &str, bit: u32| attr(look, name).map_or(value & bit != 0, |v| v == "1" || v == "true");
    let parts = [('h', on("firstRow", 0x20)), ('t', on("lastRow", 0x40)), ('f', on("firstColumn", 0x80)), ('l', on("lastColumn", 0x100)), ('b', !on("noHBand", 0x200)), ('c', !on("noVBand", 0x400))];
    let out: String = parts.iter().filter(|(_, on)| *on).map(|(l, _)| *l).collect();
    if out.is_empty() { "-".into() } else { out }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Cell, Row};

    fn table(style: &str, look: &str) -> Table {
        let row = || Row { cells: (0..3).map(|_| Cell { blocks: vec![Block::Paragraph(Paragraph::text("p", "x"))], ..Default::default() }).collect(), ..Default::default() };
        Table { rows: (0..4).map(|_| row()).collect(), borders: "grid".into(), style: style.into(), x: crate::objx::TableX { look: look.into(), ..Default::default() }, ..Default::default() }
    }

    #[test]
    fn every_style_has_rules_and_a_name_in_docx() {
        let d = data();
        let keys = |k: &str| d[k].as_object().unwrap().keys().cloned().collect::<Vec<_>>();
        let ids: Vec<String> = keys("single").into_iter().chain(keys("forms").iter().flat_map(|f| keys("palettes").into_iter().map(move |p| format!("{f}-{p}")))).collect();
        assert_eq!(ids.len(), 64);
        for id in &ids {
            let sheet = css(id);
            assert!(!sheet.is_empty(), "{id}");
            // No palette letter is left over.
            assert!(!sheet.split([' ', ':', ';']).any(|w| matches!(w, "A" | "D" | "M" | "L" | "W")), "{sheet}");
            assert_eq!(from_docx_id(&docx_id(id)).as_deref(), Some(id.as_str()));
        }
        roxmltree::Document::parse(&format!(r#"<w:styles xmlns:w="w">{}</w:styles>"#, docx_styles(&ids))).expect("well formed");
    }

    #[test]
    fn a_style_goes_into_the_cells() {
        let mut t = table("band-blue", "htb");
        t.rows[1].cells[0].shading = "#123456".into();
        flatten_table(&mut t);
        let fills: Vec<&str> = t.rows.iter().map(|r| r.cells[1].shading.as_str()).collect();
        assert_eq!(fills, ["#2f6fb7", "#e8f0f9", "", "#ffffff"]);
        assert_eq!(t.rows[1].cells[0].shading, "#123456");
        let Block::Paragraph(p) = &t.rows[0].cells[0].blocks[0] else { panic!() };
        let Inline::Text(run) = &p.inlines[0] else { panic!() };
        assert!(run.marks.bold && run.marks.color == "#ffffff");
        assert_eq!(t.rows[3].cells[0].borders, ["1.5pt double #2f6fb7", "0.5pt solid #a9c7e8", "0.5pt solid #a9c7e8", "0.5pt solid #a9c7e8"]);
        assert_eq!(t.rows[2].cells[0].borders[2], "1.5pt double #2f6fb7");
        assert!(t.style.is_empty());
    }

    #[test]
    fn the_look_goes_through_docx() {
        for look in ["h", "htfl", "bc", "-", "hb"] {
            let xml = docx_look(look).replace("w:", "");
            let d = roxmltree::Document::parse(&xml).unwrap();
            let sorted = |s: &str| {
                let mut c: Vec<char> = s.chars().collect();
                c.sort_unstable();
                c
            };
            assert_eq!(sorted(&look_from_docx(d.root_element())), sorted(look));
        }
    }
}
