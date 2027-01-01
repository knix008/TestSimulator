//! HTML pages, clipboard HTML (Word, browsers, other editors), EPUB chapters and the templates.
//! The editor's own markup (classes title/subtitle/quote/code…, page breaks, fields, notes,
//! comments, tracked changes) comes back exactly.

use super::{merge_runs, push_text, style_from_name};
use crate::model::*;
use crate::util;
use scraper::{ElementRef, Html, Node};

type NodeRef<'a> = ego_tree::NodeRef<'a, Node>;

#[derive(Clone, Default)]
struct Tpl {
    style: String,
    align: String,
    indent: f32,
    marks: Marks,
    pre: bool,
    list: Option<ListInfo>,
    shading: String,
}

struct Builder {
    blocks: Vec<Block>,
    current: Option<Paragraph>,
    /// The next paragraph opened inside a list item carries its marker.
    pending_item: Option<ListInfo>,
    footnotes: Vec<Note>,
    comments: Vec<Comment>,
    images: Vec<String>,
}

pub fn read(html: &str) -> Document {
    let parsed = Html::parse_document(html);
    let mut doc = Document::new();
    let mut builder = Builder { blocks: Vec::new(), current: None, pending_item: None, footnotes: Vec::new(), comments: Vec::new(), images: Vec::new() };
    let root = parsed.root_element();
    for element in root.descendants().filter_map(ElementRef::wrap) {
        match element.value().name() {
            "title" if doc.meta.title.is_empty() => doc.meta.title = element.text().collect::<String>().trim().to_string(),
            "meta" => {
                let name = element.value().attr("name").unwrap_or("").to_ascii_lowercase();
                let content = element.value().attr("content").unwrap_or("").to_string();
                match name.as_str() {
                    "author" => doc.meta.author = content,
                    "description" => doc.meta.description = content,
                    "keywords" => doc.meta.keywords = content,
                    "subject" => doc.meta.subject = content,
                    other => {
                        if let Some(page) = crate::pagestyle::read_meta(other, &content) {
                            doc.page = page;
                        }
                    }
                }
            }
            "style" => page_rule(&element.text().collect::<String>(), &mut doc.page),
            _ => {}
        }
    }
    let body = root.descendants().filter_map(ElementRef::wrap).find(|e| e.value().name() == "body").unwrap_or(root);
    // The editor's footnote area: read the notes first, they are not body text.
    for note in body.descendants().filter_map(ElementRef::wrap).filter(|e| e.value().attr("data-note-body").is_some()) {
        let id = note.value().attr("data-note-body").unwrap_or("").to_string();
        let mut inner = Builder { blocks: Vec::new(), current: None, pending_item: None, footnotes: Vec::new(), comments: Vec::new(), images: Vec::new() };
        inner.children(*note, &Tpl { style: "p".into(), ..Default::default() });
        inner.flush();
        builder.footnotes.push(Note { id, blocks: inner.blocks });
    }
    builder.children(*body, &Tpl { style: "p".into(), ..Default::default() });
    builder.flush();
    doc.blocks = builder.blocks;
    doc.footnotes = builder.footnotes;
    doc.comments = builder.comments;
    // Empty trailing paragraphs from formatting whitespace.
    while matches!(doc.blocks.last(), Some(Block::Paragraph(p)) if p.inlines.is_empty() && doc.blocks.len() > 1) {
        doc.blocks.pop();
    }
    let _ = builder.images;
    doc
}

/// The page setup of a style sheet's plain `@page { size; margin }` rule (named pages are the
/// sections', read from their breaks).
fn page_rule(css: &str, page: &mut PageSetup) {
    let mut rest = css;
    while let Some(at) = rest.find("@page") {
        rest = &rest[at + 5..];
        let after = rest.trim_start();
        if !after.starts_with('{') {
            continue;
        }
        let Some(end) = after.find('}') else { return };
        let mm = |v: &str| util::parse_length(v).map(|pt| pt / util::PT_PER_MM);
        for (key, value) in style_pairs(&after[1..end]) {
            let values: Vec<f32> = value.split_whitespace().filter_map(mm).collect();
            match (key.as_str(), values.as_slice()) {
                ("size", [w, h]) => (page.width, page.height) = (*w, *h),
                ("margin", [all]) => (page.margin_top, page.margin_right, page.margin_bottom, page.margin_left) = (*all, *all, *all, *all),
                ("margin", [v, h]) => (page.margin_top, page.margin_right, page.margin_bottom, page.margin_left) = (*v, *h, *v, *h),
                ("margin", [t, h, bottom]) => (page.margin_top, page.margin_right, page.margin_bottom, page.margin_left) = (*t, *h, *bottom, *h),
                ("margin", [t, r, bottom, l]) => (page.margin_top, page.margin_right, page.margin_bottom, page.margin_left) = (*t, *r, *bottom, *l),
                _ => {}
            }
        }
        return;
    }
}

const BLOCKS: &[&str] = &[
    "p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "ul", "ol", "li", "table", "hr", "section", "article", "main", "header", "footer", "nav", "aside",
    "figure", "figcaption", "dl", "dt", "dd", "address", "center", "form", "fieldset", "details", "summary", "body", "html", "caption", "thead", "tbody", "tr", "menu",
];
const SKIP: &[&str] = &["script", "style", "head", "title", "meta", "link", "noscript", "template", "button", "select", "textarea", "iframe", "object", "svg:defs", "colgroup", "rt", "rp"];

fn style_pairs(style: &str) -> Vec<(String, String)> {
    style
        .split(';')
        .filter_map(|part| {
            let (k, v) = part.split_once(':')?;
            Some((k.trim().to_ascii_lowercase(), v.trim().trim_end_matches("!important").trim().to_string()))
        })
        .collect()
}

fn class_has(element: &ElementRef, name: &str) -> bool {
    element.value().classes().any(|c| c.eq_ignore_ascii_case(name))
}

impl Builder {
    fn flush(&mut self) {
        if let Some(mut p) = self.current.take() {
            p.inlines = merge_runs(std::mem::take(&mut p.inlines));
            trim_paragraph(&mut p);
            if p.x.has_mark() && !p.plain().trim().is_empty() {
                (p.x.mark_size, p.x.mark_font) = (0.0, String::new());
            }
            self.blocks.push(Block::Paragraph(p));
        }
    }

    fn open(&mut self, tpl: &Tpl) -> &mut Paragraph {
        if self.current.is_none() {
            let mut p = Paragraph { style: tpl.style.clone(), align: tpl.align.clone(), indent_left: tpl.indent, shading: tpl.shading.clone(), ..Default::default() };
            if let Some(item) = self.pending_item.take() {
                p.list = Some(item);
            } else if let Some(list) = &tpl.list {
                // A further paragraph of the same list item: indented, no marker.
                p.indent_left += 18.0 * f32::from(list.level + 1);
            }
            self.current = Some(p);
        }
        self.current.as_mut().expect("just opened")
    }

    fn children(&mut self, node: NodeRef, tpl: &Tpl) {
        for child in node.children() {
            self.node(child, tpl);
        }
    }

    fn node(&mut self, node: NodeRef, tpl: &Tpl) {
        match node.value() {
            Node::Text(text) => {
                let text: &str = text;
                let content = if tpl.pre { text.to_string() } else { util::collapse_spaces(text) };
                if self.current.is_none() && content.trim().is_empty() {
                    return;
                }
                if tpl.pre {
                    for (index, line) in content.split('\n').enumerate() {
                        if index > 0 {
                            self.flush();
                        }
                        let marks = tpl.marks.clone();
                        let p = self.open(tpl);
                        push_text(&mut p.inlines, &line.replace('\r', ""), &marks);
                    }
                } else {
                    let marks = tpl.marks.clone();
                    let p = self.open(tpl);
                    push_text(&mut p.inlines, &content, &marks);
                }
            }
            Node::Element(_) => {
                let element = ElementRef::wrap(node).expect("element");
                self.element(element, tpl);
            }
            _ => {}
        }
    }

    fn element(&mut self, element: ElementRef, tpl: &Tpl) {
        // The DOCX layout's <o:p> and other prefixed tags stay inline (never "p").
        let name = element.value().name().to_ascii_lowercase();
        if SKIP.contains(&name.as_str()) || element.value().attr("data-note-body").is_some() {
            return;
        }
        let style = style_pairs(element.value().attr("style").unwrap_or(""));
        if style.iter().any(|(k, v)| (k == "display" && v == "none") || (k == "mso-list" && v.eq_ignore_ascii_case("ignore"))) {
            return;
        }
        // Editor markup first.
        if class_has(&element, "column-break") {
            self.flush();
            self.blocks.push(Block::ColumnBreak);
            return;
        }
        if class_has(&element, "subdoc") {
            self.flush();
            let value = |name: &str| element.value().attr(name).unwrap_or("").to_string();
            self.blocks.push(Block::SubDoc(crate::model::SubDoc { href: value("data-href"), collapsed: value("data-collapsed") == "1", state: value("data-state") }));
            return;
        }
        if class_has(&element, "subdoc-end") {
            self.flush();
            self.blocks.push(Block::SubDocEnd);
            return;
        }
        if class_has(&element, "page-break") || class_has(&element, "section-break") || style.iter().any(|(k, v)| (k == "page-break-before" || k == "break-before") && (v == "always" || v == "page") && name == "br") {
            self.flush();
            let section = element.value().attr("data-section").and_then(|v| serde_json::from_str::<crate::model::PageSetup>(v).ok());
            self.blocks.push(match section {
                Some(page) => Block::SectionBreak { page: crate::editor::with_own(page) },
                None => Block::PageBreak,
            });
            return;
        }
        if class_has(&element, "toc") || element.value().attr("data-toc").is_some() {
            self.flush();
            let levels = element.value().attr("data-levels").and_then(|v| v.parse().ok()).unwrap_or(3);
            let label = element.value().attr("data-label").unwrap_or("").to_string();
            let x = crate::tocx::TocX::read_attrs(&|name| element.value().attr(name).map(String::from));
            self.blocks.push(Block::Toc { levels, label, x });
            return;
        }
        if BLOCKS.contains(&name.as_str()) && name != "body" && name != "html" {
            self.block(element, &name, &style, tpl);
        } else {
            self.inline(element, &name, &style, tpl);
        }
    }

    fn block(&mut self, element: ElementRef, name: &str, style: &[(String, String)], tpl: &Tpl) {
        let mut inner = tpl.clone();
        apply_marks(&mut inner.marks, style);
        apply_paragraph_style(&mut inner, style);
        match name {
            "hr" => {
                self.flush();
                self.blocks.push(Block::Rule);
                return;
            }
            "table" => {
                self.flush();
                let table = self.table(element);
                self.blocks.push(Block::Table(table));
                return;
            }
            "ul" | "ol" | "menu" => {
                self.flush();
                let level = tpl.list.as_ref().map(|l| l.level + 1).unwrap_or(0);
                let ordered = name == "ol";
                let format = style
                    .iter()
                    .find(|(k, _)| k == "list-style-type" || k == "list-style")
                    .map(|(_, v)| v.split_whitespace().next().unwrap_or("").to_string())
                    .filter(|_| element.value().attr("data-lf").is_none())
                    .or_else(|| element.value().attr("data-lf").map(String::from))
                    .or_else(|| element.value().attr("type").map(|t| match t {
                        "a" => "lower-alpha".into(),
                        "A" => "upper-alpha".into(),
                        "i" => "lower-roman".into(),
                        "I" => "upper-roman".into(),
                        _ => "decimal".into(),
                    }))
                    .unwrap_or_else(|| if ordered { "decimal".into() } else { ["disc", "circle", "square"][usize::from(level % 3)].into() });
                let start = element.value().attr("start").and_then(|v| v.parse().ok()).unwrap_or(1);
                let task = class_has(&element, "task-list") || class_has(&element, "contains-task-list");
                inner.list = Some(ListInfo { ordered, level, format, start, checked: if task { Some(false) } else { None } });
                inner.style = "p".into();
                for child in element.children() {
                    self.node(child, &inner);
                }
                self.flush();
                return;
            }
            "li" => {
                self.flush();
                let mut item = tpl.list.clone().unwrap_or(ListInfo { ordered: false, level: 0, format: "disc".into(), start: 1, checked: None });
                if let Some(checked) = element.value().attr("data-checked") {
                    item.checked = Some(checked == "true");
                } else if item.checked.is_some() || class_has(&element, "task-list-item") || class_has(&element, "task") {
                    let checkbox = element.descendants().filter_map(ElementRef::wrap).find(|e| e.value().name() == "input");
                    item.checked = Some(checkbox.is_some_and(|c| c.value().attr("checked").is_some()));
                }
                self.pending_item = Some(item);
                inner.style = "p".into();
                self.children(*element, &inner);
                if self.pending_item.take().is_some() {
                    // An empty item still shows its marker.
                    let list = tpl.list.clone();
                    let p = self.open(&Tpl { list: None, ..inner.clone() });
                    p.list = list;
                }
                self.flush();
                return;
            }
            "pre" => {
                self.flush();
                inner.style = "code".into();
                inner.pre = true;
                self.children(*element, &inner);
                self.flush();
                return;
            }
            "blockquote" => {
                self.flush();
                inner.style = if class_has(&element, "intense") { "intense".into() } else { "quote".into() };
                self.children(*element, &inner);
                self.flush();
                return;
            }
            "figure" | "div" | "section" | "article" | "main" | "header" | "footer" | "nav" | "aside" | "center" | "address" | "form" | "fieldset" | "details" | "dl" | "thead" | "tbody" | "tr" => {
                // Containers: paragraphs inside are their own; loose text becomes a paragraph.
                self.flush();
                if name == "center" {
                    inner.align = "center".into();
                }
                if let Some(mapped) = element.value().classes().find_map(style_from_class) {
                    inner.style = mapped.into();
                }
                if element.value().attr("align").is_some() {
                    inner.align = element.value().attr("align").unwrap_or("").to_ascii_lowercase();
                }
                self.children(*element, &inner);
                self.flush();
                return;
            }
            _ => {}
        }
        // Paragraph-like: p, h1…h6, dt, dd, figcaption, summary, caption.
        self.flush();
        let mut p_style = match name {
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => name.to_string(),
            "figcaption" | "caption" => "caption".into(),
            "dt" => {
                inner.marks.bold = true;
                tpl.style.clone()
            }
            "dd" => {
                inner.indent += 24.0;
                tpl.style.clone()
            }
            _ => tpl.style.clone(),
        };
        if let Some(mapped) = element.value().classes().find_map(style_from_class) {
            p_style = mapped.into();
        }
        if class_has(&element, "MsoListParagraph") || class_has(&element, "MsoListParagraphCxSpFirst") || class_has(&element, "MsoListParagraphCxSpMiddle") || class_has(&element, "MsoListParagraphCxSpLast") || style.iter().any(|(k, _)| k == "mso-list") {
            self.pending_item = Some(word_list(element, style));
        }
        inner.style = p_style;
        if let Some(align) = element.value().attr("align") {
            inner.align = align.to_ascii_lowercase();
        }
        let p = self.open(&inner);
        let para_style = inner.style.clone();
        p.style = para_style;
        p.align = inner.align.clone();
        let own_borders = element.value().attr("data-pb").is_some();
        let spacing: Vec<(String, String)> = style.iter().filter(|(k, _)| !(own_borders && k.starts_with("padding"))).cloned().collect();
        apply_spacing(p, &spacing);
        if p.x.read_css(style, &|name| element.value().attr(name).map(String::from)) {
            p.border.clear();
        }
        if p.x.line().is_some() || crate::linefit::by_letters(&p.x.line_rule) {
            p.line_height = None;
        }
        if p.x.line_rule == "em" {
            p.line_height = Some(std::mem::take(&mut p.x.line_pt));
        }
        // (Text written into an empty paragraph has the letters it kept.)
        if inner.marks.size <= 0.0 {
            inner.marks.size = p.x.mark_size;
        }
        if inner.marks.font.is_empty() {
            inner.marks.font.clone_from(&p.x.mark_font);
        }
        // "h-<n>" is the anchor the HTML writer makes up for a heading without a bookmark: not a bookmark.
        if let Some(id) = element.value().attr("id").filter(|id| !is_generated_id(id)) {
            p.bookmark = id.to_string();
        }
        if let Some(lines) = element.value().attr("data-drop-cap").and_then(|v| v.parse::<u8>().ok()) {
            p.drop_cap = lines.min(10);
        }
        if let Some(tabs) = element.value().attr("data-tabs") {
            p.tabs = crate::model::TabStop::list_from_attr(tabs);
        }
        if let Some(checked) = element.value().attr("data-checked") {
            if let Some(list) = p.list.as_mut() {
                list.checked = Some(checked == "true");
            }
        }
        self.children(*element, &inner);
        if self.current.is_none() {
            // A nested block closed it; nothing more to do.
            return;
        }
        self.flush();
    }

    fn inline(&mut self, element: ElementRef, name: &str, style: &[(String, String)], tpl: &Tpl) {
        let mut inner = tpl.clone();
        let m = &mut inner.marks;
        let v = element.value();
        match name {
            "b" | "strong" => (m.bold, m.x.no_bold) = (true, false),
            "i" | "em" | "cite" | "dfn" | "var" => (m.italic, m.x.no_italic) = (true, false),
            "u" => m.underline = "single".into(),
            "s" | "strike" if v.attr("data-double").is_some() => {
                m.strike = true;
                m.x.double_strike = true;
            }
            "s" | "strike" => m.strike = true,
            "sup" if !class_has(&element, "fn-ref") => {
                m.sup = true;
                m.sub = false;
            }
            "sub" => {
                m.sub = true;
                m.sup = false;
            }
            "code" | "kbd" | "samp" | "tt" => m.code = true,
            "mark" => m.highlight = "#ffff00".into(),
            "small" => m.size = if m.size > 0.0 { m.size * 0.85 } else { 9.0 },
            "big" => m.size = if m.size > 0.0 { m.size * 1.2 } else { 14.0 },
            "a" => {
                if let Some(href) = v.attr("href") {
                    m.link = href.to_string();
                }
                if let Some(name) = v.attr("name").or(v.attr("id")) {
                    if v.attr("href").is_none() {
                        let p = self.open(tpl);
                        if p.bookmark.is_empty() {
                            p.bookmark = name.to_string();
                        }
                    }
                }
            }
            "ins" => {
                if let Some(author) = v.attr("data-author") {
                    m.ins = Some(Change { author: author.into(), date: v.attr("data-date").unwrap_or("").into(), moved: v.attr("data-move").unwrap_or("").into() });
                } else {
                    m.underline = "single".into();
                }
            }
            "del" => {
                if let Some(author) = v.attr("data-author") {
                    m.del = Some(Change { author: author.into(), date: v.attr("data-date").unwrap_or("").into(), moved: v.attr("data-move").unwrap_or("").into() });
                } else {
                    m.strike = true;
                }
            }
            "font" => {
                if let Some(color) = v.attr("color") {
                    m.color = util::normalize_color(color);
                }
                if let Some(face) = v.attr("face") {
                    m.font = face.split(',').next().unwrap_or("").trim().trim_matches(['"', '\'']).to_string();
                }
                if let Some(size) = v.attr("size").and_then(|s| s.parse::<usize>().ok()) {
                    m.size = [7.5, 10.0, 12.0, 13.5, 18.0, 24.0, 36.0][size.clamp(1, 7) - 1];
                }
            }
            "br" => {
                let p = self.open(tpl);
                p.inlines.push(Inline::Break);
                return;
            }
            "img" => {
                self.image(element, style, tpl);
                return;
            }
            "input" if v.attr("type") == Some("checkbox") => return,
            "o:p" | "p" => {}
            _ => {}
        }
        if matches!(name, "s" | "strike") {
            // (The look of this line is not the one of an underline round it.)
            let rest: Vec<(String, String)> = style.iter().filter(|(k, _)| !k.starts_with("text-decoration")).cloned().collect();
            apply_marks(m, &rest);
            m.x.read_css(&rest);
        } else {
            apply_marks(m, style);
            m.x.read_css(style);
        }
        if m.x.line_color == "#000000" && m.underline.is_empty() {
            m.x.line_color.clear();
        }
        if style.iter().any(|(k, _)| k == "--eo") {
            m.font = tpl.marks.font.clone();
        }
        m.x.hidden |= v.attr("data-hidden").is_some();
        m.x.overline |= v.attr("data-over").is_some();
        for (dst, name) in [(&mut m.x.lang, "data-lang"), (&mut m.x.style, "data-cs")] {
            if let Some(value) = v.attr(name) {
                *dst = value.to_string();
            }
        }
        if let Some(was) = v.attr("data-was").and_then(|w| serde_json::from_str::<crate::fmtx::FormatWas>(w).ok()) {
            m.x.was = Some(Box::new(was));
        }
        if let Some(effect) = v.attr("data-fx") {
            m.effect = crate::effects::Effect::parse(effect).text();
        }
        if let Some(control) = v.attr("data-ctl").and_then(|c| serde_json::from_str::<Control>(c).ok()) {
            m.control = Some(Box::new(control));
        }
        if name == "ruby" || ["data-ruby", "data-enclose", "data-stack"].iter().any(|a| v.attr(a).is_some()) {
            self.one_run(element, name, tpl, &inner);
            return;
        }
        // Editor inline objects.
        if let Some(field) = v.attr("data-field") {
            // A kept field (fieldcode.rs): the text it holds is its result.
            let field = if crate::fieldcode::is_code(field) { crate::fieldcode::make(&crate::fieldcode::from_printable(&field[4..]), &element.text().collect::<String>().replace('\u{200b}', "")) } else { field.to_string() };
            let p = self.open(tpl);
            p.inlines.push(Inline::Field { field });
            return;
        }
        if let Some(note) = v.attr("data-note") {
            let endnote = v.attr("data-endnote").is_some();
            let p = self.open(tpl);
            p.inlines.push(Inline::Note { id: note.to_string(), endnote });
            return;
        }
        if let Some(tex) = v.attr("data-tex") {
            let mut place = place_of(&element);
            place.fx = v.attr("data-ix").map(|x| Box::new(crate::objx::ImageX::read(Some(x)))).filter(|x| !x.is_empty());
            if v.attr("data-hidden").is_some() {
                place.fx.get_or_insert_with(Default::default).hidden = true;
            } else if let Some(fx) = place.fx.as_mut() {
                fx.hidden = false;
            }
            let p = self.open(tpl);
            p.inlines.push(Inline::Equation { tex: tex.to_string(), place });
            return;
        }
        if name == "math" {
            let tex = v.attr("alttext").map(String::from).unwrap_or_else(|| element.text().collect());
            let p = self.open(tpl);
            p.inlines.push(Inline::Equation { tex, place: Place::default() });
            return;
        }
        if let Some(kind) = v.attr("data-shape") {
            let (blocks, parts) = if class_has(&element, "drawn") { self.drawn(element) } else { Default::default() };
            let num = |name: &str| v.attr(name).and_then(|x| x.parse().ok()).unwrap_or(0.0);
            let shape = Shape {
                kind: kind.to_string(),
                width: num("data-w"),
                height: num("data-h"),
                fill: v.attr("data-fill").unwrap_or("").into(),
                stroke: v.attr("data-stroke").unwrap_or("").into(),
                stroke_width: num("data-sw"),
                text: if class_has(&element, "drawn") { crate::drawx::plain(&blocks) } else { v.attr("data-text").map(String::from).unwrap_or_else(|| element.text().collect()) },
                float: v.attr("data-float").unwrap_or("").into(),
                place: place_of(&element),
                name: v.attr("data-name").unwrap_or("").into(),
                next: v.attr("data-next").unwrap_or("").into(),
                fx: crate::objx::ImageX { hidden: v.attr("data-hidden").is_some(), ..crate::objx::ImageX::read(v.attr("data-ix")) },
                blocks,
                parts,
            };
            let p = self.open(tpl);
            p.inlines.push(Inline::Shape(shape));
            return;
        }
        if let Some(id) = v.attr("data-comment") {
            m.comment = id.to_string();
            if let Some(text) = v.attr("data-comment-text") {
                if !self.comments.iter().any(|c| c.id == id) {
                    self.comments.push(Comment {
                        id: id.to_string(),
                        author: v.attr("data-comment-author").unwrap_or("").into(),
                        date: v.attr("data-comment-date").unwrap_or("").into(),
                        text: text.to_string(),
                        done: v.attr("data-comment-done") == Some("1"),
                        replies: v.attr("data-comment-replies").and_then(|r| serde_json::from_str(r).ok()).unwrap_or_default(),
                        sign: v.attr("data-comment-sign").unwrap_or("").into(),
                    });
                }
            }
        }
        if v.attr("data-tab").is_some() {
            let p = self.open(tpl);
            p.inlines.push(Inline::Tab);
            return;
        }
        for child in element.children() {
            self.node(child, &inner);
        }
    }

    /// What is in a drawn shape: its paragraphs and tables, and a group's objects.
    fn drawn(&mut self, element: ElementRef) -> (Vec<Block>, Vec<Inline>) {
        let mut sub = Builder { blocks: Vec::new(), current: None, pending_item: None, footnotes: Vec::new(), comments: Vec::new(), images: Vec::new() };
        let mut parts = Vec::new();
        let tpl = Tpl { style: "p".into(), ..Default::default() };
        for child in element.children().filter_map(ElementRef::wrap) {
            let v = child.value();
            if class_has(&child, "bx") {
                sub.children(*child, &tpl);
                sub.flush();
            } else if v.name() == "img" || v.attr("data-shape").is_some() || v.attr("data-tex").is_some() {
                let mut one = Builder { blocks: Vec::new(), current: None, pending_item: None, footnotes: Vec::new(), comments: Vec::new(), images: Vec::new() };
                one.element(child, &tpl);
                parts.extend(one.current.map(|p| p.inlines).unwrap_or_default());
                self.images.extend(one.images);
            }
        }
        self.comments.extend(sub.comments);
        self.images.extend(sub.images);
        (sub.blocks, parts)
    }

    /// Ruby, enclosed and stacked letters: all the element's text as one run.
    fn one_run(&mut self, element: ElementRef, name: &str, tpl: &Tpl, inner: &Tpl) {
        let mut sub = Builder { blocks: Vec::new(), current: None, pending_item: None, footnotes: Vec::new(), comments: Vec::new(), images: Vec::new() };
        sub.open(inner);
        sub.children(*element, inner);
        let mut run: Option<TextRun> = None;
        for inline in sub.current.map(|p| p.inlines).unwrap_or_default() {
            if let Inline::Text(t) = inline {
                match run.as_mut() {
                    Some(r) => r.text.push_str(&t.text),
                    None => run = Some(t),
                }
            }
        }
        let Some(mut run) = run.filter(|r| !r.text.trim().is_empty()) else { return };
        let v = element.value();
        if let Some(ruby) = v.attr("data-ruby") {
            run.marks.ruby = ruby.trim().to_string();
            run.marks.ruby_under = v.attr("data-under").is_some();
        } else if name == "ruby" {
            run.marks.ruby = element.descendants().filter_map(ElementRef::wrap).filter(|e| e.value().name() == "rt").flat_map(|e| e.text().collect::<Vec<_>>()).collect::<String>().trim().to_string();
            run.marks.ruby_under = style_pairs(v.attr("style").unwrap_or("")).iter().any(|(k, v)| k == "ruby-position" && v == "under");
            run.text = run.text.trim().to_string();
        } else {
            run.marks.enclose = v.attr("data-enclose").filter(|s| crate::effects::SHAPES.contains(s)).unwrap_or("").to_string();
            run.marks.stack = v.attr("data-stack").is_some();
        }
        self.open(tpl).inlines.push(Inline::Text(run));
    }

    fn image(&mut self, element: ElementRef, style: &[(String, String)], tpl: &Tpl) {
        let v = element.value();
        let Some(src) = v.attr("src") else { return };
        let mut image = Image { src: src.to_string(), alt: v.attr("alt").unwrap_or("").into(), ..Default::default() };
        let length = |value: Option<&str>| value.and_then(|s| if s.chars().all(|c| c.is_ascii_digit() || c == '.') { s.parse::<f32>().ok().map(|px| px * 0.75) } else { util::parse_length(s) });
        image.width = length(v.attr("width")).unwrap_or(0.0);
        image.height = length(v.attr("height")).unwrap_or(0.0);
        for (k, value) in style {
            match k.as_str() {
                "width" => image.width = util::parse_length(value).unwrap_or(image.width),
                "height" => image.height = util::parse_length(value).unwrap_or(image.height),
                "float" => image.float = value.clone(),
                _ => {}
            }
        }
        if let Some(float) = v.attr("data-float").or(v.attr("align")) {
            if float == "left" || float == "right" {
                image.float = float.into();
            }
        }
        // Placement written by MyOmniDocs (the editor or an export): wrap, align, offsets, distance.
        if let Some(wrap) = v.attr("data-wrap") {
            let num = |name: &str| v.attr(name).and_then(|s| s.parse::<f32>().ok()).unwrap_or(0.0);
            image.x = util::round2(num("data-x"));
            image.y = util::round2(num("data-y"));
            image.dist = util::round2(num("data-dist"));
            image.set_placement(wrap, v.attr("data-align").unwrap_or("left"));
        } else if image.float == "left" || image.float == "right" {
            let float = image.float.clone();
            image.set_placement("square", &float);
        } else {
            image.float.clear();
        }
        image.fx = crate::objx::ImageX::read(v.attr("data-ix"));
        image.fx.hidden = v.attr("data-hidden").is_some();
        image.caption = v.attr("data-caption").unwrap_or("").to_string();
        // A chart, diagram or drawing kept as data (written by MyOmniDocs).
        if let (Some(kind), Some(data)) = (v.attr("data-graphic"), v.attr("data-graphic-data")) {
            if let Ok(data) = serde_json::from_str(data) {
                let graphic = Graphic { kind: kind.to_string(), data };
                if image.src.is_empty() {
                    image.src = crate::graphics::picture_for(&graphic);
                }
                image.graphic = Some(graphic);
            }
        }
        image.width = util::round2(image.width);
        image.height = util::round2(image.height);
        if image.src.starts_with("data:") {
            self.images.push(image.src.clone());
        }
        let p = self.open(tpl);
        p.inlines.push(Inline::Image(image));
    }

    fn table(&mut self, element: ElementRef) -> Table {
        let mut table = Table { borders: "grid".into(), ..Default::default() };
        let v = element.value();
        if v.attr("border") == Some("0") || class_has(&element, "no-borders") {
            table.borders = "none".into();
        }
        if let Some(borders) = v.attr("data-borders") {
            table.borders = borders.to_string();
        }
        table.x = crate::objx::TableX::read(v.attr("data-tx"));
        table.x.place.lines = v.attr("data-ln").unwrap_or_default().to_string();
        if let Some(style) = v.attr("data-style") {
            table.style = style.to_string();
        }
        for (k, value) in style_pairs(v.attr("style").unwrap_or("")) {
            if k == "margin-left" && value == "auto" {
                table.align = "center".into();
            }
        }
        if let Some(align) = v.attr("align") {
            table.align = align.to_ascii_lowercase();
        }
        if let Some(align) = v.attr("data-align") {
            table.align = align.to_string();
        }
        // A table the text goes around (written by MyOmniDocs, or a float from another program).
        let float = style_pairs(v.attr("style").unwrap_or("")).into_iter().find(|(k, _)| k == "float").map(|(_, value)| value);
        if let Some(over @ ("behind" | "front")) = v.attr("data-wrap") {
            table.wrap = over.into();
        } else if v.attr("data-wrap") == Some("square") || matches!(float.as_deref(), Some("left" | "right")) {
            table.wrap = "square".into();
            if v.attr("data-align").is_none() {
                table.align = if float.as_deref() == Some("right") { "right".into() } else if table.x.place.is_empty() { "left".into() } else { String::new() };
            }
            table.dist = util::round2(v.attr("data-dist").and_then(|s| s.parse::<f32>().ok()).unwrap_or(6.0));
        }
        // Column widths from <col>.
        for col in element.descendants().filter_map(ElementRef::wrap).filter(|e| e.value().name() == "col") {
            let width = col
                .value()
                .attr("width")
                .and_then(|w| w.parse::<f32>().ok().map(|px| px * 0.75))
                .or_else(|| style_pairs(col.value().attr("style").unwrap_or("")).iter().find(|(k, _)| k == "width").and_then(|(_, v)| util::parse_length(v)));
            if let Some(width) = width {
                table.widths.push(util::round2(width));
            }
        }
        // Rows of this table only (not of nested tables).
        let mut rows = Vec::new();
        collect_rows(element, &mut rows);
        for (tr, header) in rows {
            let mut row = Row::default();
            // A row's minimum height (dragged in the editor, or written by another program).
            if let Some(h) = style_pairs(tr.value().attr("style").unwrap_or("")).iter().find(|(k, _)| k == "height").and_then(|(_, v)| util::parse_length(v)) {
                row.height = util::round2(h);
            }
            if header {
                table.header_rows += 1;
            }
            for td in tr.children().filter_map(ElementRef::wrap).filter(|e| e.value().name() == "td" || e.value().name() == "th") {
                let cv = td.value();
                let mut cell = Cell {
                    colspan: cv.attr("colspan").and_then(|v| v.parse().ok()).unwrap_or(1).max(1),
                    rowspan: cv.attr("rowspan").and_then(|v| v.parse().ok()).unwrap_or(1).max(1),
                    ..Default::default()
                };
                cell.x = crate::objx::CellX::read(cv.attr("data-cx"));
                let pairs = style_pairs(cv.attr("style").unwrap_or(""));
                if cv.attr("data-cell-borders").is_some() {
                    cell.borders = alike_borders(&pairs);
                }
                for (k, value) in &pairs {
                    match k.as_str() {
                        "background-color" | "background" => cell.shading = util::normalize_color(value),
                        "vertical-align" => cell.valign = value.clone(),
                        // Borders of the cell's own (written by MyOmniDocs: the table draw tool).
                        "border-top" | "border-right" | "border-bottom" | "border-left" if cv.attr("data-cell-borders").is_some() => {
                            cell.borders.resize(4, String::new());
                            let side = ["border-top", "border-right", "border-bottom", "border-left"].iter().position(|s| s == k).unwrap_or(0);
                            cell.borders[side] = cell_border(value);
                        }
                        _ => {}
                    }
                }
                if let Some(bg) = cv.attr("bgcolor") {
                    cell.shading = util::normalize_color(bg);
                }
                let mut inner = Builder { blocks: Vec::new(), current: None, pending_item: None, footnotes: Vec::new(), comments: Vec::new(), images: Vec::new() };
                let mut tpl = Tpl { style: "p".into(), ..Default::default() };
                if cv.name() == "th" && !table.x.plain_heads {
                    tpl.marks.bold = true;
                }
                apply_marks(&mut tpl.marks, &pairs);
                inner.children(*td, &tpl);
                inner.flush();
                if inner.blocks.is_empty() {
                    inner.blocks.push(Block::Paragraph(Paragraph::text("p", "")));
                }
                self.comments.extend(inner.comments);
                cell.blocks = inner.blocks;
                row.cells.push(cell);
            }
            table.rows.push(row);
        }
        if let Some(caption) = element.children().filter_map(ElementRef::wrap).find(|e| e.value().name() == "caption") {
            let mut inner = Builder { blocks: Vec::new(), current: None, pending_item: None, footnotes: Vec::new(), comments: Vec::new(), images: Vec::new() };
            inner.children(*caption, &Tpl { style: "p".into(), ..Default::default() });
            inner.flush();
            self.comments.extend(inner.comments);
            table.caption = crate::import::hwp_table::caption_line(&inner.blocks);
            // (One plain line is only its text.)
            let plain = caption.children().all(|c| c.value().is_text());
            if !plain && !table.caption.is_empty() {
                table.caption_blocks = inner.blocks;
            }
        }
        table
    }
}

/// The four borders of a cell when its style says them together: `border: …`, or the widths, styles and colours
/// of all sides (so a browser writes four that are alike). Empty when it does not.
fn alike_borders(pairs: &[(String, String)]) -> Vec<String> {
    let of = |name: &str| pairs.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str());
    if let Some(all) = of("border") {
        return vec![cell_border(all); 4];
    }
    let Some(style) = of("border-style") else { return Vec::new() };
    // One to four values: top, right, bottom, left.
    let side = |list: Option<&str>, n: usize| {
        let compact = list.unwrap_or("").replace(", ", ",");
        let parts: Vec<&str> = compact.split_whitespace().collect();
        let at = match (parts.len(), n) {
            (0, _) => return String::new(),
            (4.., n) => n,
            (3, 3) | (2, 1 | 3) => 1,
            (2 | 1, _) => 0,
            (_, n) => n,
        };
        parts[at].to_string()
    };
    (0..4).map(|n| cell_border(&format!("{} {} {}", side(of("border-width"), n), side(Some(style), n), side(of("border-color"), n)))).collect()
}

/// A cell's own border from CSS: "none" (no line), "0.5pt solid #000000", or "" when it says nothing.
fn cell_border(css: &str) -> String {
    let (mut width, mut style, mut color) = (0.5, String::new(), "#000000".to_string());
    // (A colour as rgb(…) has spaces of its own.)
    let compact = css.replace(", ", ",");
    for part in compact.split_whitespace() {
        if matches!(part, "none" | "hidden") {
            return "none".into();
        }
        if matches!(part, "solid" | "dashed" | "dotted" | "double") {
            style = part.into();
        } else if let Some(w) = util::parse_length(part) {
            width = util::round2(w);
        } else if !util::normalize_color(part).is_empty() {
            color = util::normalize_color(part);
        }
    }
    if style.is_empty() { String::new() } else { format!("{width}pt {style} {color}") }
}

/// The placement MyOmniDocs writes on a shape or an equation (data-wrap, data-align, data-x, data-y, data-dist).
fn place_of(element: &ElementRef) -> Place {
    let v = element.value();
    let Some(wrap) = v.attr("data-wrap") else { return Place::default() };
    let num = |name: &str| util::round2(v.attr(name).and_then(|s| s.parse::<f32>().ok()).unwrap_or(0.0));
    Place::new(wrap, v.attr("data-align").unwrap_or(""), num("data-x"), num("data-y"), num("data-dist"))
}

fn collect_rows<'a>(element: ElementRef<'a>, rows: &mut Vec<(ElementRef<'a>, bool)>) {
    for child in element.children().filter_map(ElementRef::wrap) {
        match child.value().name() {
            "tr" => {
                // (Rows of heading cells only, from the first row on.)
                let header = child.parent().and_then(ElementRef::wrap).is_some_and(|p| p.value().name() == "thead")
                    || (rows.iter().all(|r| r.1) && child.children().filter_map(ElementRef::wrap).all(|c| c.value().name() == "th") && child.children().filter_map(ElementRef::wrap).count() > 0);
                rows.push((child, header));
            }
            "thead" | "tbody" | "tfoot" => collect_rows(child, rows),
            _ => {}
        }
    }
}

fn style_from_class(class: &str) -> Option<&str> {
    Some(match class {
        // A style of the user's own.
        own if own.starts_with("u-") => own,
        "title" | "MsoTitle" => "title",
        "subtitle" | "MsoSubtitle" => "subtitle",
        "quote" | "MsoQuote" => "quote",
        "intense" | "MsoIntenseQuote" => "intense",
        "code" => "code",
        "caption" | "MsoCaption" => "caption",
        "nospacing" | "MsoNoSpacing" => "nospacing",
        _ => return style_from_name(class).filter(|s| s.starts_with('h')),
    })
}

/// A list item pasted from the DOCX layout: "mso-list: l0 level2 lfo1" and a hidden marker span.
fn word_list(element: ElementRef, style: &[(String, String)]) -> ListInfo {
    let spec = style.iter().find(|(k, _)| k == "mso-list").map(|(_, v)| v.to_ascii_lowercase()).unwrap_or_default();
    let level = spec.split_whitespace().find_map(|w| w.strip_prefix("level")).and_then(|n| n.parse::<u8>().ok()).unwrap_or(1).saturating_sub(1);
    let marker: String = element
        .descendants()
        .filter_map(ElementRef::wrap)
        .find(|e| style_pairs(e.value().attr("style").unwrap_or("")).iter().any(|(k, v)| k == "mso-list" && v.eq_ignore_ascii_case("ignore")))
        .map(|e| e.text().collect::<String>())
        .unwrap_or_default();
    let marker = marker.trim();
    let first = marker.chars().next().unwrap_or('•');
    let ordered = first.is_ascii_alphanumeric();
    let format = if first.is_ascii_digit() {
        "decimal"
    } else if marker.starts_with(['i', 'v', 'x']) && marker.len() > 1 && marker.trim_end_matches(['.', ')']).chars().all(|c| "ivxlc".contains(c)) {
        "lower-roman"
    } else if marker.starts_with(['I', 'V', 'X']) && marker.trim_end_matches(['.', ')']).chars().all(|c| "IVXLC".contains(c)) {
        "upper-roman"
    } else if first.is_ascii_lowercase() {
        "lower-alpha"
    } else if first.is_ascii_uppercase() {
        "upper-alpha"
    } else if first == 'o' {
        "circle"
    } else if first == '§' || first == '▪' {
        "square"
    } else {
        "disc"
    };
    ListInfo { ordered, level, format: format.into(), start: 1, checked: None }
}

fn apply_marks(m: &mut Marks, style: &[(String, String)]) {
    for (k, v) in style {
        let lower = v.to_ascii_lowercase();
        match k.as_str() {
            "font-weight" => {
                m.bold = lower == "bold" || lower == "bolder" || lower.parse::<u32>().is_ok_and(|n| n >= 600);
                m.x.no_bold = !m.bold;
            }
            "font-style" => {
                m.italic = lower == "italic" || lower == "oblique";
                m.x.no_italic = !m.italic;
            }
            "text-decoration" | "text-decoration-line" => {
                if lower.contains("underline") {
                    m.underline = if lower.contains("double") {
                        "double"
                    } else if lower.contains("dotted") {
                        "dotted"
                    } else if lower.contains("dashed") {
                        "dashed"
                    } else if lower.contains("wavy") {
                        "wavy"
                    } else {
                        "single"
                    }
                    .into();
                }
                m.x.overline |= lower.contains("overline");
                if lower.contains("line-through") {
                    m.strike = true;
                }
                if lower == "none" {
                    m.underline.clear();
                    m.strike = false;
                }
            }
            "text-decoration-style" if !m.underline.is_empty() => m.underline = if lower == "solid" { "single".into() } else { lower.clone() },
            "color" => m.color = util::normalize_color(v),
            "background-color" | "background" | "mso-highlight" => {
                let color = util::normalize_color(v.split_whitespace().next().unwrap_or(""));
                if !color.is_empty() && color != "#ffffff" {
                    m.highlight = color;
                }
            }
            "font-family" => {
                let family = v.split(',').next().unwrap_or("").trim().trim_matches(['"', '\'']).to_string();
                if ["monospace", "courier new", "consolas", "menlo", "monaco"].contains(&family.to_ascii_lowercase().as_str()) {
                    m.code = true;
                } else if !["inherit", "initial", "sans-serif", "serif", "system-ui", "-apple-system"].contains(&family.to_ascii_lowercase().as_str()) {
                    m.font = family;
                }
            }
            "font-size" => {
                if let Some(size) = util::parse_length(v) {
                    m.size = util::round2(size);
                } else if let Some(word) = match lower.as_str() {
                    "x-small" => Some(7.5),
                    "small" => Some(10.0),
                    "medium" => Some(12.0),
                    "large" => Some(13.5),
                    "x-large" => Some(18.0),
                    "xx-large" => Some(24.0),
                    _ => None,
                } {
                    m.size = word;
                }
            }
            "vertical-align" => match lower.as_str() {
                "super" => m.sup = true,
                "sub" => m.sub = true,
                _ => {}
            },
            "font-variant" | "font-variant-caps" if lower.contains("small-caps") => m.small_caps = true,
            "text-transform" if lower == "uppercase" => m.caps = true,
            "letter-spacing" => m.spacing = util::parse_length(v).unwrap_or(0.0),
            _ => {}
        }
    }
}

fn apply_paragraph_style(tpl: &mut Tpl, style: &[(String, String)]) {
    for (k, v) in style {
        match k.as_str() {
            // (The last line too: distributed.)
            "text-align-last" if v == "justify" => tpl.align = "distribute".into(),
            "text-justify" if v == "inter-word" && tpl.align == "distribute" => tpl.align = "divide".into(),
            "text-align" => {
                tpl.align = match v.to_ascii_lowercase().as_str() {
                    "center" => "center",
                    "right" | "end" => "right",
                    "justify" => "justify",
                    _ => "",
                }
                .into()
            }
            "background-color" | "background" if tpl.shading.is_empty() => {
                // Paragraph shading only on block elements.
            }
            _ => {}
        }
    }
}

fn apply_spacing(p: &mut Paragraph, style: &[(String, String)]) {
    for (k, v) in style {
        match k.as_str() {
            "margin-left" | "padding-left" | "margin-inline-start" => {
                if let Some(len) = util::parse_length(v) {
                    p.indent_left = util::round2(len.max(0.0));
                }
            }
            "margin-right" | "margin-inline-end" => p.indent_right = util::parse_length(v).map(util::round2).unwrap_or(p.indent_right),
            "text-indent" => p.indent_first = util::parse_length(v).map(util::round2).unwrap_or(0.0),
            "margin-top" | "margin-block-start" => p.space_before = util::parse_length(v).map(util::round2),
            "margin-bottom" | "margin-block-end" => p.space_after = util::parse_length(v).map(util::round2),
            // MyOmniDocs's own: calc(m * var(--line, …)), m lines (export/html.rs).
            "line-height" if v.trim_start().starts_with("calc(") => {
                p.line_height = v.trim_start()[5..].split('*').next().and_then(|n| n.trim().parse::<f32>().ok()).filter(|n| *n > 0.2 && *n < 6.0).map(util::round2);
            }
            "line-height" => {
                p.line_height = v
                    .trim_end_matches('%')
                    .parse::<f32>()
                    .ok()
                    .map(|n| if v.ends_with('%') { n / 100.0 } else { n })
                    .filter(|n| *n > 0.2 && *n < 6.0)
                    // CSS 1.15 is the DOCX layout's single spacing (export/html.rs writes the multiple × 1.15).
                    .map(|n| n / 1.15)
                    .map(util::round2)
            }
            "background-color" | "background" => p.shading = util::normalize_color(v.split_whitespace().next().unwrap_or("")),
            "border" | "border-top" | "border-left" if !v.contains("none") => p.border = v.clone(),
            "page-break-before" | "break-before" => p.page_break_before = v == "always" || v == "page",
            "page-break-after" | "break-after" => p.keep_with_next = v == "avoid" || v == "avoid-page",
            "page-break-inside" | "break-inside" => p.keep_lines = v == "avoid" || v == "avoid-page",
            "direction" => p.rtl = v == "rtl",
            _ => {}
        }
    }
    if p.border.contains("none") {
        p.border.clear();
    }
}

/// No-break spaces that only keep HTML from dropping a space (at a paragraph's ends and beside other
/// spaces; export/html.rs writes them so) are spaces. One alone in a paragraph makes it an empty one.
fn soft_spaces(list: &mut [Inline]) {
    if let [Inline::Text(only)] = list {
        if only.text == "\u{a0}" {
            only.text.clear();
            return;
        }
    }
    let Some(end) = list.iter().rposition(|i| matches!(i, Inline::Text(r) if !r.text.is_empty())) else { return };
    let tail = end + 1 == list.len();
    let mut before = true;
    for at in 0..=end {
        let next = match list.get(at + 1) {
            Some(Inline::Text(r)) => r.text.chars().next(),
            _ => None,
        };
        match &mut list[at] {
            Inline::Text(run) => {
                if run.text.contains('\u{a0}') {
                    let chars: Vec<char> = run.text.chars().collect();
                    let mut out = String::with_capacity(run.text.len());
                    for (n, &c) in chars.iter().enumerate() {
                        let after = chars.get(n + 1).copied().or(next);
                        let soft = c == '\u{a0}' && (before || matches!(after, Some(' ' | '\u{a0}')) || (tail && at == end && n + 1 == chars.len()));
                        before = c == ' ' || soft;
                        out.push(if soft { ' ' } else { c });
                    }
                    run.text = out;
                } else if let Some(c) = run.text.chars().last() {
                    before = c == ' ';
                }
            }
            other => before = matches!(other, Inline::Break),
        }
    }
}

/// Spaces at the start and end of a paragraph are HTML formatting, not text.
fn trim_paragraph(p: &mut Paragraph) {
    let formatting = |c: char| c.is_whitespace() && c != '\u{a0}';
    if p.style == "code" {
        return;
    }
    if let Some(Inline::Text(run)) = p.inlines.first_mut() {
        run.text = run.text.trim_start_matches(formatting).to_string();
    }
    if let Some(Inline::Text(run)) = p.inlines.last_mut() {
        run.text = run.text.trim_end_matches(formatting).to_string();
    }
    soft_spaces(&mut p.inlines);
    p.inlines.retain(|i| !matches!(i, Inline::Text(run) if run.text.is_empty()));
}

/// The heading anchors export/html.rs makes up ("h-12"), which are positions, not names.
fn is_generated_id(id: &str) -> bool {
    id.strip_prefix("h-").is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}
