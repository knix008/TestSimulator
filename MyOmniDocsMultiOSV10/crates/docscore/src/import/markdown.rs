//! Markdown (CommonMark + GitHub tables, task lists, strikethrough, footnotes, math).

use super::{merge_runs, push_text};
use crate::model::*;
use pulldown_cmark::{Alignment, CodeBlockKind, Event, HeadingLevel, Options, Parser, Tag, TagEnd};

struct Frame {
    blocks: Vec<Block>,
    note: Option<String>,
}

struct TableState {
    table: Table,
    row: Row,
    cell_marks: bool,
}

struct Md {
    frames: Vec<Frame>,
    current: Option<Paragraph>,
    marks: Vec<Marks>,
    lists: Vec<ListInfo>,
    pending_item: Option<ListInfo>,
    quote: u32,
    style: Option<String>,
    code: bool,
    tables: Vec<TableState>,
    table_aligns: Vec<Vec<Alignment>>,
    image: Option<Image>,
    notes: Vec<Note>,
}

pub fn read(text: &str) -> Document {
    let options = Options::ENABLE_TABLES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_FOOTNOTES
        | Options::ENABLE_MATH
        | Options::ENABLE_SUPERSCRIPT
        | Options::ENABLE_SUBSCRIPT
        | Options::ENABLE_YAML_STYLE_METADATA_BLOCKS;
    let mut md = Md {
        frames: vec![Frame { blocks: Vec::new(), note: None }],
        current: None,
        marks: vec![Marks::default()],
        lists: Vec::new(),
        pending_item: None,
        quote: 0,
        style: None,
        code: false,
        tables: Vec::new(),
        table_aligns: Vec::new(),
        image: None,
        notes: Vec::new(),
    };
    let mut doc = Document::new();
    let mut in_meta = false;
    for event in Parser::new_ext(text, options) {
        match event {
            Event::Start(Tag::MetadataBlock(_)) => in_meta = true,
            Event::End(TagEnd::MetadataBlock(_)) => in_meta = false,
            Event::Text(text) if in_meta => {
                for line in text.lines() {
                    if let Some((key, value)) = line.split_once(':') {
                        let value = value.trim().trim_matches('"').to_string();
                        match key.trim() {
                            "title" => doc.meta.title = value,
                            "author" => doc.meta.author = value,
                            "subject" => doc.meta.subject = value,
                            "keywords" => doc.meta.keywords = value,
                            "description" => doc.meta.description = value,
                            _ => {}
                        }
                    }
                }
            }
            event => md.event(event),
        }
    }
    md.flush();
    let root = md.frames.remove(0);
    doc.blocks = root.blocks;
    doc.footnotes = md.notes;
    // Footnote labels can be words: number them in order of the references.
    renumber_notes(&mut doc);
    doc
}

fn renumber_notes(doc: &mut Document) {
    let mut order = Vec::new();
    fn walk(blocks: &mut [Block], order: &mut Vec<String>) {
        for block in blocks {
            match block {
                Block::Paragraph(p) => {
                    for inline in &mut p.inlines {
                        if let Inline::Note { id, .. } = inline {
                            let index = order.iter().position(|o| o == id).unwrap_or_else(|| {
                                order.push(id.clone());
                                order.len() - 1
                            });
                            *id = (index + 1).to_string();
                        }
                    }
                }
                Block::Table(t) => {
                    for row in &mut t.rows {
                        for cell in &mut row.cells {
                            walk(&mut cell.blocks, order);
                        }
                    }
                }
                _ => {}
            }
        }
    }
    walk(&mut doc.blocks, &mut order);
    let mut notes: Vec<Note> = Vec::new();
    for (index, label) in order.iter().enumerate() {
        if let Some(note) = doc.footnotes.iter().find(|n| &n.id == label) {
            notes.push(Note { id: (index + 1).to_string(), blocks: note.blocks.clone() });
        }
    }
    doc.footnotes = notes;
}

impl Md {
    fn marks(&self) -> Marks {
        self.marks.last().cloned().unwrap_or_default()
    }

    fn push_marks(&mut self, change: impl FnOnce(&mut Marks)) {
        let mut m = self.marks();
        change(&mut m);
        self.marks.push(m);
    }

    fn sink(&mut self) -> &mut Vec<Block> {
        &mut self.frames.last_mut().expect("root frame").blocks
    }

    fn open(&mut self) -> &mut Paragraph {
        if self.current.is_none() {
            let style = self.style.clone().unwrap_or_else(|| if self.code { "code".into() } else if self.quote > 0 { "quote".into() } else { "p".into() });
            let mut p = Paragraph { style, ..Default::default() };
            if let Some(item) = self.pending_item.take() {
                p.list = Some(item);
            } else if let Some(list) = self.lists.last() {
                p.indent_left = 18.0 * f32::from(list.level + 1);
            }
            self.current = Some(p);
        }
        self.current.as_mut().expect("open")
    }

    fn flush(&mut self) {
        if let Some(mut p) = self.current.take() {
            p.inlines = merge_runs(std::mem::take(&mut p.inlines));
            if self.tables.is_empty() {
                self.sink().push(Block::Paragraph(p));
            } else if let Some(state) = self.tables.last_mut() {
                if let Some(cell) = state.row.cells.last_mut() {
                    cell.blocks.push(Block::Paragraph(p));
                }
            }
        }
    }

    fn text(&mut self, text: &str) {
        if let Some(image) = self.image.as_mut() {
            image.alt.push_str(text);
            return;
        }
        let marks = self.marks();
        let p = self.open();
        push_text(&mut p.inlines, text, &marks);
    }

    fn event(&mut self, event: Event) {
        match event {
            Event::Start(tag) => self.start(tag),
            Event::End(tag) => self.end(tag),
            Event::Text(text) => {
                if self.code {
                    // A code block: one paragraph per line.
                    let mut lines = text.split('\n').peekable();
                    while let Some(line) = lines.next() {
                        if lines.peek().is_none() && line.is_empty() {
                            break;
                        }
                        let marks = self.marks();
                        let p = self.open();
                        push_text(&mut p.inlines, line, &marks);
                        if lines.peek().is_some() {
                            self.flush();
                        }
                    }
                } else {
                    self.text(&text);
                }
            }
            Event::Code(code) => {
                let mut marks = self.marks();
                marks.code = true;
                let p = self.open();
                push_text(&mut p.inlines, &code, &marks);
            }
            Event::InlineMath(tex) | Event::DisplayMath(tex) => {
                let p = self.open();
                p.inlines.push(Inline::Equation { tex: tex.to_string(), place: Default::default() });
            }
            Event::Html(html) | Event::InlineHtml(html) => {
                let lower = html.trim().to_ascii_lowercase();
                if lower.starts_with("<br") {
                    self.open().inlines.push(Inline::Break);
                } else if lower.contains("page-break") || lower.contains("pagebreak") {
                    self.flush();
                    self.sink().push(Block::PageBreak);
                } else if lower.starts_with("<!--") {
                } else if !lower.starts_with('<') {
                    self.text(&html);
                } else if lower.starts_with("<img") || lower.starts_with("<table") || lower.starts_with("<div") || lower.starts_with("<p") {
                    let inner = super::html::read(&html);
                    self.flush();
                    for block in inner.blocks {
                        self.sink().push(block);
                    }
                } else if lower.starts_with("<sup>") || lower.starts_with("<sub>") || lower.starts_with("<u>") || lower.starts_with("<mark>") {
                    let tag = lower.trim_start_matches('<').trim_end_matches('>').to_string();
                    self.push_marks(|m| match tag.as_str() {
                        "sup" => m.sup = true,
                        "sub" => m.sub = true,
                        "u" => m.underline = "single".into(),
                        _ => m.highlight = "#ffff00".into(),
                    });
                } else if ["</sup>", "</sub>", "</u>", "</mark>"].contains(&lower.as_str()) && self.marks.len() > 1 {
                    self.marks.pop();
                }
            }
            Event::SoftBreak => self.text(" "),
            Event::HardBreak => self.open().inlines.push(Inline::Break),
            Event::Rule => {
                self.flush();
                self.sink().push(Block::Rule);
            }
            Event::FootnoteReference(label) => {
                let p = self.open();
                p.inlines.push(Inline::Note { id: label.to_string(), endnote: false });
            }
            Event::TaskListMarker(checked) => {
                if let Some(list) = self.current.as_mut().and_then(|p| p.list.as_mut()) {
                    list.checked = Some(checked);
                } else if let Some(item) = self.pending_item.as_mut() {
                    item.checked = Some(checked);
                }
            }
        }
    }

    fn start(&mut self, tag: Tag) {
        match tag {
            Tag::Paragraph => self.flush(),
            Tag::Heading { level, .. } => {
                self.flush();
                self.style = Some(
                    match level {
                        HeadingLevel::H1 => "h1",
                        HeadingLevel::H2 => "h2",
                        HeadingLevel::H3 => "h3",
                        HeadingLevel::H4 => "h4",
                        HeadingLevel::H5 => "h5",
                        HeadingLevel::H6 => "h6",
                    }
                    .into(),
                );
            }
            Tag::BlockQuote(_) => {
                self.flush();
                self.quote += 1;
            }
            Tag::CodeBlock(kind) => {
                self.flush();
                self.code = true;
                let _ = matches!(kind, CodeBlockKind::Fenced(_));
            }
            Tag::List(start) => {
                self.flush();
                let level = self.lists.len() as u8;
                let ordered = start.is_some();
                let format = if ordered { "decimal" } else { ["disc", "circle", "square"][usize::from(level % 3)] };
                self.lists.push(ListInfo { ordered, level, format: format.into(), start: start.unwrap_or(1) as u32, checked: None });
            }
            Tag::Item => {
                self.flush();
                self.pending_item = self.lists.last().cloned();
            }
            Tag::FootnoteDefinition(label) => {
                self.flush();
                self.frames.push(Frame { blocks: Vec::new(), note: Some(label.to_string()) });
            }
            Tag::Table(aligns) => {
                self.flush();
                let _ = aligns.iter().filter(|a| **a != Alignment::None).count();
                self.tables.push(TableState { table: Table { borders: "grid".into(), header_rows: 1, ..Default::default() }, row: Row::default(), cell_marks: false });
                self.table_aligns.push(aligns);
            }
            Tag::TableHead => {
                if let Some(state) = self.tables.last_mut() {
                    state.cell_marks = true;
                    state.row = Row::default();
                }
            }
            Tag::TableRow => {
                if let Some(state) = self.tables.last_mut() {
                    state.cell_marks = false;
                    state.row = Row::default();
                }
            }
            Tag::TableCell => {
                let column = self.tables.last().map(|s| s.row.cells.len()).unwrap_or(0);
                let align = self.table_aligns.last().and_then(|a| a.get(column)).copied().unwrap_or(Alignment::None);
                let bold = self.tables.last().is_some_and(|s| s.cell_marks);
                if let Some(state) = self.tables.last_mut() {
                    state.row.cells.push(Cell::default());
                }
                self.push_marks(|m| m.bold |= bold);
                self.style = None;
                let p = self.open();
                p.align = match align {
                    Alignment::Center => "center".into(),
                    Alignment::Right => "right".into(),
                    _ => String::new(),
                };
            }
            Tag::Emphasis => self.push_marks(|m| m.italic = true),
            Tag::Strong => self.push_marks(|m| m.bold = true),
            Tag::Strikethrough => self.push_marks(|m| m.strike = true),
            Tag::Superscript => self.push_marks(|m| m.sup = true),
            Tag::Subscript => self.push_marks(|m| m.sub = true),
            Tag::Link { dest_url, .. } => {
                let url = dest_url.to_string();
                self.push_marks(|m| m.link = url);
            }
            Tag::Image { dest_url, title, .. } => {
                self.image = Some(Image { src: dest_url.to_string(), alt: String::new(), caption: if title.is_empty() { String::new() } else { title.to_string() }, ..Default::default() });
            }
            _ => {}
        }
    }

    fn end(&mut self, tag: TagEnd) {
        match tag {
            TagEnd::Paragraph => self.flush(),
            TagEnd::Heading(_) => {
                self.flush();
                self.style = None;
            }
            TagEnd::BlockQuote(_) => {
                self.flush();
                self.quote = self.quote.saturating_sub(1);
            }
            TagEnd::CodeBlock => {
                self.flush();
                self.code = false;
            }
            TagEnd::List(_) => {
                self.flush();
                self.lists.pop();
            }
            TagEnd::Item => {
                if self.pending_item.is_some() {
                    self.open();
                }
                self.flush();
            }
            TagEnd::FootnoteDefinition => {
                self.flush();
                if let Some(frame) = self.frames.pop() {
                    self.notes.push(Note { id: frame.note.unwrap_or_default(), blocks: frame.blocks });
                }
            }
            TagEnd::Table => {
                self.flush();
                self.table_aligns.pop();
                if let Some(state) = self.tables.pop() {
                    self.sink().push(Block::Table(state.table));
                }
            }
            TagEnd::TableHead | TagEnd::TableRow => {
                self.flush();
                if let Some(state) = self.tables.last_mut() {
                    let row = std::mem::take(&mut state.row);
                    state.table.rows.push(row);
                }
            }
            TagEnd::TableCell => {
                self.flush();
                if self.marks.len() > 1 {
                    self.marks.pop();
                }
            }
            TagEnd::Emphasis | TagEnd::Strong | TagEnd::Strikethrough | TagEnd::Superscript | TagEnd::Subscript | TagEnd::Link => {
                if self.marks.len() > 1 {
                    self.marks.pop();
                }
            }
            TagEnd::Image => {
                if let Some(image) = self.image.take() {
                    let p = self.open();
                    p.inlines.push(Inline::Image(image));
                }
            }
            _ => {}
        }
    }
}
