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
    column_before: bool,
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
    /// The paragraph read last starts a new column.
    column_break: bool,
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
    /// Graphic styles: (parent, graphic properties by local name).
    graphics: HashMap<String, (Option<String>, HashMap<String, String>)>,
    /// Tables in frames the text goes around, met in the paragraph being read: they go before it.
    floating: Vec<Table>,
    /// A display equation's line met in the paragraph being read (a formula named so by MyOmniDocs).
    display_line: Option<DisplayLine>,
    /// The paragraph just read is such a line: (joins the paragraph before, joins the one after).
    line_joins: Option<(bool, bool)>,
    /// Column widths (pt) by table-column style.
    columns: HashMap<String, f32>,
    /// The space above and below a paragraph whose styles say none (the default paragraph style's).
    default_spacing: (f32, f32),
}

/// What a display equation's name says: MyOmniDocs writes a paragraph with display equations as one
/// paragraph per line, each equation alone on its line, and names the equations so.
#[derive(Clone, Copy)]
struct DisplayLine {
    before: bool,
    after: bool,
    dist: f32,
    /// The alignment of a paragraph of display equations only ("default": none of its own).
    paragraph: Option<&'static str>,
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
    let mut ctx = Ctx { column_break: false, zip, styles: HashMap::new(), lists: HashMap::new(), doc: Document::new(), notes: 0, changes: HashMap::new(), open_change: None, open_comment: None, graphics: HashMap::new(), floating: Vec::new(), display_line: None, line_joins: None, columns: HashMap::new(), default_spacing: (0.0, 0.0) };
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
    ctx.doc.keep_chain_names();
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
    for default in root.descendants().filter(|n| n.tag_name().name() == "default-style" && attr(*n, "family") == Some("paragraph")) {
        if let Some(para) = child(default, "paragraph-properties") {
            let len = |name: &str| attr(para, name).and_then(util::parse_length).map(tenth);
            ctx.default_spacing = (len("margin-top").unwrap_or(ctx.default_spacing.0), len("margin-bottom").unwrap_or(ctx.default_spacing.1));
        }
    }
    for style in root.descendants().filter(|n| n.is_element() && n.tag_name().name() == "style") {
        let Some(name) = attr(style, "name") else { continue };
        if let Some(graphic) = child(style, "graphic-properties") {
            let props = graphic.attributes().map(|a| (a.name().to_string(), a.value().to_string())).collect();
            ctx.graphics.insert(name.to_string(), (attr(style, "parent-style-name").map(String::from), props));
        }
        if let Some(width) = child(style, "table-column-properties").and_then(|c| attr(c, "column-width")).and_then(util::parse_length) {
            ctx.columns.insert(name.to_string(), tenth(width));
        }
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
        // A table's place in the text column (its own family: no paragraph properties).
        if let Some(table) = child(style, "table-properties") {
            def.align = match attr(table, "align").unwrap_or("") {
                "center" => "center",
                "right" => "right",
                _ => "",
            }
            .into();
        }
        if let Some(para) = child(style, "paragraph-properties") {
            def.align = match attr(para, "text-align").unwrap_or("") {
                "center" => "center",
                "end" | "right" => "right",
                "justify" => "justify",
                _ => "",
            }
            .into();
            // (To a tenth of a point: other programs keep lengths in cm, and 12pt comes back as 11.99pt.)
            def.indent_left = attr(para, "margin-left").and_then(util::parse_length).map(tenth);
            def.indent_first = attr(para, "text-indent").and_then(util::parse_length).map(tenth);
            def.space_before = attr(para, "margin-top").and_then(util::parse_length).map(tenth);
            def.space_after = attr(para, "margin-bottom").and_then(util::parse_length).map(tenth);
            def.line_height = attr(para, "line-height").and_then(|v| v.strip_suffix('%')).and_then(|v| v.parse::<f32>().ok()).map(|p| p / 100.0);
            def.break_before = attr(para, "break-before") == Some("page");
            def.column_before = attr(para, "break-before") == Some("column");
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

/// The space above and below a paragraph of this style without its own: its parents' (or the default).
fn inherited_spacing(ctx: &Ctx, name: &str) -> (f32, f32) {
    let (mut before, mut after) = (None, None);
    let mut at = ctx.styles.get(name).and_then(|s| s.parent.clone());
    for _ in 0..10 {
        let Some(def) = at.as_ref().and_then(|p| ctx.styles.get(p)) else { break };
        before = before.or(def.space_before);
        after = after.or(def.space_after);
        at = def.parent.clone();
    }
    (before.unwrap_or(ctx.default_spacing.0), after.unwrap_or(ctx.default_spacing.1))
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
        out.column_before |= def.column_before;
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
    // The paragraph read last goes on in the next one (its display equation has text after it), and
    // it began with a display equation (its alignment is that of the text after it).
    let mut join_next = false;
    let mut opened_by_line = false;
    // The space the styles of the paragraph read last give it anyway (above, below).
    let mut last_inherited = (0.0, 0.0);
    for node in parent.children().filter(|n| n.is_element()) {
        match node.tag_name().name() {
            "p" | "h" => {
                let mut para = paragraph(ctx, node);
                if std::mem::take(&mut ctx.column_break) {
                    blocks.push(Block::ColumnBreak);
                    if para.inlines.is_empty() {
                        continue;
                    }
                }
                let joins = ctx.line_joins.take();
                // Tables the text goes around (in frames anchored in this paragraph) come before it; a
                // paragraph that only held them goes.
                let floating = std::mem::take(&mut ctx.floating);
                let held = !floating.is_empty();
                blocks.extend(floating.into_iter().map(Block::Table));
                if held && para.inlines.is_empty() && list.is_none() {
                    continue;
                }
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
                // The lines of one paragraph with display equations: one paragraph again.
                let joined = joins.is_some_and(|j| j.0) || join_next;
                join_next = joins.is_some_and(|j| j.1);
                let inherited = inherited_spacing(ctx, attr(node, "style-name").unwrap_or(""));
                if joined {
                    if let Some(Block::Paragraph(last)) = blocks.last_mut() {
                        if opened_by_line && joins.is_none() {
                            last.align = para.align.clone();
                            opened_by_line = false;
                        }
                        // The space around the paragraph is its first line's and last line's (other
                        // programs write out the space the lines have anyway: it is no space of its own).
                        let own = |v: Option<f32>, anyway: f32| v.filter(|v| (v - anyway).abs() >= 0.05);
                        last.space_before = own(last.space_before, last_inherited.0);
                        last.inlines.extend(para.inlines);
                        last.space_after = own(para.space_after, inherited.1);
                        continue;
                    }
                }
                opened_by_line = joins.is_some();
                last_inherited = inherited;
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
    // (The spacing of text in table cells is the cell style's, not the paragraph's own.)
    if para.style == "p" && style_name != "Table_20_Contents" {
        // A space the styles it comes from give anyway is none of its own (both are written out,
        // as LibreOffice needs them).
        let anyway = inherited_spacing(ctx, style_name);
        para.space_before = def.space_before.filter(|v| (v - anyway.0).abs() >= 0.05);
        para.space_after = def.space_after.filter(|v| (v - anyway.1).abs() >= 0.05);
        para.line_height = def.line_height;
    }
    para.page_break_before = def.break_before;
    ctx.column_break = def.column_before;
    para.shading = def.shading;
    para.border = def.border;
    let mut inlines = Vec::new();
    ctx.display_line = None;
    read_inlines(ctx, node, &base, &mut inlines);
    para.inlines = super::docx::without_display_breaks(merge_runs(inlines));
    // A display equation alone on its line: aligned as its paragraph is.
    if let Some(line) = ctx.display_line.take() {
        if let [Inline::Equation { tex, .. }] = para.inlines.as_slice() {
            let align = match para.align.as_str() {
                "center" => "center",
                "right" => "right",
                _ => "left",
            };
            para.inlines = vec![Inline::Equation { tex: tex.clone(), place: Place::new("topBottom", align, 0.0, 0.0, line.dist) }];
            if let Some(own) = line.paragraph {
                para.align = own.into();
            }
            ctx.line_joins = Some((line.before, line.after));
        }
    }
    para
}

fn read_inlines(ctx: &mut Ctx, parent: Node, marks: &Marks, out: &mut Vec<Inline>) {
    for node in in_name_order(parent) {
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
            "database-display" => {
                if let Some(name) = attr(node, "column-name").filter(|n| !n.is_empty()) {
                    out.push(Inline::Field { field: format!("merge:{name}") });
                }
            }
            "database-next" => out.push(Inline::Field { field: "mergenext".into() }),
            "database-row-number" => out.push(Inline::Field { field: "mergerec".into() }),
            "conditional-text" => {
                // ooow:[.Field] == "value": a merge condition; anything else shows its current text.
                let condition = attr(node, "condition").unwrap_or("");
                let parsed = condition.split_once("[.").and_then(|(_, rest)| rest.split_once(']')).map(|(field, rest)| {
                    let rest = rest.trim();
                    let op = ["==", "!=", "<=", ">=", "<", ">"].into_iter().find(|o| rest.starts_with(o)).unwrap_or("==");
                    let value = rest[op.len()..].trim().trim_matches('"').to_string();
                    let op = match op {
                        "==" => "=",
                        "!=" => "<>",
                        other => other,
                    };
                    let (op, value) = match (op, value.is_empty()) {
                        ("=", true) => ("empty", String::new()),
                        ("<>", true) => ("notEmpty", String::new()),
                        (op, _) => (op, value),
                    };
                    crate::merge::IfField { field: field.to_string(), op: op.into(), value, then: attr(node, "string-value-if-true").unwrap_or("").into(), otherwise: attr(node, "string-value-if-false").unwrap_or("").into() }
                });
                match parsed {
                    Some(f) => out.push(Inline::Field { field: f.code() }),
                    None => out.push(Inline::text(&node.text().unwrap_or("").to_string())),
                }
            }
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
            "frame" | "g" if graphic_object(ctx, node).is_some() => {
                if let Some(inline) = graphic_object(ctx, node) {
                    out.push(inline);
                }
            }
            "frame" => {
                if let Some(inline) = child(node, "object").and_then(|object| formula(ctx, node, object)) {
                    out.push(inline);
                } else if let Some(image) = child(node, "image") {
                    if let Some(inline) = picture(ctx, node, image) {
                        out.push(inline);
                    }
                } else if let Some(text_box) = child(node, "text-box") {
                    let kids: Vec<Node> = text_box.children().filter(|n| n.is_element()).collect();
                    let tables: Vec<Node> = kids.iter().copied().filter(|n| n.tag_name().name() == "table").collect();
                    let plain = |n: &Node| matches!(n.tag_name().name(), "p" | "h") && !n.descendants().any(|d| matches!(d.tag_name().name(), "frame" | "custom-shape" | "line" | "note"));
                    if let Some(equation) = boxed_formula(ctx, node, &kids) {
                        // An equation the text goes around: in a text frame of its own, as Word has it.
                        out.push(equation);
                    } else if tables.len() == 1 && kids.iter().all(|n| n.tag_name().name() == "table" || (plain(n) && n.descendants().all(|d| d.text().is_none_or(|t| t.trim().is_empty())))) {
                        // A table in a frame the text goes around.
                        let place = place_of(ctx, node);
                        // (The paragraphs of its cells must not take the tables met before it.)
                        let waiting = std::mem::take(&mut ctx.floating);
                        let mut table = read_table(ctx, tables[0]);
                        ctx.floating = waiting;
                        if place.wrap == "square" {
                            table.wrap = "square".into();
                            table.align = place.align.clone();
                            table.dist = place.dist;
                        } else if place.align == "center" || place.align == "right" {
                            table.align = place.align.clone();
                        }
                        ctx.floating.push(table);
                    } else if kids.iter().all(plain) {
                        out.push(text_box_shape(ctx, node, &kids));
                    } else {
                        read_inlines(ctx, text_box, marks, out);
                    }
                }
            }
            "custom-shape" | "line" | "rect" | "ellipse" => out.push(drawn_shape(ctx, node)),
            "soft-page-break" | "bookmark" | "bookmark-start" | "bookmark-end" | "reference-mark" => {}
            _ => read_inlines(ctx, node, marks, out),
        }
    }
}

/// A chart, diagram or drawing kept as data: a frame or group with MyOmniDocs's data, a frame with a
/// chart object, or a group of plain lines, paths and outlines.
fn graphic_object(ctx: &mut Ctx, node: Node) -> Option<Inline> {
    use crate::graphics;
    let group = node.tag_name().name() == "g";
    let graphic = match graphics::read_odf_data(node) {
        Some(g) => g,
        None if group => Graphic { kind: "drawing".into(), data: graphics::read_drawing_odf(node)? },
        None => {
            let href = attr(child(node, "object")?, "href")?;
            let path = href.trim_start_matches("./").trim_end_matches('/');
            let xml = ctx.zip.text(&format!("{path}/content.xml"))?;
            if !xml.contains("chart:chart") {
                return None;
            }
            Graphic { kind: "chart".into(), data: (graphics::hooks()?.read_chart_object)(&xml)? }
        }
    };
    let mut image = match child(node, "image").and_then(|image| picture(ctx, node, image)) {
        Some(Inline::Image(image)) => image,
        _ => {
            let len = |name: &str| attr(node, name).and_then(util::parse_length).map(tenth);
            let mut image = Image { alt: child(node, "desc").and_then(|d| d.text()).unwrap_or("").to_string(), ..Default::default() };
            image.width = len("width").unwrap_or(0.0);
            image.height = len("height").unwrap_or(0.0);
            if group {
                let own = |name: &str| node.attribute((graphics::NS_OMD, name)).and_then(|v| v.parse::<f32>().ok());
                let (_, b) = graphics::strokes(&graphic.data);
                image.width = own("width").unwrap_or((b[2] - b[0]) as f32);
                image.height = own("height").unwrap_or((b[3] - b[1]) as f32);
            }
            let place = place_of(ctx, node);
            image.set_placement(&place.wrap, &place.align);
            if !place.is_inline() {
                // A group's members carry its offset.
                let first = node.children().find(|n| n.is_element());
                let at = |name: &str| first.and_then(|f| attr(f, name).or_else(|| attr(f, &format!("{name}1")))).and_then(util::parse_length).map(tenth);
                image.x = if group { at("x").unwrap_or(0.0) } else { place.x };
                image.y = if group { at("y").unwrap_or(0.0) } else { place.y };
                image.dist = place.dist;
                if group {
                    // (The first member's offset includes its own place in the drawing.)
                    let (list, b) = graphics::strokes(&graphic.data);
                    if let Some(s) = list.first() {
                        let sx = image.width as f64 / (b[2] - b[0]).max(1.0);
                        let sy = image.height as f64 / (b[3] - b[1]).max(1.0);
                        let mx = s.points.iter().map(|p| p.0).fold(f64::MAX, f64::min);
                        let my = s.points.iter().map(|p| p.1).fold(f64::MAX, f64::min);
                        image.x = tenth(image.x - ((mx - b[0]) * sx) as f32);
                        image.y = tenth(image.y - ((my - b[1]) * sy) as f32);
                    }
                    if !matches!(place.wrap.as_str(), "behind" | "front") {
                        image.x = 0.0;
                    }
                }
            }
            image
        }
    };
    if image.src.is_empty() {
        image.src = graphics::picture_for(&graphic);
    }
    image.graphic = Some(graphic);
    Some(Inline::Image(image))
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
    let len = |name: &str| attr(frame, name).and_then(util::parse_length).map(tenth).unwrap_or(0.0);
    let place = place_of(ctx, frame);
    // Its description is its alternative text; a name is one only when it is not just a number.
    let name = attr(frame, "name").unwrap_or("");
    let alt = match child(frame, "desc").and_then(|d| d.text()) {
        Some(desc) if !desc.trim().is_empty() => desc.to_string(),
        _ if object_number(frame).is_some() => String::new(),
        _ => name.to_string(),
    };
    let mut image = Image { src, width: len("width"), height: len("height"), alt, ..Default::default() };
    image.set_placement(&place.wrap, &place.align);
    if !place.is_inline() {
        image.x = place.x;
        image.y = place.y;
        image.dist = place.dist;
    }
    Some(Inline::Image(image))
}

/// A length to a tenth of a point: other programs keep lengths in cm or inches, and 6pt comes back as
/// 6.01pt from them.
fn tenth(pt: f32) -> f32 {
    (pt * 10.0).round() / 10.0
}

/// A graphic property of a style (or of the styles it comes from).
fn graphic(ctx: &Ctx, style: &str, name: &str) -> Option<String> {
    let mut at = Some(style.to_string());
    for _ in 0..10 {
        let Some((parent, props)) = at.as_ref().and_then(|s| ctx.graphics.get(s)) else { break };
        if let Some(value) = props.get(name) {
            return Some(value.clone());
        }
        at = parent.clone();
    }
    None
}

/// Where a frame or shape sits in the text, from its anchor and its graphic style.
fn place_of(ctx: &Ctx, frame: Node) -> Place {
    if matches!(attr(frame, "anchor-type"), None | Some("as-char")) {
        return Place::default();
    }
    let style = attr(frame, "style-name").unwrap_or("");
    let g = |name: &str| graphic(ctx, style, name);
    let wrap_text = g("wrap");
    let wrap = match wrap_text.as_deref() {
        Some("run-through") => {
            if g("run-through").as_deref() == Some("background") {
                "behind"
            } else {
                "front"
            }
        }
        Some("none") => "topBottom",
        _ => "square",
    };
    let align = match (g("horizontal-pos").as_deref(), wrap_text.as_deref()) {
        (Some("center"), _) => "center",
        (Some("right" | "outside"), _) => "right",
        // Text on its left only: the frame is on the right.
        (Some("from-left" | "from-inside") | None, Some("left")) => "right",
        _ => "left",
    };
    let len = |name: &str| attr(frame, name).or_else(|| attr(frame, &format!("{name}1"))).and_then(util::parse_length).map(tenth).unwrap_or(0.0);
    // (The largest margin: MyOmniDocs and Word put no distance on the column edge's side.)
    let dist = ["margin-left", "margin-right", "margin-top", "margin-bottom"].iter().filter_map(|m| g(m).and_then(|v| util::parse_length(&v))).map(tenth).fold(None, |a: Option<f32>, v| Some(a.map_or(v, |a| a.max(v)))).unwrap_or(0.0);
    Place::new(wrap, align, len("x"), len("y"), dist)
}

/// An embedded formula (MathML; the TeX it was typed in when it is kept) as an equation.
fn formula(ctx: &mut Ctx, frame: Node, object: Node) -> Option<Inline> {
    let converted = match object.descendants().find(|n| n.tag_name().name() == "math") {
        Some(math) => crate::math::mathml_to_tex(math),
        None => {
            let href = attr(object, "href")?;
            let path = href.trim_start_matches("./").trim_end_matches('/');
            let xml = ctx.zip.text(&format!("{path}/content.xml"))?;
            let doc = util::parse_xml(&xml).ok()?;
            let math = doc.descendants().find(|n| n.tag_name().name() == "math")?;
            crate::math::mathml_to_tex(math)
        }
    };
    // The TeX it was typed in rides in its description (other programs keep that, not a TeX
    // annotation): it is the formula while the formula says the same.
    let typed = child(frame, "desc").and_then(|d| d.text()).unwrap_or("").trim();
    let tex = if !typed.is_empty() && crate::math::same_formula(typed, &converted) { typed.to_string() } else { converted };
    if tex.is_empty() {
        return None;
    }
    let name = attr(frame, "name").unwrap_or("");
    if let Some((_, mark)) = name.split_once(" (display") {
        let dist = mark.split_once("space ").and_then(|(_, v)| util::parse_length(v.trim_end_matches(')'))).unwrap_or(6.0);
        let paragraph = mark.split_once("paragraph ").map(|(_, v)| match v.trim_end_matches(')') {
            "center" => "center",
            "right" => "right",
            "justify" => "justify",
            "left" => "left",
            _ => "",
        });
        ctx.display_line = Some(DisplayLine { before: mark.contains("text before"), after: mark.contains("after"), dist: tenth(dist), paragraph });
    }
    Some(Inline::Equation { tex, place: place_of(ctx, frame) })
}

/// A text frame that holds only a formula: the equation, placed as the frame is.
fn boxed_formula(ctx: &mut Ctx, frame: Node, kids: &[Node]) -> Option<Inline> {
    let [p] = kids else { return None };
    if p.tag_name().name() != "p" || p.children().any(|n| n.is_text() && !n.text().unwrap_or("").trim().is_empty()) {
        return None;
    }
    let inner: Vec<Node> = p.children().filter(|n| n.is_element() && n.tag_name().name() != "soft-page-break").collect();
    let [inner] = inner.as_slice() else { return None };
    let object = (inner.tag_name().name() == "frame").then(|| child(*inner, "object")).flatten()?;
    match formula(ctx, *inner, object)? {
        Inline::Equation { tex, .. } => Some(Inline::Equation { tex, place: place_of(ctx, frame) }),
        _ => None,
    }
}

/// The nodes in a paragraph, objects at one place in the text in the order of the numbers in their
/// names: MyOmniDocs numbers them in document order, and other programs write text frames first.
fn in_name_order<'a, 'i>(parent: Node<'a, 'i>) -> Vec<Node<'a, 'i>> {
    let mut nodes: Vec<Node> = parent.children().collect();
    let mut i = 0;
    while i < nodes.len() {
        let mut j = i;
        while j < nodes.len() && object_number(nodes[j]).is_some() {
            j += 1;
        }
        nodes[i..j].sort_by_key(|n| object_number(*n));
        i = j.max(i + 1);
    }
    nodes
}

/// The number in the name MyOmniDocs gives an object ("Shape 12", "Equation 3 (display)").
fn object_number(node: Node) -> Option<u32> {
    if !matches!(node.tag_name().name(), "frame" | "g" | "custom-shape" | "line" | "rect" | "ellipse") {
        return None;
    }
    let name = attr(node, "name")?;
    let rest = ["Equation box ", "Table frame ", "Text box ", "Equation ", "Image ", "Shape ", "Line "].iter().find_map(|p| name.strip_prefix(p))?;
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    let tail = &rest[digits.len()..];
    if digits.is_empty() || !(tail.is_empty() || tail.starts_with(" (display")) {
        return None;
    }
    digits.parse().ok()
}

/// The fill and line of a drawn shape or frame: (fill, stroke, stroke width).
fn fill_and_line(ctx: &Ctx, node: Node, frame: bool) -> (String, String, f32) {
    let style = attr(node, "style-name").unwrap_or("");
    let g = |name: &str| graphic(ctx, style, name);
    let mut fill = match g("fill").as_deref() {
        Some("none") => String::new(),
        _ => util::normalize_color(&g("fill-color").unwrap_or_default()),
    };
    if fill.is_empty() && frame && g("fill").as_deref() != Some("none") {
        fill = util::normalize_color(&g("background-color").unwrap_or_default());
    }
    if frame {
        // A text frame's line is its border: "0.75pt solid #000000".
        let border = g("border").unwrap_or_default();
        if border.is_empty() || border == "none" {
            return (fill, String::new(), 0.0);
        }
        let width = border.split_whitespace().find_map(util::parse_length).unwrap_or(0.75);
        let color = border.split_whitespace().map(util::normalize_color).find(|c| !c.is_empty()).unwrap_or_else(|| "#000000".into());
        return (fill, color, tenth(width));
    }
    if g("stroke").as_deref() == Some("none") {
        return (fill, String::new(), 0.0);
    }
    let color = util::normalize_color(&g("stroke-color").unwrap_or_default());
    let width = g("stroke-width").and_then(|w| util::parse_length(&w)).map(tenth).unwrap_or(0.75);
    (fill, if color.is_empty() { "#000000".into() } else { color }, if width > 0.0 { width } else { 0.75 })
}

fn plain_text(paragraphs: &[Node]) -> String {
    paragraphs
        .iter()
        .map(|p| {
            p.descendants()
                .map(|n| match n.tag_name().name() {
                    "s" => " ".repeat(attr(n, "c").and_then(|c| c.parse().ok()).unwrap_or(1usize).min(200)),
                    "tab" => "\t".into(),
                    _ if n.is_text() => n.text().unwrap_or("").to_string(),
                    _ => String::new(),
                })
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// A text frame that holds only text: a text box.
fn text_box_shape(ctx: &Ctx, frame: Node, paragraphs: &[Node]) -> Inline {
    let len = |name: &str| attr(frame, name).and_then(util::parse_length).map(tenth).unwrap_or(0.0);
    let (fill, stroke, stroke_width) = fill_and_line(ctx, frame, true);
    // Linked text boxes: the frame's name and the name of the frame its text runs on into.
    let next = child(frame, "text-box").and_then(|t| attr(t, "chain-next-name")).unwrap_or("").to_string();
    let name = attr(frame, "name").unwrap_or("").to_string();
    Inline::Shape(Shape { kind: "textbox".into(), width: len("width"), height: len("height"), fill, stroke, stroke_width, text: plain_text(paragraphs), float: String::new(), place: place_of(ctx, frame), name, next, ..Default::default() })
}

/// A drawn shape: its kind from its geometry.
fn drawn_shape(ctx: &Ctx, node: Node) -> Inline {
    let len = |name: &str| attr(node, name).and_then(util::parse_length).map(tenth).unwrap_or(0.0);
    let paragraphs: Vec<Node> = node.children().filter(|n| n.is_element() && matches!(n.tag_name().name(), "p" | "h")).collect();
    let (fill, stroke, stroke_width) = fill_and_line(ctx, node, false);
    let (kind, width, height) = match node.tag_name().name() {
        "line" => ("line", tenth((len("x2") - len("x1")).abs()), tenth((len("y2") - len("y1")).abs())),
        "ellipse" => ("ellipse", len("width"), len("height")),
        "rect" => ("rect", len("width"), len("height")),
        _ => {
            let geometry = child(node, "enhanced-geometry").and_then(|g| attr(g, "type")).unwrap_or("rectangle");
            let kind = match geometry {
                "round-rectangle" | "round-quadrat" => "roundrect",
                "ellipse" | "circle" => "ellipse",
                "isosceles-triangle" => "triangle",
                "diamond" => "diamond",
                "right-arrow" => "arrow",
                "star5" => "star",
                "round-rectangular-callout" | "rectangular-callout" => "callout",
                "hexagon" => "hexagon",
                "heart" => "heart",
                "cloud" => "cloud",
                other => crate::shapes::kind_of_preset(other).unwrap_or("rect"),
            };
            (kind, len("width"), len("height"))
        }
    };
    Inline::Shape(Shape { kind: kind.into(), width, height, fill, stroke, stroke_width, text: plain_text(&paragraphs), float: String::new(), place: place_of(ctx, node), ..Default::default() })
}

fn read_table(ctx: &mut Ctx, node: Node) -> Table {
    let mut table = Table { borders: "grid".into(), ..Default::default() };
    table.align = ctx.styles.get(attr(node, "style-name").unwrap_or("")).map(|s| s.align.clone()).unwrap_or_default();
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
    // The column widths, as Word's grid gives them.
    fn columns<'a, 'i>(node: Node<'a, 'i>, out: &mut Vec<Node<'a, 'i>>) {
        for n in node.children().filter(|n| n.is_element()) {
            match n.tag_name().name() {
                "table-column" => out.push(n),
                "table-columns" | "table-header-columns" | "table-column-group" => columns(n, out),
                _ => {}
            }
        }
    }
    let mut cols = Vec::new();
    columns(node, &mut cols);
    let widths: Vec<Option<f32>> = cols
        .iter()
        .flat_map(|c| {
            let repeat: usize = attr(*c, "number-columns-repeated").and_then(|v| v.parse().ok()).unwrap_or(1).min(64);
            std::iter::repeat_n(attr(*c, "style-name").and_then(|s| ctx.columns.get(s)).copied(), repeat)
        })
        .collect();
    if !widths.is_empty() && widths.iter().all(Option::is_some) {
        table.widths = widths.into_iter().flatten().collect();
    }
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
