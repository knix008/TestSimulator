//! OpenDocument text (.odt) and presentations (.odp): LibreOffice, Google Docs exports, Pages exports.

use super::{merge_runs, push_text, style_from_name};
use crate::model::*;
use crate::util::{self, attr, child, Node, ZipIn};
use std::collections::HashMap;

#[derive(Default, Clone)]
struct OdfStyle {
    parent: Option<String>,
    display: String,
    marks: Marks,
    align: String,
    indent_left: Option<f32>,
    indent_first: Option<f32>,
    space_before: Option<f32>,
    space_after: Option<f32>,
    line_height: Option<f32>,
    break_before: bool,
    shading: String,
    border: String,
    list_style: Option<String>,
}

#[derive(Default, Clone)]
struct ListLevel {
    ordered: bool,
    format: String,
    start: u32,
}

struct Ctx {
    zip: ZipIn,
    styles: HashMap<String, OdfStyle>,
    lists: HashMap<String, HashMap<u8, ListLevel>>,
    doc: Document,
    notes: u32,
    /// Tracked changes by id: (deletion?, who and when, deleted text).
    changes: HashMap<String, (bool, Change, String)>,
    /// The insertion and the comment whose range is open.
    open_change: Option<Change>,
    open_comment: Option<String>,
}

impl Ctx {
    /// The marks of text here: the open insertion and comment ranges added.
    fn marks(&self, marks: &Marks) -> Marks {
        let mut m = marks.clone();
        if m.ins.is_none() {
            m.ins = self.open_change.clone();
        }
        if m.comment.is_empty() {
            if let Some(id) = &self.open_comment {
                m.comment = id.clone();
            }
        }
        m
    }
}

fn load(bytes: &[u8]) -> util::Result<(Ctx, String)> {
    let mut zip = ZipIn::open(bytes)?;
    let content = zip.text("content.xml").ok_or("content.xml is missing")?;
    let mut ctx = Ctx { zip, styles: HashMap::new(), lists: HashMap::new(), doc: Document::new(), notes: 0, changes: HashMap::new(), open_change: None, open_comment: None };
    if let Some(styles) = ctx.zip.text("styles.xml") {
        if let Ok(xml) = util::parse_xml(&styles) {
            read_styles(&mut ctx, xml.root_element());
            read_page(&mut ctx.doc, xml.root_element());
        }
    }
    if let Some(meta) = ctx.zip.text("meta.xml") {
        if let Ok(xml) = util::parse_xml(&meta) {
            for node in xml.descendants().filter(|n| n.is_element()) {
                let value = node.text().unwrap_or("").trim().to_string();
                match node.tag_name().name() {
                    "title" => ctx.doc.meta.title = value,
                    "subject" => ctx.doc.meta.subject = value,
                    "initial-creator" | "creator" if ctx.doc.meta.author.is_empty() => ctx.doc.meta.author = value,
                    "keyword" => ctx.doc.meta.keywords = value,
                    "description" => ctx.doc.meta.description = value,
                    "creation-date" => ctx.doc.meta.created = value,
                    "date" => ctx.doc.meta.modified = value,
                    _ => {}
                }
            }
        }
    }
    Ok((ctx, content))
}

pub fn read_text(bytes: &[u8]) -> util::Result<Document> {
    let (mut ctx, content) = load(bytes)?;
    let xml = util::parse_xml(&content)?;
    read_styles(&mut ctx, xml.root_element());
    let text = xml.descendants().find(|n| n.tag_name().name() == "text" && n.parent().is_some_and(|p| p.tag_name().name() == "body")).ok_or("the document has no text")?;
    if let Some(tracked) = child(text, "tracked-changes") {
        for region in tracked.children().filter(|n| n.tag_name().name() == "changed-region") {
            let id = attr(region, "id").unwrap_or("").to_string();
            let Some(kind) = region.children().find(|n| n.is_element()) else { continue };
            let deletion = kind.tag_name().name() == "deletion";
            let info = child(kind, "change-info");
            let author = info.and_then(|i| i.children().find(|n| n.tag_name().name() == "creator")).and_then(|n| n.text()).unwrap_or("").to_string();
            let date = info.and_then(|i| i.children().find(|n| n.tag_name().name() == "date")).and_then(|n| n.text()).unwrap_or("").to_string();
            let removed = kind.children().filter(|n| n.tag_name().name() == "p").map(|p| p.descendants().filter_map(|t| t.text()).collect::<String>()).collect::<Vec<_>>().join(" ");
            ctx.changes.insert(id, (deletion, Change { author, date }, removed));
        }
    }
    let blocks = read_blocks(&mut ctx, text, None);
    ctx.doc.blocks = blocks;
    Ok(ctx.doc)
}

pub fn read_presentation(bytes: &[u8]) -> util::Result<Document> {
    let (mut ctx, content) = load(bytes)?;
    let xml = util::parse_xml(&content)?;
    read_styles(&mut ctx, xml.root_element());
    let mut blocks = Vec::new();
    let pages: Vec<Node> = xml.descendants().filter(|n| n.tag_name().name() == "page" && n.tag_name().namespace().is_some_and(|ns| ns.contains("drawing"))).collect();
    for (index, page) in pages.iter().enumerate() {
        if index > 0 {
            blocks.push(Block::PageBreak);
        }
        let mut titled = false;
        for frame in page.children().filter(|n| n.is_element()) {
            let class = attr(frame, "class").unwrap_or("");
            if let Some(text_box) = child(frame, "text-box") {
                let mut inner = read_blocks(&mut ctx, text_box, None);
                if class == "title" && !titled {
                    for block in &mut inner {
                        if let Block::Paragraph(p) = block {
                            p.style = "h2".into();
                        }
                    }
                    titled = true;
                }
                blocks.extend(inner);
            } else if let Some(table) = child(frame, "table") {
                // PowerPoint also puts a picture of the table in the frame for apps without tables.
                blocks.push(Block::Table(read_table(&mut ctx, table)));
            } else if let Some(image) = child(frame, "image") {
                if let Some(inline) = picture(&mut ctx, frame, image) {
                    blocks.push(Block::Paragraph(Paragraph::styled("p", vec![inline])));
                }
            } else if frame.tag_name().name() == "custom-shape" || frame.tag_name().name() == "rect" {
                let inner = read_blocks(&mut ctx, frame, None);
                blocks.extend(inner);
            }
        }
    }
    ctx.doc.blocks = blocks;
    ctx.doc.page.width = 297.0;
    ctx.doc.page.height = 210.0;
    Ok(ctx.doc)
}

fn read_page(doc: &mut Document, root: Node) {
    let Some(props) = root.descendants().find(|n| n.tag_name().name() == "page-layout-properties") else { return };
    let mm = |name: &str| attr(props, name).and_then(util::parse_length).map(|pt| util::round2(util::pt_to_mm(pt)));
    if let (Some(w), Some(h)) = (mm("page-width"), mm("page-height")) {
        doc.page.width = w;
        doc.page.height = h;
    }
    for (field, name) in [
        (&mut doc.page.margin_top, "margin-top"),
        (&mut doc.page.margin_bottom, "margin-bottom"),
        (&mut doc.page.margin_left, "margin-left"),
        (&mut doc.page.margin_right, "margin-right"),
    ] {
        if let Some(v) = mm(name) {
            *field = v;
        }
    }
    if let Some(columns) = props.descendants().find(|n| n.tag_name().name() == "columns").and_then(|c| attr(c, "column-count")).and_then(|v| v.parse().ok()) {
        doc.page.columns = columns;
    }
}

fn read_styles(ctx: &mut Ctx, root: Node) {
    for style in root.descendants().filter(|n| n.is_element() && n.tag_name().name() == "style") {
        let Some(name) = attr(style, "name") else { continue };
        let mut def = OdfStyle {
            parent: attr(style, "parent-style-name").map(String::from),
            display: attr(style, "display-name").unwrap_or(name).replace("_20_", " "),
            list_style: attr(style, "list-style-name").map(String::from),
            ..Default::default()
        };
        if let Some(text) = child(style, "text-properties") {
            let m = &mut def.marks;
            m.bold = attr(text, "font-weight").is_some_and(|w| w == "bold" || w.parse::<u32>().is_ok_and(|n| n >= 600));
            m.italic = attr(text, "font-style").is_some_and(|s| s == "italic" || s == "oblique");
            if let Some(u) = attr(text, "text-underline-style").filter(|u| *u != "none") {
                m.underline = match u {
                    "dotted" => "dotted",
                    "dash" | "long-dash" => "dashed",
                    "wave" => "wavy",
                    _ if attr(text, "text-underline-type") == Some("double") => "double",
                    _ => "single",
                }
                .into();
            }
            m.strike = attr(text, "text-line-through-style").is_some_and(|s| s != "none");
            if let Some(pos) = attr(text, "text-position") {
                m.sup = pos.starts_with("super") || pos.trim_start().starts_with(|c: char| c.is_ascii_digit() && c != '0');
                m.sub = pos.starts_with("sub") || pos.trim_start().starts_with('-');
            }
            m.color = util::normalize_color(attr(text, "color").unwrap_or(""));
            m.highlight = util::normalize_color(attr(text, "background-color").unwrap_or(""));
            m.size = attr(text, "font-size").and_then(util::parse_length).unwrap_or(0.0);
            m.font = attr(text, "font-name").unwrap_or("").to_string();
            m.small_caps = attr(text, "font-variant") == Some("small-caps");
            m.caps = attr(text, "text-transform") == Some("uppercase");
        }
        if let Some(para) = child(style, "paragraph-properties") {
            def.align = match attr(para, "text-align").unwrap_or("") {
                "center" => "center",
                "end" | "right" => "right",
                "justify" => "justify",
                _ => "",
            }
            .into();
            def.indent_left = attr(para, "margin-left").and_then(util::parse_length);
            def.indent_first = attr(para, "text-indent").and_then(util::parse_length);
            def.space_before = attr(para, "margin-top").and_then(util::parse_length);
            def.space_after = attr(para, "margin-bottom").and_then(util::parse_length);
            def.line_height = attr(para, "line-height").and_then(|v| v.strip_suffix('%')).and_then(|v| v.parse::<f32>().ok()).map(|p| p / 100.0);
            def.break_before = attr(para, "break-before") == Some("page");
            def.shading = util::normalize_color(attr(para, "background-color").unwrap_or(""));
            def.border = attr(para, "border").or_else(|| attr(para, "border-bottom")).filter(|b| *b != "none").unwrap_or("").to_string();
        }
        ctx.styles.insert(name.to_string(), def);
    }
    for list in root.descendants().filter(|n| n.is_element() && n.tag_name().name() == "list-style") {
        let Some(name) = attr(list, "name") else { continue };
        let mut levels = HashMap::new();
        for level in list.children().filter(|n| n.is_element()) {
            let index: u8 = attr(level, "level").and_then(|v| v.parse::<u8>().ok()).unwrap_or(1).saturating_sub(1);
            let entry = match level.tag_name().name() {
                "list-level-style-number" => ListLevel {
                    ordered: true,
                    format: match attr(level, "num-format").unwrap_or("1") {
                        "a" => "lower-alpha",
                        "A" => "upper-alpha",
                        "i" => "lower-roman",
                        "I" => "upper-roman",
                        "가" | "ㄱ" => "hangul",
                        "①" => "circled",
                        _ => "decimal",
                    }
                    .into(),
                    start: attr(level, "start-value").and_then(|v| v.parse().ok()).unwrap_or(1),
                },
                "list-level-style-bullet" => ListLevel {
                    ordered: false,
                    format: match attr(level, "bullet-char").unwrap_or("•") {
                        "◦" | "○" | "o" => "circle",
                        "▪" | "■" => "square",
                        "–" | "-" => "dash",
                        "➢" | "►" | "→" => "arrow",
                        "✓" | "✔" => "check",
                        _ => "disc",
                    }
                    .into(),
                    start: 1,
                },
                _ => continue,
            };
            levels.insert(index, entry);
        }
        ctx.lists.insert(name.to_string(), levels);
    }
}

/// The style and its parents merged.
fn style(ctx: &Ctx, name: &str) -> OdfStyle {
    let mut out = ctx.styles.get(name).cloned().unwrap_or_default();
    let mut parent = out.parent.clone();
    let mut depth = 0;
    while let Some(p) = parent {
        depth += 1;
        let Some(def) = ctx.styles.get(&p) else { break };
        if depth > 10 {
            break;
        }
        if style_from_name(&out.display).is_none() {
            out.display = def.display.clone();
        }
        let m = &mut out.marks;
        m.bold |= def.marks.bold;
        m.italic |= def.marks.italic;
        if m.underline.is_empty() {
            m.underline = def.marks.underline.clone();
        }
        if m.color.is_empty() {
            m.color = def.marks.color.clone();
        }
        if m.size == 0.0 {
            m.size = def.marks.size;
        }
        if m.font.is_empty() {
            m.font = def.marks.font.clone();
        }
        if out.align.is_empty() {
            out.align = def.align.clone();
        }
        if out.list_style.is_none() {
            out.list_style = def.list_style.clone();
        }
        out.break_before |= def.break_before;
        if out.border.is_empty() {
            out.border = def.border.clone();
        }
        parent = def.parent.clone();
    }
    out
}

struct ListCtx {
    style: Option<String>,
    level: u8,
}

fn read_blocks(ctx: &mut Ctx, parent: Node, list: Option<&ListCtx>) -> Vec<Block> {
    let mut blocks = Vec::new();
    for node in parent.children().filter(|n| n.is_element()) {
        match node.tag_name().name() {
            "p" | "h" => {
                let mut para = paragraph(ctx, node);
                if let Some(list) = list {
                    let level = ctx
                        .lists
                        .get(list.style.as_deref().unwrap_or(""))
                        .and_then(|levels| levels.get(&list.level).cloned())
                        .unwrap_or(ListLevel { ordered: false, format: "disc".into(), start: 1 });
                    para.list = Some(ListInfo { ordered: level.ordered, level: list.level, format: level.format, start: level.start, checked: None });
                    para.indent_left = 0.0;
                    para.indent_first = 0.0;
                }
                super::take_task_box(&mut para);
                let empty = para.inlines.is_empty();
                if para.page_break_before {
                    para.page_break_before = false;
                    if !blocks.is_empty() || empty {
                        blocks.push(Block::PageBreak);
                    }
                    if empty {
                        continue;
                    }
                }
                if empty && !para.border.is_empty() && para.style == "p" && para.list.is_none() {
                    blocks.push(Block::Rule);
                    continue;
                }
                blocks.push(Block::Paragraph(para));
            }
            "list" => {
                let style_name = attr(node, "style-name").map(String::from).or_else(|| list.and_then(|l| l.style.clone()));
                let level = list.map(|l| l.level + 1).unwrap_or(0);
                let inner = ListCtx { style: style_name, level };
                for item in node.children().filter(|n| n.is_element() && (n.tag_name().name() == "list-item" || n.tag_name().name() == "list-header")) {
                    blocks.extend(read_blocks(ctx, item, Some(&inner)));
                }
            }
            "table" => blocks.push(Block::Table(read_table(ctx, node))),
            "section" | "index-body" | "deletion" => blocks.extend(read_blocks(ctx, node, list)),
            "table-of-content" => blocks.push(Block::Toc { levels: 3, label: String::new() }),
            "frame" => {
                if let Some(table) = child(node, "table") {
                    blocks.push(Block::Table(read_table(ctx, table)));
                } else if let Some(image) = child(node, "image") {
                    if let Some(inline) = picture(ctx, node, image) {
                        blocks.push(Block::Paragraph(Paragraph::styled("p", vec![inline])));
                    }
                } else if let Some(text_box) = child(node, "text-box") {
                    blocks.extend(read_blocks(ctx, text_box, None));
                }
            }
            _ => {}
        }
    }
    blocks
}

fn paragraph(ctx: &mut Ctx, node: Node) -> Paragraph {
    let style_name = attr(node, "style-name").unwrap_or("");
    let def = style(ctx, style_name);
    let mut para = Paragraph { style: "p".into(), ..Default::default() };
    let mut base = Marks::default();
    if node.tag_name().name() == "h" {
        let level: u8 = attr(node, "outline-level").and_then(|v| v.parse().ok()).unwrap_or(1).clamp(1, 6);
        para.style = format!("h{level}");
    } else if let Some(mapped) = style_from_name(&def.display) {
        para.style = mapped.into();
    } else {
        base = def.marks.clone();
    }
    para.align = def.align.clone();
    para.indent_left = def.indent_left.unwrap_or(0.0);
    para.indent_first = def.indent_first.unwrap_or(0.0);
    if para.style == "p" {
        para.space_before = def.space_before;
        para.space_after = def.space_after;
        para.line_height = def.line_height;
    }
    para.page_break_before = def.break_before;
    para.shading = def.shading;
    para.border = def.border;
    let mut inlines = Vec::new();
    read_inlines(ctx, node, &base, &mut inlines);
    para.inlines = merge_runs(inlines);
    para
}

fn read_inlines(ctx: &mut Ctx, parent: Node, marks: &Marks, out: &mut Vec<Inline>) {
    for node in parent.children() {
        if node.is_text() {
            push_text(out, &util::collapse_spaces(node.text().unwrap_or("")), &ctx.marks(marks));
            continue;
        }
        if !node.is_element() {
            continue;
        }
        match node.tag_name().name() {
            "span" => {
                let def = style(ctx, attr(node, "style-name").unwrap_or(""));
                let mut m = marks.clone();
                let s = &def.marks;
                m.bold |= s.bold;
                m.italic |= s.italic;
                m.strike |= s.strike;
                m.sup |= s.sup;
                m.sub |= s.sub;
                m.small_caps |= s.small_caps;
                m.caps |= s.caps;
                for (dst, src) in [(&mut m.underline, &s.underline), (&mut m.color, &s.color), (&mut m.highlight, &s.highlight), (&mut m.font, &s.font)] {
                    if !src.is_empty() {
                        *dst = src.clone();
                    }
                }
                if s.size > 0.0 {
                    m.size = s.size;
                }
                read_inlines(ctx, node, &m, out);
            }
            "a" => {
                let mut m = marks.clone();
                m.link = attr(node, "href").unwrap_or("").to_string();
                read_inlines(ctx, node, &m, out);
            }
            "s" => {
                let count: usize = attr(node, "c").and_then(|v| v.parse().ok()).unwrap_or(1);
                push_text(out, &" ".repeat(count.min(200)), &ctx.marks(marks));
            }
            "tab" => out.push(Inline::Tab),
            "line-break" => out.push(Inline::Break),
            "page-number" => out.push(Inline::Field { field: "page".into() }),
            "page-count" => out.push(Inline::Field { field: "pages".into() }),
            "date" => out.push(Inline::Field { field: "date".into() }),
            "time" => out.push(Inline::Field { field: "time".into() }),
            "title" => out.push(Inline::Field { field: "title".into() }),
            "author-name" | "initial-creator" => out.push(Inline::Field { field: "author".into() }),
            "file-name" => out.push(Inline::Field { field: "filename".into() }),
            "note" => {
                let endnote = attr(node, "note-class") == Some("endnote");
                ctx.notes += 1;
                let id = format!("{}", ctx.notes);
                let blocks = child(node, "note-body").map(|body| read_blocks(ctx, body, None)).unwrap_or_default();
                let note = Note { id: id.clone(), blocks };
                if endnote {
                    ctx.doc.endnotes.push(note);
                } else {
                    ctx.doc.footnotes.push(note);
                }
                out.push(Inline::Note { id, endnote });
            }
            "annotation" => {
                let id = format!("c{}", ctx.doc.comments.len() + 1);
                let author = node.children().find(|n| n.tag_name().name() == "creator").and_then(|n| n.text()).unwrap_or("").to_string();
                let date = node.children().find(|n| n.tag_name().name() == "date").and_then(|n| n.text()).unwrap_or("").to_string();
                let text = node.children().filter(|n| n.tag_name().name() == "p").map(|p| p.descendants().filter_map(|t| t.text()).collect::<String>()).collect::<Vec<_>>().join("\n");
                ctx.doc.comments.push(Comment { id: id.clone(), author, date, text, ..Default::default() });
                // A named annotation covers the text up to its annotation-end.
                if let Some(name) = attr(node, "name") {
                    ctx.open_comment = Some(id);
                    let _ = name;
                }
            }
            "annotation-end" => ctx.open_comment = None,
            "change-start" => {
                if let Some((false, change, _)) = attr(node, "change-id").and_then(|id| ctx.changes.get(id)).cloned() {
                    ctx.open_change = Some(change);
                }
            }
            "change-end" => ctx.open_change = None,
            "change" => {
                if let Some((true, change, removed)) = attr(node, "change-id").and_then(|id| ctx.changes.get(id)).cloned() {
                    let mut m = marks.clone();
                    m.del = Some(change);
                    push_text(out, &removed, &m);
                }
            }
            "frame" => {
                if let Some(image) = child(node, "image") {
                    if let Some(inline) = picture(ctx, node, image) {
                        out.push(inline);
                    }
                }
            }
            "soft-page-break" | "bookmark" | "bookmark-start" | "bookmark-end" | "reference-mark" => {}
            _ => read_inlines(ctx, node, marks, out),
        }
    }
}

fn picture(ctx: &mut Ctx, frame: Node, image: Node) -> Option<Inline> {
    let href = attr(image, "href")?;
    let src = if href.starts_with("data:") {
        href.to_string()
    } else if let Some(bytes) = ctx.zip.bytes(href) {
        util::data_url(&bytes, &href.to_ascii_lowercase())
    } else if let Some(data) = child(image, "binary-data").and_then(|b| b.text()) {
        use base64::Engine;
        let bytes = base64::engine::general_purpose::STANDARD.decode(data.split_whitespace().collect::<String>()).ok()?;
        util::data_url(&bytes, "")
    } else {
        return None;
    };
    let len = |name: &str| attr(frame, name).and_then(util::parse_length).map(util::round2).unwrap_or(0.0);
    let float = match attr(frame, "anchor-type") {
        Some("paragraph" | "char") if attr(frame, "x").is_some() => "left".to_string(),
        _ => String::new(),
    };
    Some(Inline::Image(Image { src, width: len("width"), height: len("height"), alt: attr(frame, "name").unwrap_or("").into(), float, caption: String::new(), ..Default::default() }))
}

fn read_table(ctx: &mut Ctx, node: Node) -> Table {
    let mut table = Table { borders: "grid".into(), ..Default::default() };
    let mut rows = Vec::new();
    fn collect<'a, 'i>(node: Node<'a, 'i>, rows: &mut Vec<(Node<'a, 'i>, bool)>, header: bool) {
        for n in node.children().filter(|n| n.is_element()) {
            match n.tag_name().name() {
                "table-row" => rows.push((n, header)),
                "table-header-rows" => collect(n, rows, true),
                "table-rows" | "table-row-group" => collect(n, rows, header),
                _ => {}
            }
        }
    }
    collect(node, &mut rows, false);
    for (tr, header) in rows {
        if header {
            table.header_rows += 1;
        }
        let mut row = Row::default();
        for tc in tr.children().filter(|n| n.is_element() && n.tag_name().name() == "table-cell") {
            let repeat: usize = attr(tc, "number-columns-repeated").and_then(|v| v.parse().ok()).unwrap_or(1).min(64);
            let cell = Cell {
                colspan: attr(tc, "number-columns-spanned").and_then(|v| v.parse().ok()).unwrap_or(1),
                rowspan: attr(tc, "number-rows-spanned").and_then(|v| v.parse().ok()).unwrap_or(1),
                blocks: read_blocks(ctx, tc, None),
                shading: style(ctx, attr(tc, "style-name").unwrap_or("")).shading,
                ..Default::default()
            };
            for _ in 0..repeat {
                row.cells.push(cell.clone());
            }
        }
        table.rows.push(row);
    }
    table
}
