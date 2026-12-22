//! OpenDocument text (.odt) and presentations (.odp): from any office suite.

#[path = "odt_object.rs"]
mod object;

use super::{merge_runs, push_text, style_from_name};
use crate::model::*;
use crate::odfx;
use crate::pagex::SectionParts;
use crate::util::{self, attr, child, Node, ZipIn};
use std::collections::HashMap;

#[derive(Default, Clone)]
struct OdfStyle {
    /// The named style of the model it is (odfstyles.rs), as the file says it whole, and the style after it.
    id: Option<String>,
    spec: Option<StyleSpec>,
    next: Option<String>,
    /// Bold, italic, underline where it says yes or no; a size in parts of its parent's.
    said: [Option<bool>; 3],
    scale: f32,
    /// A style of letters.
    text: bool,
    /// A ruby style that puts the small text below.
    ruby_under: bool,
    /// A cell style: shading, vertical alignment, borders (top, right, bottom, left), and the rest.
    cell: Option<(String, String, Vec<String>, crate::objx::CellX)>,
    /// A table style's finer look, and the finer look of a paragraph (its x, border and align).
    table: crate::objx::TableX,
    para: Paragraph,
    /// The first number of the page this style starts; a section's finer setup; a row's height.
    page_number: Option<u32>,
    section: Option<PageSetup>,
    shares: Vec<[f32; 3]>,
    row_height: f32,
    keep_rows: bool,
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
    /// The page this style starts (a master page), and the columns of a section's style.
    master_page: Option<String>,
    columns: Option<Columns>,
    shading: String,
    border: String,
    list_style: Option<String>,
}

/// A section's columns: their number, the gap (mm) and whether there is a line between them.
#[derive(Clone, Copy, PartialEq)]
struct Columns {
    count: u8,
    gap: f32,
    line: bool,
    /// The line's kind (its place in pagex::COLUMN_RULES), width (pt; 0: the usual) and colour (rgb; None: black).
    rule: (u8, f32, Option<u32>),
}

impl Columns {
    /// The look of the line between the columns into a page.
    fn rule_into(&self, page: &mut PageSetup) {
        let (kind, width, color) = self.rule;
        page.x.column_rule_style = crate::pagex::COLUMN_RULES.get(usize::from(kind)).map_or("", |k| k.0).into();
        page.x.column_rule_width = width;
        page.x.column_rule_color = color.map(|c| format!("#{c:06x}")).unwrap_or_default();
    }
}

/// The sections of the body as it is read: breaks go in where the page setup changes.
#[derive(Default)]
struct Flow {
    /// The setup of the section being read.
    page: PageSetup,
    /// Text of this section has been read.
    started: bool,
    /// After a text section: the setup of the text after it.
    after: Option<PageSetup>,
    /// Page setups by master page.
    masters: HashMap<String, PageSetup>,
}

impl Flow {
    /// The next section has this setup: the break that ends the one being read. While nothing of
    /// that has been read, the setup is this very section's (it starts where it did).
    fn change(&mut self, page: PageSetup) -> Option<Block> {
        self.after = None;
        let old = std::mem::replace(&mut self.page, page);
        if !std::mem::take(&mut self.started) {
            self.page.continuous = old.continuous;
            return None;
        }
        Some(Block::SectionBreak { page: old })
    }

    /// Text follows: the break after a text section that ended before it.
    fn text(&mut self) -> Option<Block> {
        let out = self.after.take().and_then(|page| self.change(page));
        self.started = true;
        out
    }
}

/// Whether the children of this node are the body's own flow (not a cell's, a note's, a list's …).
fn is_flow(node: Node) -> bool {
    let mut at = Some(node);
    while let Some(n) = at {
        match n.tag_name().name() {
            "section" if child(n, "section-source").is_none() => at = n.parent(),
            "text" => return n.parent().is_some_and(|p| p.tag_name().name() == "body"),
            _ => return false,
        }
    }
    false
}

#[derive(Default, Clone)]
struct ListLevel {
    ordered: bool,
    format: String,
    start: u32,
}

struct Ctx {
    flow: Flow,
    /// The watermark met in a header.
    watermark: Option<(String, crate::pagex::Watermark)>,
    /// The paragraph read last starts a new column.
    column_break: bool,
    zip: ZipIn,
    styles: HashMap<String, OdfStyle>,
    lists: HashMap<String, HashMap<u8, ListLevel>>,
    doc: Document,
    notes: u32,
    /// Tracked changes by id: (deletion?, who and when, deleted text).
    changes: HashMap<String, (bool, Change, Vec<Inline>)>,
    /// The insertion and the comment whose range is open.
    open_change: Option<Change>,
    /// Tracked changes of the look by id (the look before, ours: `omd:was`), and the one open.
    formats: HashMap<String, crate::fmtx::FormatWas>,
    open_was: Option<crate::fmtx::FormatWas>,
    threads: crate::commentx::OdtThreads,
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
    /// The ids of the content controls read so far.
    controls: Vec<String>,
    /// The line spacing of the default paragraph style; whether MyOmniDocs wrote the file; its named styles used.
    default_line: Option<f32>,
    ours: bool,
    used: Vec<String>,
    /// Tab stops are counted from the paragraph's indent, not from the edge of the text.
    tabs_from_indent: bool,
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
    fn new(zip: ZipIn) -> Ctx {
        Ctx { watermark: None, flow: Flow::default(), column_break: false, zip, styles: HashMap::new(), lists: HashMap::new(), doc: Document::new(), notes: 0, changes: HashMap::new(), open_change: None, formats: HashMap::new(), open_was: None, threads: Default::default(), graphics: HashMap::new(), floating: Vec::new(), display_line: None, line_joins: None, columns: HashMap::new(), default_spacing: (0.0, 0.0), controls: Vec::new(), default_line: None, ours: false, used: Vec::new(), tabs_from_indent: false }
    }

    /// The marks of text here: the open insertion and comment ranges added.
    fn marks(&self, marks: &Marks) -> Marks {
        let mut m = marks.clone();
        if m.ins.is_none() {
            m.ins = self.open_change.clone();
        }
        if m.x.was.is_none() {
            m.x.was = self.open_was.clone().map(Box::new);
        }
        if m.comment.is_empty() {
            if let Some(id) = self.threads.open() {
                m.comment = id.clone();
            }
        }
        m
    }
}

fn load(bytes: &[u8]) -> util::Result<(Ctx, String)> {
    let mut zip = ZipIn::open(bytes)?;
    let content = zip.text("content.xml").ok_or("content.xml is missing")?;
    let mut ctx = Ctx::new(zip);
    if let Some(styles) = ctx.zip.text("styles.xml") {
        if let Ok(xml) = util::parse_xml(&styles) {
            ctx.ours = xml.root_element().lookup_prefix(crate::graphics::NS_OMD).is_some();
            read_styles(&mut ctx, xml.root_element());
            read_body_font(&mut ctx, xml.root_element());
            odfx::read_look(xml.root_element(), &mut ctx.doc.look);
            let picture = xml.descendants().find(|n| n.tag_name().name() == "background-image" && n.ancestors().any(|a| a.tag_name().name() == "page-layout")).and_then(|b| attr(b, "href"));
            if let Some(bytes) = picture.and_then(|href| ctx.zip.bytes(href)) {
                ctx.doc.look.x.picture = util::data_url(&bytes, &picture.unwrap_or("").to_ascii_lowercase());
            }
            read_pages(&mut ctx, xml.root_element());
        }
    }
    let settings = ctx.zip.text("settings.xml").unwrap_or_default();
    let set = |name: &str| settings.split(&format!("config:name=\"{name}\"")).nth(1).and_then(|rest| rest.split('>').nth(1)).map(|v| v.starts_with("true"));
    ctx.tabs_from_indent = set("TabsRelativeToIndent").unwrap_or(!settings.is_empty() && !ctx.ours);
    ctx.doc.protection.mode = if set("ProtectForm") == Some(true) { "forms" } else if set("LoadReadonly") == Some(true) { "readOnly" } else { "" }.into();
    // Ours: the protection whole (the formatting limit, the password's hash).
    if let Some(own) = settings.split("config:name=\"MyOmniDocsProtection\"").nth(1).and_then(|rest| rest.split_once('>')).and_then(|(_, v)| v.split('<').next()) {
        if let Ok(p) = serde_json::from_str::<Protection>(&own.replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">").replace("&apos;", "'").replace("&amp;", "&")) {
            ctx.doc.protection = p;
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
                    "user-defined" => odfx::read_meta_field(&mut ctx.doc.meta, node, value),
                    "creation-date" => ctx.doc.meta.created = value,
                    "date" => ctx.doc.meta.modified = value,
                    "language" => ctx.doc.meta.language = value,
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
            if kind.tag_name().name() == "format-change" {
                // A change of the look: what it was is ours alone (other programs keep only who and when).
                let marks = region.attribute((crate::graphics::NS_OMD, "was")).and_then(|w| serde_json::from_str::<Marks>(w).ok()).unwrap_or_default();
                ctx.formats.insert(id, crate::fmtx::FormatWas { author, date, marks });
                continue;
            }
            let moved = region.attribute((crate::graphics::NS_OMD, "move")).unwrap_or("").to_string();
            let mut removed = Vec::new();
            for p in kind.children().filter(|n| matches!(n.tag_name().name(), "p" | "h")) {
                if !removed.is_empty() {
                    push_text(&mut removed, " ", &Marks::default());
                }
                read_inlines(&mut ctx, p, &Marks::default(), &mut removed);
            }
            ctx.changes.insert(id, (deletion, Change { author, date, moved }, removed));
        }
    }
    ctx.flow.page = ctx.doc.page.clone();
    let blocks = read_blocks(&mut ctx, text, None);
    ctx.doc.blocks = blocks;
    ctx.doc.styles = named_styles(&ctx);
    ctx.doc.page = ctx.flow.page.clone();
    if let Some((text, look)) = ctx.watermark.take().filter(|_| ctx.doc.look.watermark.is_empty()) {
        ctx.doc.look.watermark = text;
        ctx.doc.look.x.watermark = Some(look).filter(|l| *l != crate::pagex::Watermark::default());
    }
    ctx.doc.keep_chain_names();
    crate::ownstyles::for_each_story(&mut ctx.doc, &mut crate::objkeep::reframe);
    crate::pagex::settle(&mut ctx.doc);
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
                // Presentation files also carry a picture of the table in the frame for apps without tables.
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

/// The master pages: their paper and margins, and the headers and footers of the usual one.
fn read_pages(ctx: &mut Ctx, root: Node) {
    let layouts: HashMap<&str, Node> = root.descendants().filter(|n| n.tag_name().name() == "page-layout").filter_map(|n| Some((attr(n, "name")?, n))).collect();
    let masters: Vec<Node> = root.descendants().filter(|n| n.tag_name().name() == "master-page").collect();
    for master in &masters {
        let mut page = match attr(*master, "page-layout-name").and_then(|l| layouts.get(l)) {
            Some(layout) => page_setup(*layout, child(*master, "header").is_some(), child(*master, "footer").is_some()),
            None => PageSetup::a4(),
        };
        let (own, first) = read_bands(ctx, *master);
        page.x.own = Some(Box::new(own));
        page.x.title_page = first;
        ctx.flow.masters.insert(attr(*master, "name").unwrap_or("").to_string(), page);
    }
    match masters.iter().find(|m| attr(**m, "name") == Some("Standard")).or_else(|| masters.first()) {
        Some(master) => {
            ctx.doc.page = ctx.flow.masters.get(attr(*master, "name").unwrap_or("")).cloned().unwrap_or_default();
            let shown = |name: &str| child(*master, name).is_some_and(|n| attr(n, "display") != Some("false"));
            ctx.doc.different_odd_even = shown("header-left") || shown("footer-left");
        }
        None => {
            if let Some(layout) = root.descendants().find(|n| n.tag_name().name() == "page-layout") {
                ctx.doc.page = page_setup(layout, false, false);
            }
        }
    }
}

/// A master page's headers and footers: all pages', the first one's own, the even pages' own; and whether
/// the first page has its own.
fn read_bands(ctx: &mut Ctx, master: Node) -> (SectionParts, bool) {
    let shown = |name: &str| child(master, name).filter(|n| attr(*n, "display") != Some("false"));
    let mut read = |name: &str| {
        let blocks = shown(name).map(|n| read_blocks(ctx, n, None)).unwrap_or_default();
        // (An empty line alone is no header.)
        if blocks.iter().all(|b| matches!(b, Block::Paragraph(p) if p.inlines.is_empty())) { Vec::new() } else { blocks }
    };
    let parts = SectionParts {
        header: Some(read("header")),
        footer: Some(read("footer")),
        first_header: Some(read("header-first")),
        first_footer: Some(read("footer-first")),
        even_header: Some(read("header-left")),
        even_footer: Some(read("footer-left")),
    };
    (parts, shown("header-first").is_some() || shown("footer-first").is_some())
}

fn read_columns(columns: Node) -> Columns {
    let gap = attr(columns, "column-gap").and_then(util::parse_length).map(|pt| util::round2(util::pt_to_mm(pt)));
    // Without a gap of their own the columns' inner margins make it.
    let margins = || {
        let list: Vec<Node> = columns.children().filter(|n| n.tag_name().name() == "column").collect();
        let len = |n: Node, name: &str| attr(n, name).and_then(util::parse_length).unwrap_or(0.0);
        let sum = list.windows(2).map(|w| len(w[0], "end-indent") + len(w[1], "start-indent")).next()?;
        (sum > 0.0).then(|| util::round2(util::pt_to_mm(sum)))
    };
    Columns {
        count: attr(columns, "column-count").and_then(|v| v.parse::<u8>().ok()).unwrap_or(1).clamp(1, 12),
        gap: gap.filter(|g| *g > 0.0).or_else(margins).unwrap_or(0.0),
        line: child(columns, "column-sep").is_some_and(|s| attr(s, "style") != Some("none") && attr(s, "width").and_then(util::parse_length).is_none_or(|w| w > 0.0)),
        rule: child(columns, "column-sep").map_or((0, 0.0, None), |s| {
            let kind = match attr(s, "style") {
                Some("dotted") => 1,
                Some("dashed") => 2,
                Some("dot-dashed") => 3,
                _ => 0,
            };
            let width = attr(s, "width").and_then(util::parse_length).map(util::round2).filter(|w| (*w - 0.5).abs() > 0.01).unwrap_or(0.0);
            let color = attr(s, "color").and_then(|c| u32::from_str_radix(c.trim_start_matches('#'), 16).ok()).filter(|c| *c != 0);
            (kind, width, color)
        }),
    }
}

/// A page layout as a page setup. With a header, its height and the space under it are part of the margin.
fn page_setup(layout: Node, header: bool, footer: bool) -> PageSetup {
    let mut page = PageSetup::a4();
    let Some(props) = child(layout, "page-layout-properties") else { return page };
    let mm = |name: &str| attr(props, name).and_then(util::parse_length).map(|pt| util::round2(util::pt_to_mm(pt)));
    if let (Some(w), Some(h)) = (mm("page-width"), mm("page-height")) {
        page.width = w;
        page.height = h;
    }
    let all = mm("margin");
    for (field, name) in [
        (&mut page.margin_top, "margin-top"),
        (&mut page.margin_bottom, "margin-bottom"),
        (&mut page.margin_left, "margin-left"),
        (&mut page.margin_right, "margin-right"),
    ] {
        if let Some(v) = mm(name).or(all) {
            *field = v;
        }
    }
    for (present, style, side, margin, distance) in [
        (header, "header-style", "margin-bottom", &mut page.margin_top, &mut page.header_distance),
        (footer, "footer-style", "margin-top", &mut page.margin_bottom, &mut page.footer_distance),
    ] {
        let Some(band) = child(layout, style).and_then(|s| child(s, "header-footer-properties")).filter(|_| present) else { continue };
        let len = |name: &str| attr(band, name).and_then(util::parse_length).map(util::pt_to_mm);
        let height = len("min-height").or_else(|| len("height")).unwrap_or(0.0) + len(side).unwrap_or(0.0);
        *distance = *margin;
        *margin = util::round2(*margin + height);
    }
    page.x.facing = attr(layout, "page-usage") == Some("mirrored");
    odfx::read_page(&mut page, props);
    // (One border round every page is the look's.)
    if odfx::own(props, "x").is_none() && page.x.borders.len() == 4 && page.x.borders.iter().all(|b| *b == page.x.borders[0]) && !page.x.borders[0].is_empty() && odfx::own(layout.document().root_element(), "look").is_some() {
        page.x.borders.clear();
    }
    if let Some(c) = child(props, "columns").map(read_columns) {
        if page.x.columns.is_empty() {
            page.x.columns = odfx::columns_on(&child(props, "columns").map(odfx::column_shares).unwrap_or_default(), &page);
        }
        page.columns = c.count;
        if c.count > 1 {
            page.column_gap = c.gap;
            page.column_line = c.line;
            c.rule_into(&mut page);
        }
    }
    page.vertical = matches!(attr(props, "writing-mode"), Some("tb-rl" | "tb"));
    page
}

fn read_styles(ctx: &mut Ctx, root: Node) {
    for default in root.descendants().filter(|n| n.tag_name().name() == "default-style" && attr(*n, "family") == Some("paragraph")) {
        if let Some(para) = child(default, "paragraph-properties") {
            let len = |name: &str| attr(para, name).and_then(util::parse_length).map(tenth);
            ctx.default_line = attr(para, "line-height").and_then(|v| v.strip_suffix('%')).and_then(|v| v.parse::<f32>().ok()).map(|p| p / 100.0).or(ctx.default_line);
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
            master_page: attr(style, "master-page-name").filter(|n| !n.is_empty()).map(String::from),
            columns: child(style, "section-properties").and_then(|p| child(p, "columns")).map(read_columns),
            spec: odfx::ridden_spec(style),
            text: attr(style, "family") == Some("text"),
            next: attr(style, "next-style-name").map(String::from),
            ..Default::default()
        };
        def.id = crate::odfstyles::id_of(style, &def.display, style_from_name(&def.display));
        if let Some(text) = child(style, "text-properties") {
            def.said = [
                attr(text, "font-weight").map(|w| w == "bold" || w.parse::<u32>().is_ok_and(|n| n >= 600)),
                attr(text, "font-style").map(|s| s != "normal"),
                attr(text, "text-underline-style").map(|s| s != "none"),
            ];
            def.scale = attr(text, "font-size").and_then(|s| s.strip_suffix('%')).and_then(|v| v.parse::<f32>().ok()).map_or(0.0, |p| p / 100.0);
            let m = &mut def.marks;
            m.bold = attr(text, "font-weight").is_some_and(|w| w == "bold" || w.parse::<u32>().is_ok_and(|n| n >= 600));
            m.italic = attr(text, "font-style").is_some_and(|s| s == "italic" || s == "oblique");
            (m.x.no_bold, m.x.no_italic) = (def.said[0] == Some(false), def.said[1] == Some(false));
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
            m.code = m.font.is_empty() && attr(text, "font-family") == Some("Consolas");
            m.small_caps = attr(text, "font-variant") == Some("small-caps");
            m.caps = attr(text, "text-transform") == Some("uppercase");
            m.spacing = attr(text, "letter-spacing").and_then(util::parse_length).map(tenth).unwrap_or(0.0);
            m.effect = attr(text, "effect").map(|e| crate::effects::Effect::parse(e).text()).unwrap_or_else(|| {
                let mut e = crate::effects::Effect::default();
                if attr(text, "text-outline") == Some("true") {
                    e.outline = Some(("#000000".into(), 0.5));
                }
                if let Some(s) = attr(text, "text-shadow").filter(|s| *s != "none") {
                    let lens: Vec<f32> = s.split_whitespace().filter_map(util::parse_length).collect();
                    let color = s.split_whitespace().map(util::normalize_color).find(|c| !c.is_empty()).unwrap_or_else(|| "#808080".into());
                    e.shadow = Some((color, lens.first().copied().unwrap_or(1.0), lens.get(1).copied().unwrap_or(1.0), lens.get(2).copied().unwrap_or(0.0)));
                }
                e.relief = match attr(text, "font-relief") {
                    Some("embossed") => "emboss".into(),
                    Some("engraved") => "engrave".into(),
                    _ => String::new(),
                };
                e.text()
            });
            odfx::read_char(text, m);
        }
        def.ruby_under = child(style, "ruby-properties").and_then(|r| attr(r, "ruby-position")) == Some("below");
        if let Some(cell) = child(style, "table-cell-properties") {
            let all = attr(cell, "border");
            let side = |name: &str| match attr(cell, name).or(all) {
                None => String::new(),
                Some(b) => crate::cellborders::parts(b).map_or("none".to_string(), |(w, s, c)| crate::cellborders::line(w, s, &c)),
            };
            let valign = match attr(cell, "vertical-align").unwrap_or("") {
                "middle" => "middle",
                "bottom" => "bottom",
                _ => "",
            };
            def.cell = Some((util::normalize_color(attr(cell, "background-color").unwrap_or("")), valign.to_string(), ["border-top", "border-right", "border-bottom", "border-left"].map(side).to_vec(), odfx::read_cell(cell)));
        }
        if let Some(row) = child(style, "table-row-properties") {
            def.row_height = attr(row, "min-row-height").or_else(|| attr(row, "row-height")).and_then(util::parse_length).map(tenth).unwrap_or(0.0);
            def.keep_rows = attr(row, "keep-together") == Some("always");
        }
        if let Some(section) = child(style, "section-properties") {
            if odfx::own(section, "x").is_some() {
                let mut page = PageSetup::a4();
                odfx::read_page(&mut page, section);
                def.section = Some(page);
            }
            def.shares = child(section, "columns").map(odfx::column_shares).unwrap_or_default();
        }
        // A table's place in the text column (its own family: no paragraph properties).
        if let Some(table) = child(style, "table-properties") {
            def.table = odfx::ridden(table).unwrap_or_default();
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
                "start" | "left" => "left",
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
            let mut p = Paragraph { align: std::mem::take(&mut def.align), border: attr(para, "border").filter(|b| *b != "none").unwrap_or("").to_string(), ..Default::default() };
            odfx::read_para(para, &mut p);
            odfx::read_tabs_and_cap(para, &mut p);
            p.indent_right = attr(para, "margin-right").and_then(util::parse_length).map_or(0.0, tenth);
            p.keep_lines = attr(para, "keep-together") == Some("always");
            p.keep_with_next = attr(para, "keep-with-next") == Some("always");
            p.rtl = matches!(attr(para, "writing-mode"), Some("rl-tb" | "rl"));
            def.align = p.align.clone();
            def.border = p.border.clone();
            def.para = p;
            def.page_number = attr(para, "page-number").and_then(|v| v.parse().ok());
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
                    format: odfx::level_format(level, usize::from(index), true),
                    start: attr(level, "start-value").and_then(|v| v.parse().ok()).unwrap_or(1),
                },
                "list-level-style-bullet" => ListLevel {
                    ordered: false,
                    format: odfx::level_format(level, usize::from(index), false),
                    start: 1,
                },
                "list-level-style-image" => ListLevel { ordered: false, format: bullet_picture(ctx, level), start: 1 },
                _ => continue,
            };
            levels.insert(index, entry);
        }
        ctx.lists.insert(name.to_string(), levels);
    }
}

/// The format of a list whose bullet is a picture: in the style itself or a file of the package.
fn bullet_picture(ctx: &mut Ctx, level: Node) -> String {
    let file = match child(level, "binary-data").and_then(|b| b.text()) {
        Some(data) => base64::Engine::decode(&base64::engine::general_purpose::STANDARD, data.split_whitespace().collect::<String>()).ok().map(|b| { let mime = util::image_mime(&b, ""); (b, format!("a.{}", util::extension_of_mime(mime))) }),
        None => attr(level, "href").and_then(|href| Some((ctx.zip.bytes(href.trim_start_matches("./"))?, href.to_string()))),
    };
    super::hwp_object::bullet(file.as_ref())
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

/// The same of the named style of the model it comes from.
fn model_spacing(ctx: &Ctx, name: &str) -> (f32, f32) {
    let at = model_name(ctx, name);
    let up = inherited_spacing(ctx, &at);
    ctx.styles.get(&at).map_or(ctx.default_spacing, |def| (def.space_before.unwrap_or(up.0), def.space_after.unwrap_or(up.1)))
}

/// The named style of the model a style comes from, by its name in the file (empty: none).
fn model_name(ctx: &Ctx, name: &str) -> String {
    let mut at = name.to_string();
    for _ in 0..10 {
        match ctx.styles.get(&at) {
            Some(def) if def.id.is_some() => return at,
            Some(OdfStyle { parent: Some(p), .. }) => at = p.clone(),
            _ => break,
        }
    }
    String::new()
}

/// The font and size of the body text: the default paragraph style's.
fn read_body_font(ctx: &mut Ctx, root: Node) {
    let text = root.descendants().find(|n| n.tag_name().name() == "default-style" && attr(*n, "family") == Some("paragraph")).and_then(|d| child(d, "text-properties"));
    if let Some(text) = text {
        if let Some(size) = attr(text, "font-size").and_then(util::parse_length).filter(|s| *s > 0.0) {
            ctx.doc.look.font_size = size;
        }
        ctx.doc.look.font = attr(text, "font-name").or_else(|| attr(text, "font-family")).map(|f| f.trim_matches('\'').to_string()).unwrap_or_default();
    }
}

/// What a named style looks like: its own part with those of the styles the programs put between it and
/// the model's style it builds on; `whole`: with all it builds on.
fn look_of(ctx: &Ctx, name: &str, whole: bool) -> StyleSpec {
    let mut out = StyleSpec::default();
    let mut at = name.to_string();
    let mut scale = 1.0;
    for depth in 0..12 {
        let Some(def) = ctx.styles.get(&at) else { break };
        if depth > 0 && !whole {
            if let Some(id) = &def.id {
                out.base.clone_from(id);
                break;
            }
        }
        let m = &def.marks;
        let first = |own: &mut String, v: &str| if own.is_empty() { *own = v.to_string() };
        first(&mut out.font, &m.font);
        first(&mut out.color, &m.color);
        first(&mut out.align, &def.align);
        first(&mut out.shading, &def.shading);
        first(&mut out.border, if def.border.is_empty() { def.para.x.borders.iter().find(|b| !b.is_empty()).map_or("", String::as_str) } else { &def.border });
        if out.size <= 0.0 {
            if def.scale > 0.0 { scale *= def.scale } else if m.size > 0.0 { out.size = (m.size * scale * 10.0).round() / 10.0 }
        }
        for (own, said) in [&mut out.bold, &mut out.italic, &mut out.underline].into_iter().zip(def.said) {
            *own = own.or(said);
        }
        for (own, said) in [(&mut out.space_before, def.space_before), (&mut out.space_after, def.space_after), (&mut out.line_height, def.line_height), (&mut out.indent_left, def.indent_left), (&mut out.indent_first, def.indent_first)] {
            *own = own.or(said);
        }
        let Some(p) = def.parent.clone() else { break };
        at = p;
    }
    if whole {
        if out.align == "left" {
            out.align.clear();
        }
        if out.size <= 0.0 && scale != 1.0 {
            out.size = (ctx.doc.look.font_size * scale * 10.0).round() / 10.0;
        }
        out.space_before = out.space_before.or(Some(ctx.default_spacing.0));
        out.space_after = out.space_after.or(Some(ctx.default_spacing.1));
        out.line_height = out.line_height.or(ctx.default_line);
    }
    out
}

/// The named styles of the document: as MyOmniDocs wrote them; from other programs those the text has
/// with what they build on, and the built-in ones that look otherwise here.
fn named_styles(ctx: &Ctx) -> Vec<StyleSpec> {
    let mut kept: Vec<&StyleSpec> = ctx.styles.values().filter_map(|s| s.spec.as_ref()).collect();
    kept.sort_by_key(|s| (s.is_own(), &s.id));
    if ctx.ours || !kept.is_empty() {
        return kept.into_iter().cloned().collect();
    }
    let id_of = |name: &Option<String>| name.as_ref().and_then(|n| ctx.styles.get(n)).and_then(|s| s.id.clone()).unwrap_or_default();
    let mut names: Vec<(&String, &OdfStyle)> = ctx.styles.iter().filter(|s| s.1.id.is_some()).collect();
    names.sort_by_key(|s| s.0);
    let mut wanted = ctx.used.clone();
    let mut out: Vec<StyleSpec> = Vec::new();
    while let Some(id) = wanted.pop() {
        if out.iter().any(|s| s.id == id) {
            continue;
        }
        let Some((name, def)) = names.iter().find(|s| s.1.id.as_ref() == Some(&id)) else { continue };
        let mut spec = look_of(ctx, name, false);
        spec.name = def.display.clone();
        spec.next = Some(id_of(&def.next)).filter(|n| *n != id).unwrap_or_default();
        if def.text {
            (spec.kind, spec.base, spec.next) = ("char".into(), String::new(), String::new());
            spec.shading = def.marks.highlight.clone();
            spec.border = def.marks.x.border.clone();
        } else if spec.base.is_empty() {
            spec.base = "p".into();
        }
        wanted.extend([spec.base.clone(), spec.next.clone()].into_iter().filter(|b| b.starts_with("u-")));
        spec.id = id;
        out.push(spec);
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    // The built-in ones, against what an empty document of this program has.
    let usual = crate::export::odt::usual_styles();
    let Ok(xml) = util::parse_xml(&usual) else { return out };
    let Some(empty) = util::ZipOut::new().finish().ok().and_then(|b| ZipIn::open(&b).ok()) else { return out };
    let mut plain = Ctx::new(empty);
    read_styles(&mut plain, xml.root_element());
    for (id, file) in crate::odfstyles::NAMES {
        let Some((name, _)) = names.iter().find(|s| s.1.id.as_deref() == Some(id)) else { continue };
        let (mut got, want) = (look_of(ctx, name, true), look_of(&plain, file, true));
        for (a, b) in [(&mut got.font, &want.font), (&mut got.color, &want.color), (&mut got.align, &want.align), (&mut got.shading, &want.shading), (&mut got.border, &want.border)] {
            if a == b {
                a.clear();
            }
        }
        if (got.size - want.size).abs() < 0.05 {
            got.size = 0.0;
        }
        for (a, b) in [(&mut got.bold, want.bold), (&mut got.italic, want.italic), (&mut got.underline, want.underline)] {
            if a.unwrap_or(false) == b.unwrap_or(false) {
                *a = None;
            } else {
                *a = Some(a.unwrap_or(false));
            }
        }
        for (a, b) in [(&mut got.space_before, want.space_before), (&mut got.space_after, want.space_after), (&mut got.line_height, want.line_height), (&mut got.indent_left, want.indent_left), (&mut got.indent_first, want.indent_first)] {
            if (a.unwrap_or(0.0) - b.unwrap_or(0.0)).abs() < 0.05 {
                *a = None;
            }
        }
        got.id = id.into();
        if !got.is_empty() {
            out.push(got);
        }
    }
    out
}

/// The style and its parents merged.
///
/// The look of a named style of the model (OdfStyle::id, the nearest one) is not in it: the model's style has it.
fn style(ctx: &Ctx, name: &str) -> OdfStyle {
    let mut out = ctx.styles.get(name).cloned().unwrap_or_default();
    let mut parent = out.parent.clone();
    let mut depth = 0;
    if out.id.is_some() {
        out = OdfStyle { id: out.id, parent: out.parent, display: out.display, list_style: out.list_style, break_before: out.break_before, column_before: out.column_before, master_page: out.master_page, marks: Marks { x: out.marks.x, ..Default::default() }, para: Paragraph { x: crate::fmtx::ParaX { borders: Vec::new(), padding: if out.para.x.has_borders() { out.para.x.padding } else { 0.0 }, ..out.para.x }, rtl: out.para.rtl, ..Default::default() }, ..Default::default() };
    }
    while let Some(p) = parent {
        depth += 1;
        let Some(def) = ctx.styles.get(&p) else { break };
        if depth > 10 {
            break;
        }
        if style_from_name(&out.display).is_none() {
            out.display = def.display.clone();
        }
        if out.id.is_some() || def.id.is_some() {
            out.list_style = out.list_style.or_else(|| def.list_style.clone());
            out.break_before |= def.break_before;
            out.column_before |= def.column_before;
            // (What the model's styles do not hold.)
            let mut x = def.marks.x.clone();
            x.overlay(&out.marks.x);
            out.marks.x = x;
            out.id = out.id.or_else(|| def.id.clone());
            parent = def.parent.clone();
            continue;
        }
        let m = &mut out.marks;
        m.bold |= def.marks.bold && !m.x.no_bold;
        m.italic |= def.marks.italic && !m.x.no_italic;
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
        if out.para.indent_right == 0.0 {
            out.para.indent_right = def.para.indent_right;
        }
        if out.para.tabs.is_empty() {
            out.para.tabs = def.para.tabs.clone();
        }
        out.para.keep_lines |= def.para.keep_lines;
        out.para.rtl |= def.para.rtl;
        if out.border.is_empty() && !out.para.x.has_borders() {
            out.border = def.border.clone();
            out.para.x.borders = def.para.x.borders.clone();
        }
        let mut x = def.marks.x.clone();
        x.overlay(&out.marks.x);
        x.no_bold &= !out.marks.bold;
        x.no_italic &= !out.marks.italic;
        out.marks.x = x;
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
    let flow = list.is_none() && is_flow(parent);
    for node in parent.children().filter(|n| n.is_element()) {
        match node.tag_name().name() {
            "p" | "h" => {
                if flow {
                    // A paragraph that starts a page: a new section on that page's paper.
                    if let Some(page) = page_started(ctx, node) {
                        blocks.extend(ctx.flow.change(page));
                        // (The line that only starts the page goes.)
                        if node.next_sibling_element().is_some() && !node.children().any(|n| n.is_element() || n.is_text()) {
                            continue;
                        }
                    }
                    blocks.extend(ctx.flow.text());
                }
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
                if empty && (!para.border.is_empty() || para.x.borders.iter().any(|b| !b.is_empty())) && para.style == "p" && para.list.is_none() {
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
                if flow {
                    blocks.extend(ctx.flow.text());
                }
                let style_name = attr(node, "style-name").map(String::from).or_else(|| list.and_then(|l| l.style.clone()));
                let level = list.map(|l| l.level + 1).unwrap_or(0);
                let inner = ListCtx { style: style_name, level };
                for item in node.children().filter(|n| n.is_element() && (n.tag_name().name() == "list-item" || n.tag_name().name() == "list-header")) {
                    blocks.extend(read_blocks(ctx, item, Some(&inner)));
                }
            }
            "table" => {
                if flow {
                    blocks.extend(ctx.flow.text());
                }
                blocks.push(Block::Table(read_table(ctx, node)));
            }
            // A linked document (a master document's, or a section that shows a file).
            "section" if child(node, "section-source").and_then(|s| attr(s, "href")).is_some_and(|h| !h.is_empty()) => {
                if flow {
                    blocks.extend(ctx.flow.text());
                }
                let uri = child(node, "section-source").and_then(|s| attr(s, "href")).unwrap_or("");
                // (Addresses are from inside the package, one level below the folder the file is in.)
                let uri = uri.strip_prefix("../").unwrap_or(uri);
                blocks.push(Block::SubDoc(SubDoc { href: crate::master::uri_to_href(uri), collapsed: attr(node, "collapsed") == Some("1"), state: String::new() }));
                let mut inner = read_blocks(ctx, node, list);
                if matches!(inner.as_slice(), [Block::Paragraph(p)] if p.inlines.is_empty()) {
                    inner.clear();
                }
                blocks.extend(inner);
                blocks.push(Block::SubDocEnd);
            }
            // A section with columns, or one written for a continuous section break.
            "section" if flow => {
                let columns = ctx.styles.get(attr(node, "style-name").unwrap_or("")).and_then(|s| s.columns);
                let Some(c) = columns.filter(|c| c.count > 1 || attr(node, "section") == Some("1")) else {
                    blocks.extend(read_blocks(ctx, node, list));
                    continue;
                };
                // (When its first line starts a page, the section has that page's paper.)
                let first = node.children().find(|n| n.is_element()).filter(|n| matches!(n.tag_name().name(), "p" | "h"));
                let fresh = first.and_then(|n| page_started(ctx, n));
                let continuous = fresh.is_none();
                let base = fresh.or_else(|| ctx.flow.after.clone()).unwrap_or_else(|| ctx.flow.page.clone());
                let mut page = PageSetup { columns: c.count, column_line: c.line, continuous, ..base.clone() };
                if c.count > 1 {
                    page.column_gap = c.gap;
                    c.rule_into(&mut page);
                }
                let def = ctx.styles.get(attr(node, "style-name").unwrap_or("")).cloned().unwrap_or_default();
                if let Some(own) = def.section {
                    page.x = crate::pagex::PageX { own: page.x.own.take(), ..own.x };
                    page.start_number = own.start_number;
                } else if c.count > 1 {
                    page.x.columns = odfx::columns_on(&def.shares, &page);
                }
                blocks.extend(ctx.flow.change(page));
                // Its first line's page is the section's now, not one more.
                let style = first.filter(|_| !continuous).and_then(|n| attr(n, "style-name")).unwrap_or("").to_string();
                let held = ctx.styles.get_mut(&style).and_then(|s| s.master_page.take());
                blocks.extend(read_blocks(ctx, node, list));
                if let (Some(s), true) = (ctx.styles.get_mut(&style), held.is_some()) {
                    s.master_page = held;
                }
                ctx.flow.started = true;
                ctx.flow.after = Some(PageSetup { continuous: true, ..base });
            }
            "section" | "index-body" | "deletion" => blocks.extend(read_blocks(ctx, node, list)),
            "table-of-content" | "alphabetical-index" | "bibliography" | "user-index" | "illustration-index" | "table-index" => {
                if flow {
                    blocks.extend(ctx.flow.text());
                }
                let x: crate::tocx::TocX = node.attribute((crate::graphics::NS_OMD, "toc")).and_then(|t| serde_json::from_str(t).ok()).unwrap_or_default();
                blocks.extend(odfx::index_of(node).map(|(levels, label)| Block::Toc { levels, label, x: x.clone() }));
            }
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

/// The page setup a paragraph starts (the master page of its style, or of one of that style's parents).
fn page_started(ctx: &Ctx, p: Node) -> Option<PageSetup> {
    let mut at = ctx.styles.get(attr(p, "style-name").unwrap_or(""));
    for _ in 0..10 {
        let def = at?;
        if let Some(name) = &def.master_page {
            let mut page = ctx.flow.masters.get(name).cloned()?;
            if let Some(n) = def.page_number.filter(|n| *n > 0) {
                (page.start_number, page.x.restart) = (n, true);
            }
            return Some(page);
        }
        at = def.parent.as_ref().and_then(|p| ctx.styles.get(p));
    }
    None
}

fn paragraph(ctx: &mut Ctx, node: Node) -> Paragraph {
    let style_name = attr(node, "style-name").unwrap_or("");
    let def = style(ctx, style_name);
    let mut para = Paragraph { style: "p".into(), ..Default::default() };
    let mut base = def.marks.clone();
    if let Some(id) = def.id.as_ref().filter(|id| id.starts_with("u-")) {
        para.style = id.clone();
        ctx.used.push(id.clone());
    } else if node.tag_name().name() == "h" && odfx::own(node, "text").is_none() {
        let level: u8 = attr(node, "outline-level").and_then(|v| v.parse().ok()).unwrap_or(1).clamp(1, 6);
        para.style = format!("h{level}");
    } else if let Some(mapped) = style_from_name(&def.display) {
        para.style = mapped.into();
    }
    base.x.style.clear();
    para.align = def.align.clone();
    // (Said by most programs for what is so anyway.)
    if para.align == "left" && !ctx.ours && look_of(ctx, &model_name(ctx, style_name), true).align.is_empty() {
        para.align.clear();
    }
    para.indent_left = def.indent_left.unwrap_or(0.0);
    para.indent_first = def.indent_first.unwrap_or(0.0);
    para.indent_right = def.para.indent_right;
    (para.keep_lines, para.keep_with_next, para.rtl) = (def.para.keep_lines, def.para.keep_with_next && para.heading_level().is_none(), def.para.rtl);
    (para.tabs, para.drop_cap) = (def.para.tabs, def.para.drop_cap);
    if ctx.tabs_from_indent {
        para.tabs.iter_mut().for_each(|t| t.pos = tenth(t.pos + para.indent_left));
    }
    // (The spacing of text in table cells is the cell style's, not the paragraph's own.)
    if (para.style == "p" || para.style.starts_with("u-")) && style_name != "Table_20_Contents" {
        // A space the styles it comes from give anyway is none of its own (both are written out,
        // as the ODF suite needs them).
        let anyway = inherited_spacing(ctx, style_name);
        let (mut before, mut after) = (def.space_before, def.space_after);
        let mut usual = anyway;
        // (Other programs have paragraph styles between these and the model's: what they say.)
        if !ctx.ours {
            usual = model_spacing(ctx, style_name);
            let itself = ctx.styles.get(style_name).is_some_and(|s| s.id.is_some());
            let from = if itself { usual } else { anyway };
            (before, after) = (before.or(Some(from.0)), after.or(Some(from.1)));
        }
        para.space_before = before.filter(|v| (v - usual.0).abs() >= 0.05);
        para.space_after = after.filter(|v| (v - usual.1).abs() >= 0.05);
        para.line_height = def.line_height;
    }
    para.page_break_before = def.break_before;
    ctx.column_break = def.column_before;
    para.shading = def.shading;
    para.border = def.border;
    para.x = def.para.x;
    if para.x.line().is_some() {
        para.line_height = None;
    }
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
    crate::marks::settle(&mut para);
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
                m.bold = s.bold || (m.bold && !s.x.no_bold);
                m.italic = s.italic || (m.italic && !s.x.no_italic);
                m.strike |= s.strike;
                m.sup |= s.sup;
                m.sub |= s.sub;
                m.code |= s.code;
                m.small_caps |= s.small_caps;
                m.caps |= s.caps;
                if let Some(id) = def.id.as_ref().filter(|id| id.starts_with("u-")) {
                    ctx.used.push(id.clone());
                    m.x.style.clone_from(id);
                }
                for (dst, src) in [(&mut m.underline, &s.underline), (&mut m.color, &s.color), (&mut m.highlight, &s.highlight), (&mut m.font, &s.font)] {
                    if !src.is_empty() {
                        *dst = src.clone();
                    }
                }
                if s.size > 0.0 {
                    m.size = s.size;
                }
                if s.spacing != 0.0 {
                    m.spacing = s.spacing;
                }
                if !s.effect.is_empty() {
                    m.effect = s.effect.clone();
                }
                m.x.overlay(&s.x);
                m.x.no_bold &= !m.bold;
                m.x.no_italic &= !m.italic;
                let own = |name: &str| node.attribute((crate::graphics::NS_OMD, name));
                if let Some(field) = own("field") {
                    let text: String = node.descendants().filter(|n| n.is_text()).filter_map(|n| n.text()).collect();
                    let field = if crate::fieldcode::is_code(field) { crate::fieldcode::from_odt("span", Some(field), &|_| None, &text).unwrap_or_default() } else { field.into() };
                    out.push(Inline::Field { field });
                    continue;
                }
                if let Some(text) = own("text") {
                    // Enclosed or stacked letters (export/odt.rs): the look of the span inside.
                    let mut inner = Vec::new();
                    read_inlines(ctx, node, &m, &mut inner);
                    let look = inner.iter().find_map(|i| if let Inline::Text(t) = i { Some(t.marks.clone()) } else { None }).unwrap_or(m);
                    let enclose = own("enclose").filter(|s| crate::effects::SHAPES.contains(s)).unwrap_or("").to_string();
                    push_text(out, text, &Marks { enclose, stack: own("stack") == Some("1"), ..look });
                    continue;
                }
                read_inlines(ctx, node, &m, out);
            }
            "ruby" => {
                let mut inner = Vec::new();
                if let Some(base) = child(node, "ruby-base") {
                    read_inlines(ctx, base, marks, &mut inner);
                }
                let above: String = child(node, "ruby-text").map(|t| t.descendants().filter_map(|n| if n.is_text() { n.text() } else { None }).collect()).unwrap_or_default();
                let mut look = marks.clone();
                let word = inner.into_iter().filter_map(|i| if let Inline::Text(t) = i { Some(t) } else { None }).fold(String::new(), |w, t| {
                    look = t.marks;
                    w + &t.text
                });
                let under = ctx.styles.get(attr(node, "style-name").unwrap_or("")).is_some_and(|s| s.ruby_under);
                push_text(out, &word, &Marks { ruby: above, ruby_under: under, ..look });
            }
            "content-control" => {
                let from = crate::wordml::open(out);
                read_inlines(ctx, node, marks, out);
                let control = node.attribute((crate::graphics::NS_OMD, "control")).and_then(|c| serde_json::from_str::<Control>(c).ok()).unwrap_or_else(|| {
                    let on = |name: &str| attr(node, name) == Some("true");
                    let word = |name: &str| attr(node, name).unwrap_or("").to_string();
                    let lock = word("lock");
                    Control {
                        id: word("id"),
                        kind: if on("checkbox") { "checkbox" } else if on("dropdown") { "dropdown" } else if on("combobox") { "combo" } else if on("date") { "date" } else if on("plain-text") { "text" } else { "rich" }.into(),
                        title: word("alias"),
                        tag: word("tag"),
                        empty: on("showing-place-holder"),
                        items: util::children(node, "list-item").map(|i| attr(i, "display-text").or_else(|| attr(i, "value")).unwrap_or("").to_string()).collect(),
                        checked: on("checked"),
                        format: word("date-format"),
                        lock_delete: matches!(lock.as_str(), "sdtLocked" | "sdtContentLocked"),
                        lock_edit: matches!(lock.as_str(), "contentLocked" | "sdtContentLocked"),
                        ..Default::default()
                    }
                });
                crate::wordml::apply_control(control, out, from, &mut ctx.controls, marks);
            }
            "placeholder" => {
                // A field to fill in: <its prompt>.
                let from = out.len();
                let prompt = attr(node, "description").filter(|d| !d.is_empty()).map(String::from).unwrap_or_else(|| node.text().unwrap_or("").trim_matches(['<', '>']).to_string());
                crate::wordml::apply_control(Control { kind: "text".into(), prompt, ..Default::default() }, out, from, &mut ctx.controls, marks);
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
            "bookmark-ref" | "text-input" | "word-count" | "character-count" | "user-defined" | "subject" | "keywords" | "description" | "title" if crate::fieldcode::from_odt(node.tag_name().name(), None, &|n| attr(node, n).map(String::from), "").is_some() || node.attribute((crate::graphics::NS_OMD, "field")).is_some() => {
                let text: String = node.descendants().filter(|n| n.is_text()).filter_map(|n| n.text()).collect();
                if let Some(field) = crate::fieldcode::from_odt(node.tag_name().name(), node.attribute((crate::graphics::NS_OMD, "field")), &|n| attr(node, n).map(String::from), &text) {
                    out.push(Inline::Field { field });
                }
            }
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
            "annotation" => ctx.threads.start(node, &mut ctx.doc.comments, out),
            "annotation-end" => ctx.threads.end(attr(node, "name")),
            "change-start" => {
                if let Some(was) = attr(node, "change-id").and_then(|id| ctx.formats.get(id)).cloned() {
                    ctx.open_was = Some(was);
                } else if let Some((false, change, _)) = attr(node, "change-id").and_then(|id| ctx.changes.get(id)).cloned() {
                    ctx.open_change = Some(change);
                }
            }
            "change-end" => {
                ctx.open_change = None;
                ctx.open_was = None;
            }
            "change" => {
                if let Some((true, change, removed)) = attr(node, "change-id").and_then(|id| ctx.changes.get(id)).cloned() {
                    for inline in removed {
                        match inline {
                            Inline::Text(run) => {
                                // (Without a look of its own it has that of the text around it.)
                                let mut m = if run.marks == Marks::default() { marks.clone() } else { run.marks };
                                m.del = Some(change.clone());
                                push_text(out, &run.text, &m);
                            }
                            other => out.push(other),
                        }
                    }
                }
            }
            "custom-shape" if attr(node, "name").is_some_and(|n| n.starts_with(odfx::WATERMARK)) => {
                let style = attr(node, "style-name").unwrap_or("").to_string();
                ctx.watermark = Some(odfx::read_watermark(node, &|name| graphic(ctx, &style, name)));
            }
            "frame" | "g" | "custom-shape" if object::ours(node) => {
                let shape = object::drawn(ctx, node);
                out.extend(crate::export::hwp_object::parted(shape));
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
                        out.push(embedded(ctx, node, inline));
                    }
                } else if child(node, "object").or_else(|| child(node, "object-ole")).is_some() {
                    // (An object without a picture.)
                    let len = |name: &str| attr(node, name).and_then(util::parse_length).map(tenth).unwrap_or(0.0);
                    let image = Image { width: len("width"), height: len("height"), alt: child(node, "desc").and_then(|d| d.text()).unwrap_or("").to_string(), ..Default::default() };
                    out.extend(Some(embedded(ctx, node, Inline::Image(image))).filter(|i| !matches!(i, Inline::Image(i) if i.src.is_empty())));
                } else if let Some(text_box) = child(node, "text-box") {
                    let kids: Vec<Node> = text_box.children().filter(|n| n.is_element()).collect();
                    let tables: Vec<Node> = kids.iter().copied().filter(|n| n.tag_name().name() == "table").collect();
                    let plain = |n: &Node| matches!(n.tag_name().name(), "p" | "h") && !n.descendants().any(|d| matches!(d.tag_name().name(), "frame" | "custom-shape" | "line" | "note"));
                    if let Some(equation) = boxed_formula(ctx, node, &kids) {
                        // An equation the text goes around: in a text frame of its own, as the DOCX layout has it.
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
            // A group of pictures and shapes with text.
            "g" if node.children().any(|n| matches!(n.tag_name().name(), "frame" | "custom-shape" | "rect" | "ellipse" | "line" | "g")) => {
                let shape = object::drawn(ctx, node);
                if !shape.parts.is_empty() {
                    out.push(Inline::Shape(shape));
                }
            }
            "custom-shape" | "line" | "rect" | "ellipse" => out.push(drawn_shape(ctx, node)),
            "bookmark" if attr(node, "name").is_some_and(|n| n.starts_with("__perm")) => {
                // Ours: an editable range of a protected document.
                let name = attr(node, "name").unwrap_or("");
                let field = name.strip_prefix("__permstart:").map(|r| format!("perm:{r}")).or_else(|| name.strip_prefix("__permend:").map(|r| format!("perme:{r}")));
                out.extend(field.map(|field| Inline::Field { field }));
            }
            "bookmark" | "bookmark-start" | "bookmark-end" => {
                if let Some(name) = attr(node, "name").filter(|n| !n.is_empty() && !n.starts_with('_')) {
                    let tag = node.tag_name().name();
                    out.extend([("bm", "bookmark-end"), ("bme", "bookmark-start")].iter().filter(|(_, not)| *not != tag).map(|(k, _)| Inline::Field { field: format!("{k}:{name}") }));
                }
            }
            "soft-page-break" | "reference-mark" => {}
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
    image.fx = odfx::ridden(node).unwrap_or_default();
    if image.src.is_empty() {
        image.src = graphics::picture_for(&graphic);
    }
    image.graphic = Some(graphic);
    Some(Inline::Image(image))
}

/// The picture of a frame with the file the frame has as its object.
fn embedded(ctx: &mut Ctx, frame: Node, one: Inline) -> Inline {
    let Inline::Image(mut image) = one else { return one };
    let said = image.fx.obj.as_deref().map(|o| (o.ole_name.clone(), o.ole_prog.clone(), o.as_icon)).unwrap_or_default();
    for tag in ["object-ole", "object"] {
        let path = child(frame, tag).and_then(|o| attr(o, "href")).map(|h| h.trim_start_matches("./").trim_end_matches('/').to_string()).unwrap_or_default();
        let Some((name, storage)) = object_file(ctx, &path, &said.0).filter(|_| !path.is_empty()) else { continue };
        // (Other programs' previews are often metafiles.)
        if image.fx.obj.as_ref().is_none_or(|o| o.file.is_empty()) {
            let shown = util::parse_data_url(&image.src).map(|(mime, b)| crate::officeart::found(&b, &format!("picture.{}", util::extension_of_mime(&mime))));
            if let Some(shown) = shown.filter(|f| f.fx.obj.is_some()) {
                image.fx.more().file = shown.fx.obj.map(|o| o.file).unwrap_or_default();
                image.src = shown.src;
            }
        }
        let prog = if said.1.is_empty() { crate::embedded::prog_of(&storage) } else { said.1 };
        crate::embedded::put(&mut image, &storage, &name, &prog, said.2);
        break;
    }
    Inline::Image(image)
}

/// The embedded file at a path of the package (a storage, a file or a folder): its name and its storage.
fn object_file(ctx: &mut Ctx, path: &str, said: &str) -> Option<(String, Vec<u8>)> {
    let named = |name: String| if said.is_empty() { name } else { said.to_string() };
    if let Some(b) = ctx.zip.bytes(path) {
        if b.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
            return Some((named(crate::embedded::file_of(&b).map(|f| f.0).unwrap_or_default()), b));
        }
        let name = named(crate::embedded::package_name(&b)?);
        return Some((name.clone(), crate::embedded::storage(&name, &b)?));
    }
    let manifest = ctx.zip.text("META-INF/manifest.xml")?;
    let xml = util::parse_xml(&manifest).ok()?;
    let kind = xml.descendants().find(|n| attr(*n, "full-path").is_some_and(|p| p.trim_end_matches('/') == path)).and_then(|n| attr(n, "media-type"))?;
    let start = format!("{path}/");
    let mut names: Vec<String> = ctx.zip.names().into_iter().filter(|n| n.starts_with(&start) && !n.ends_with('/')).collect();
    names.sort();
    let parts: Vec<(String, Vec<u8>)> = names.iter().filter_map(|n| Some((n[start.len()..].to_string(), ctx.zip.bytes(n)?))).collect();
    let (name, b) = crate::embedded::odf_file(kind, &parts)?;
    let name = named(name);
    Some((name.clone(), crate::embedded::wrap(&name, &b).ok()?))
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
    let natural = util::parse_data_url(&image.src).and_then(|(_, b)| util::image_size(&b)).or(Some((1, 1)));
    let style = attr(frame, "style-name").unwrap_or("");
    image.fx = odfx::read_object(frame, &|name| graphic(ctx, style, name), natural);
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
    // (The largest margin: MyOmniDocs and the DOCX layout put no distance on the column edge's side.)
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
    Some(Inline::Equation { tex, place: Place { fx: odfx::ridden(frame), ..place_of(ctx, frame) } })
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
        Inline::Equation { tex, place } => Some(Inline::Equation { tex, place: Place { fx: place.fx, ..place_of(ctx, frame) } }),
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
    Inline::Shape(Shape { kind: "textbox".into(), width: len("width"), height: len("height"), fill, stroke, stroke_width, text: plain_text(paragraphs), float: String::new(), place: place_of(ctx, frame), name, next, fx: odfx::read_object(frame, &|_| None, None), ..Default::default() })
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
    Inline::Shape(Shape { kind: kind.into(), width, height, fill, stroke, stroke_width, text: plain_text(&paragraphs), float: String::new(), place: place_of(ctx, node), fx: odfx::read_object(node, &|_| None, None), ..Default::default() })
}

fn read_table(ctx: &mut Ctx, node: Node) -> Table {
    let mut table = Table { borders: "grid".into(), ..Default::default() };
    table.align = ctx.styles.get(attr(node, "style-name").unwrap_or("")).map(|s| s.align.clone()).unwrap_or_default();
    table.style = attr(node, "template-name").filter(|n| crate::tablestyle::get(n).is_some()).unwrap_or("").into();
    table.x = ctx.styles.get(attr(node, "style-name").unwrap_or("")).map(|s| s.table.clone()).unwrap_or_default();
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
    // The column widths, as the DOCX layout's grid gives them.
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
        if let Some(def) = ctx.styles.get(attr(tr, "style-name").unwrap_or("")) {
            row.height = def.row_height;
            table.x.keep_rows |= def.keep_rows;
        }
        for tc in tr.children().filter(|n| n.is_element() && n.tag_name().name() == "table-cell") {
            let repeat: usize = attr(tc, "number-columns-repeated").and_then(|v| v.parse().ok()).unwrap_or(1).min(64);
            let look = ctx.styles.get(attr(tc, "style-name").unwrap_or("")).and_then(|s| s.cell.clone()).unwrap_or_default();
            let mut cell = Cell {
                colspan: attr(tc, "number-columns-spanned").and_then(|v| v.parse().ok()).unwrap_or(1),
                rowspan: attr(tc, "number-rows-spanned").and_then(|v| v.parse().ok()).unwrap_or(1),
                blocks: read_blocks(ctx, tc, None),
                shading: look.0,
                valign: look.1,
                borders: look.2,
                x: look.3,
                ..Default::default()
            };
            if let Some(formula) = crate::tablecalc::from_odf(tc) {
                crate::tablecalc::into_cell(&mut cell.blocks, &formula);
            }
            for _ in 0..repeat {
                row.cells.push(cell.clone());
            }
        }
        table.rows.push(row);
    }
    // (The room the table gives its cells is written in every one.)
    let usual = table.x.margins.clone();
    table.rows.iter_mut().flat_map(|r| &mut r.cells).filter(|c| !usual.is_empty() && c.x.margins == usual).for_each(|c| c.x.margins.clear());
    crate::tablestyle::unflatten_table(&mut table);
    crate::cellborders::from_cells(&mut table);
    table
}
