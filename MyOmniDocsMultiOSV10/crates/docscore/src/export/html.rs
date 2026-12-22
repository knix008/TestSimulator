//! HTML: a standalone page (styles, contents, footnotes) or the body only. The markup is the
//! editor's own (classes, data- attributes), so a saved page opens again unchanged.

use super::{field_text, heading_id, ListCounter};
use crate::model::*;
use crate::util::{self, html_escape};

pub const CSS: &str = r#"
:is(p, li, h1, h2, h3, h4, h5, h6, td, th):has([data-wrap="behind"], [data-wrap="front"]) { position: relative; }
:is(p, h1, h2, h3, h4, h5, h6):not(:has(br)):has([data-wrap="behind"], [data-wrap="front"])::after { content: '\200b'; }
td :is(p, h1, h2, h3, h4, h5, h6)[style*="--em:0."] { position: relative; top: calc((1 - var(--em)) * 0.5em); }
body { isolation: isolate; }
@property --text-line { syntax: '*'; inherits: false; }
body, body * { --line: var(--text-line, var(--font-line, 1.15)); }
:is(p, li, h1, h2, h3, h4, h5, h6, pre, td, th, blockquote, dt, dd, figcaption, .footnotes > div) { line-height: var(--em, calc(var(--lines, 1.15) * var(--line, 1.15))); }
/* Lines measured by the letters (--em): those of each size their own. */
span[style*="font-size"] { line-height: var(--em, inherit); }
/* A run in a font of its own: its line is that font's, so each line is as tall as its tallest font. */
[style*="--run-line"] { line-height: var(--em, calc(var(--lines, 1.15) * var(--run-line))); }
[style*="--text-size"] { font-size: var(--text-size) !important; }
[style*="--text-font"] { font-family: var(--text-font), 'Malgun Gothic', sans-serif; }
body { font-family: 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', 'Segoe UI', sans-serif; font-size: 11pt; --lines: 1.15; line-height: calc(var(--lines) * var(--line, 1.15)); color: #1f1f1f; max-width: 820px; margin: 2rem auto; padding: 0 1.5rem; }
h1, h2, h3, h4, h5, h6 { --lines: 1.15; margin: 1.1em 0 .45em; }
b, strong { font-weight: 700; }
h1 { font-size: 20pt; color: #1f3864; } h2 { font-size: 16pt; color: #2f5496; } h3 { font-size: 13pt; color: #1f3864; }
h4 { font-size: 12pt; font-style: italic; } h5 { font-size: 11pt; color: #2f5496; } h6 { font-size: 11pt; color: #595959; }
p { margin: 0 0 8pt; }
.title { font-size: 28pt; font-weight: 300; margin-bottom: 4pt; letter-spacing: -.5pt; --lines: 1; }
.subtitle { font-size: 15pt; color: #5a5a5a; margin-bottom: 14pt; }
.quote { font-style: italic; color: #404040; margin: 10pt 36pt; text-align: center; }
.intense { font-style: italic; color: #2f5496; border-top: 1px solid #2f5496; border-bottom: 1px solid #2f5496; padding: 8pt 0; margin: 14pt 54pt; text-align: center; }
.code { font-family: Consolas, 'D2Coding', Menlo, monospace; font-size: 10pt; --font-line: 1.17; --lines: 1; background: #f4f4f4; margin: 0; padding: 0 6pt; white-space: pre-wrap; }
.caption { font-size: 9pt; color: #44546a; font-style: italic; }
.nospacing { margin: 0; }
code { font-family: Consolas, 'D2Coding', Menlo, monospace; background: #f2f2f2; padding: 0 2px; }
table { border-collapse: collapse; margin: 6pt 0 10pt; }
td, th { padding: 3pt 6pt; vertical-align: top; --lines: 1; }
table.grid td, table.grid th { border: 1px solid #8c8c8c; }
table.horizontal td, table.horizontal th { border-bottom: 1px solid #8c8c8c; }
table.outer { border: 1px solid #8c8c8c; }
table[style*="--cm"] > * > tr > * { padding: var(--cm); }
table[data-heads="plain"] th { font-weight: inherit; text-align: inherit; }
.shape.drawn > .bx > * { flex: none; margin-top: 0; }
.shape.drawn > .bx > :last-child { margin-bottom: 0; }
.shape.drawn > .bx.beside > :not(.caption) { position: absolute; top: 0; left: var(--at, 0); margin: 0; }
caption:has(> p, > div) { font-size: inherit; color: inherit; font-style: normal; text-align: inherit; padding: 0; }
table[style*="--cg"] > caption { padding: 0 0 var(--cg); }
table[style*="--cg"][style*="caption-side"] > caption { padding: var(--cg) 0 0; }
/* Lines of finer kinds than CSS has, drawn over the cell (tablefx.rs kinds_look). */
[data-kinds] { position: relative; }
[data-kinds]::after { content: ""; position: absolute; inset: var(--ko); background: var(--ki) 0 0 / 100% 100% no-repeat; pointer-events: none; }
[data-kinds~="top"] { border-top-color: transparent !important; }
[data-kinds~="right"] { border-right-color: transparent !important; }
[data-kinds~="bottom"] { border-bottom-color: transparent !important; }
[data-kinds~="left"] { border-left-color: transparent !important; }
table[data-caption] { position: relative; }
table[data-caption] > caption { position: absolute; box-sizing: border-box; width: var(--cw); top: 0; right: calc(100% + var(--cg, 0pt)); padding: 0; }
table[data-caption^="right"] > caption { right: auto; left: calc(100% + var(--cg, 0pt)); }
table[data-caption$=" middle"] > caption { top: 50%; transform: translateY(-50%); }
table[data-caption$=" bottom"] > caption { top: auto; bottom: 0; }
td > p:last-child, th > p:last-child { margin-bottom: 0; }
hr.page-break { border: 0; border-top: 1px dashed #bbb; margin: 18pt 0; }
hr.section-break:not(.page-break), hr.column-break { border: 0; margin: 0; height: 0; }
hr.column-break { break-after: column; }
hr.subdoc, hr.subdoc-end { display: none; }
img { max-width: 100%; }
.shape { box-sizing: border-box; vertical-align: bottom; overflow: hidden; padding: 2pt 4pt; font-size: 10pt; line-height: 1.2; text-align: center; }
.shape:not([data-shape="textbox"]):not([data-shape="line"]) { display: inline-flex !important; align-items: center; justify-content: center; }
.shape[data-shape="textbox"] { text-align: left; }
.shape[data-shape="line"] { height: 0 !important; border-width: 0 0 1pt !important; padding: 0; }
.toc p { margin: 0 0 3pt; }
.toc .l2 { padding-left: 18pt; } .toc .l3 { padding-left: 36pt; } .toc .l4 { padding-left: 54pt; } .toc .l5 { padding-left: 72pt; } .toc .l6 { padding-left: 90pt; }
.footnotes { border-top: 1px solid #aaa; margin-top: 24pt; padding-top: 6pt; font-size: 9pt; --lines: 1; }
ins[data-author] { color: #2e7d32; } del[data-author] { color: #c62828; }
span[data-comment] { background: #fff2b3; }
ul, ol { margin: 0 0 8pt; padding-left: 24pt; } li { margin: 0 0 2pt; } li > p { margin: 0; }
ul.task-list { list-style: none; padding-left: 1.2em; }
@media print { body { max-width: none; margin: 0; } hr.page-break { break-after: page; border: 0; margin: 0; } .columns.fill { column-fill: auto; } }
"#;

pub struct Ctx<'a> {
    pub doc: &'a Document,
    paragraph_index: usize,
    /// The headings' numbers, by paragraph (pagex::heading_numbers).
    numbers: Vec<String>,
    /// A page that stands alone: what the editor's script draws is drawn here.
    alone: bool,
}

impl<'a> Ctx<'a> {
    pub fn new(doc: &'a Document) -> Self {
        Ctx { doc, paragraph_index: 0, numbers: crate::pagex::heading_numbers(doc), alone: false }
    }

    /// For note bodies: paragraphs there must not take the body's heading anchors.
    pub fn notes(doc: &'a Document) -> Self {
        Ctx { doc, paragraph_index: usize::MAX / 2, numbers: Vec::new(), alone: false }
    }

    /// For what stands in a shape: no headings' anchors or numbers of its own.
    fn inner(&self) -> Ctx<'a> {
        Ctx { doc: self.doc, paragraph_index: usize::MAX / 2, numbers: Vec::new(), alone: self.alone }
    }

    /// Whether the section after the break whose (ending) section has `page` starts on the same page.
    fn next_continuous(&self, page: &PageSetup) -> bool {
        let mut found = false;
        for block in &self.doc.blocks {
            if let Block::SectionBreak { page: p } = block {
                if found {
                    return p.continuous;
                }
                found = std::ptr::eq(p, page);
            }
        }
        found && self.doc.page.continuous
    }
}

/// Where the section breaks are in a body's markup: (start of the <hr, its end).
fn section_breaks(body: &str) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(at) = body[from..].find("section-break\" data-section=").map(|i| i + from) {
        let start = body[..at].rfind("<hr").unwrap_or(at);
        let end = body[at..].find('>').map(|e| at + e + 1).unwrap_or(body.len());
        out.push((start, end));
        from = end;
    }
    out
}

/// The sections that have columns in a column box (CSS columns: a column break ends a column; above a
/// continuous section break the columns end even, as the editor lays them out).
fn in_columns(doc: &Document, body: &str) -> String {
    let sections: Vec<&PageSetup> = doc.blocks.iter().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).chain(std::iter::once(&doc.page)).collect();
    if sections.iter().all(|p| p.columns < 2) {
        return body.to_string();
    }
    let mut out = String::with_capacity(body.len() + 128);
    let mut at = 0;
    let breaks = section_breaks(body);
    for (i, page) in sections.iter().enumerate() {
        let (end, next) = breaks.get(i).map(|&(s, e)| (s, e)).unwrap_or((body.len(), body.len()));
        let part = &body[at.min(end)..end];
        if page.columns > 1 && !part.trim().is_empty() {
            let balance = sections.get(i + 1).is_some_and(|p| p.continuous) || page.x.column_kind == "balanced";
            out.push_str(&format!(
                "<div class=\"columns{}\" style=\"column-count:{};column-gap:{}mm{}\">{part}</div>",
                if balance { "" } else { " fill" },
                page.columns,
                util::round2(page.column_gap),
                if page.column_line { format!(";column-rule:{}", page.x.column_rule_css()) } else { String::new() }
            ));
        } else {
            out.push_str(part);
        }
        out.push_str(&body[end..next]);
        at = next;
    }
    out
}

/// `standalone`: a whole page with <head>, styles and footnotes; else the body markup only.
pub fn write(doc: &Document, standalone: bool) -> String {
    let mut ctx = Ctx { alone: standalone, ..Ctx::new(doc) };
    let mut body = blocks(&mut ctx, &doc.blocks);
    if standalone {
        body = in_columns(doc, &body);
    }
    if !doc.footnotes.is_empty() || !doc.endnotes.is_empty() {
        body.push_str("<section class=\"footnotes\">");
        for (notes, endnote) in [(&doc.footnotes, false), (&doc.endnotes, true)] {
            for note in notes.iter() {
                let mut inner = Ctx { alone: standalone, ..Ctx::notes(doc) };
                body.push_str(&format!(
                    "<div data-note-body=\"{}\"{} id=\"fn-{}\"><sup>{}</sup>{}</div>",
                    html_escape(&note.id),
                    if endnote { " data-endnote=\"1\"" } else { "" },
                    html_escape(&note.id),
                    html_escape(&note.id),
                    blocks(&mut inner, &note.blocks)
                ));
            }
        }
        body.push_str("</section>");
    }
    if !standalone {
        return body;
    }
    let lang = if doc.meta.language.is_empty() { "ko".to_string() } else { doc.meta.language.clone() };
    let mut head = format!("<meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>{}</title>", html_escape(&doc.meta.title));
    for (name, value) in [("author", &doc.meta.author), ("description", &doc.meta.description), ("keywords", &doc.meta.keywords), ("subject", &doc.meta.subject), ("generator", &"MyOmniDocs".to_string())] {
        if !value.is_empty() {
            head.push_str(&format!("<meta name=\"{name}\" content=\"{}\">", html_escape(value)));
        }
    }
    head.push_str(&crate::pagestyle::meta(&doc.page));
    let mut css = format!("{CSS}{}{}{}", crate::effects::CSS, crate::fmtx::CSS, crate::tablestyle::sheet(doc));
    css.push_str(&crate::pagestyle::css(&doc.page));
    // Lines as the DOCX layout sets them in the document's font (util::word_line).
    css.push_str(&format!("body {{ --font-line: {}; }}", util::word_line(&doc.look.font)));
    if !doc.look.font.is_empty() {
        css.push_str(&format!("body {{ font-family: '{}', sans-serif; }}", doc.look.font.replace('\'', "")));
    }
    if doc.look.font_size > 0.0 {
        css.push_str(&format!("body {{ font-size: {}pt; }}", doc.look.font_size));
    }
    if !doc.look.page_color.is_empty() {
        css.push_str(&format!("html {{ background: {}; }}", doc.look.page_color));
    }
    // The styles as the user changed them.
    for spec in doc.styles.iter().filter(|s| !s.is_empty() && (StyleSpec::word_id(&s.id).is_some() || s.is_own())) {
        css.push_str(&format!("{} {{ {} }}", StyleSpec::selector(&spec.id), spec.with_base(&doc.styles).css()));
    }
    if doc.page.vertical {
        css = crate::pagestyle::logical_sheet(&css);
    }
    css.push_str(&format!(
        "@page {{ size: {}mm {}mm; margin: {}mm {}mm {}mm {}mm; }}",
        doc.page.width, doc.page.height, doc.page.margin_top, doc.page.margin_right, doc.page.margin_bottom, doc.page.margin_left
    ));
    // Sections: each prints on paper of its own (named pages); a section starts after its break.
    let sections: Vec<&PageSetup> = doc.blocks.iter().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).chain(std::iter::once(&doc.page)).collect();
    if sections.len() > 1 {
        for (i, page) in sections.iter().enumerate() {
            css.push_str(&format!(
                "@page s{i} {{ size: {}mm {}mm; margin: {}mm {}mm {}mm {}mm; }}",
                page.width, page.height, page.margin_top, page.margin_right, page.margin_bottom, page.margin_left
            ));
        }
        css.push_str("body > * { page: s0; }");
        for i in 1..sections.len() {
            css.push_str(&format!("#section-{i} ~ * {{ page: s{i}; }}"));
        }
        let mut marked = String::with_capacity(body.len() + 32 * sections.len());
        let mut at = 0;
        for (i, (start, _)) in section_breaks(&body).into_iter().enumerate() {
            marked.push_str(&body[at..start + 3]);
            marked.push_str(&format!(" id=\"section-{}\"", i + 1));
            at = start + 3;
        }
        marked.push_str(&body[at..]);
        body = marked;
    }
    let body = crate::pagestyle::body(&doc.page, body);
    let header = if doc.header.is_empty() { String::new() } else { format!("<header class=\"doc-header\">{}</header>", blocks(&mut Ctx { paragraph_index: usize::MAX / 4, alone: true, ..Ctx::notes(doc) }, &doc.header)) };
    let footer = if doc.footer.is_empty() { String::new() } else { format!("<footer class=\"doc-footer\">{}</footer>", blocks(&mut Ctx { paragraph_index: usize::MAX / 4, alone: true, ..Ctx::notes(doc) }, &doc.footer)) };
    format!("<!DOCTYPE html>\n<html lang=\"{lang}\">\n<head>{head}<style>{css}</style></head>\n<body>\n{header}{body}{footer}\n</body>\n</html>\n")
}

pub fn blocks(ctx: &mut Ctx, list: &[Block]) -> String {
    let mut out = String::new();
    let mut counter = ListCounter::default();
    // Open lists: (ordered, format, level, task)
    let mut open: Vec<(bool, String)> = Vec::new();
    let close_to = |out: &mut String, open: &mut Vec<(bool, String)>, depth: usize| {
        while open.len() > depth {
            let (ordered, _) = open.pop().expect("open list");
            out.push_str(if ordered { "</li></ol>" } else { "</li></ul>" });
        }
    };
    for block in list {
        match block {
            Block::Paragraph(p) if p.list.is_some() => {
                let list_info = p.list.as_ref().expect("list");
                let number = counter.next(Some(list_info));
                let level = usize::from(list_info.level);
                if open.len() > level + 1 {
                    close_to(&mut out, &mut open, level + 1);
                }
                if open.len() == level + 1 {
                    let same = open[level].0 == list_info.ordered && open[level].1 == list_info.format;
                    if same {
                        out.push_str("</li>");
                    } else {
                        close_to(&mut out, &mut open, level);
                    }
                }
                while open.len() <= level {
                    let depth = open.len();
                    let format = if depth == level { list_info.format.clone() } else { "disc".into() };
                    let ordered = depth == level && list_info.ordered;
                    let task = list_info.checked.is_some();
                    let mut style = format!(" style=\"list-style-type:{}\"", css_list_type(&format, ordered));
                    // A format CSS does not have: kept whole, its markers on the items.
                    if list_is_ours(&format, ordered) {
                        style.push_str(&format!(" data-lf=\"{}\"", html_escape(&format)));
                    }
                    let start = if ordered && depth == level && number > 1 { format!(" start=\"{number}\"") } else { String::new() };
                    out.push_str(&format!("<{}{}{}{}>", if ordered { "ol" } else { "ul" }, if task { " class=\"task-list\"" } else { "" }, style, start));
                    open.push((ordered, format));
                    if depth < level {
                        out.push_str("<li style=\"list-style:none\">");
                    }
                }
                let checked = list_info.checked.map(|c| format!(" data-checked=\"{c}\"")).unwrap_or_default();
                let marker = if list_info.ordered && list_is_ours(&list_info.format, true) { format!(" data-marker=\"{}\"", html_escape(&counter.marker(list_info))) } else { String::new() };
                out.push_str(&format!("<li{checked}{marker}>"));
                if let Some(c) = list_info.checked {
                    out.push_str(&format!("<input type=\"checkbox\" disabled{}> ", if c { " checked" } else { "" }));
                }
                out.push_str(&paragraph(ctx, p, true));
            }
            other => {
                counter.next(None);
                close_to(&mut out, &mut open, 0);
                out.push_str(&block_html(ctx, other));
            }
        }
    }
    close_to(&mut out, &mut open, 0);
    out
}

/// Whether a list's format is one CSS has no name for.
fn list_is_ours(format: &str, ordered: bool) -> bool {
    if ordered {
        !matches!(format, "" | "decimal" | "lower-alpha" | "upper-alpha" | "lower-roman" | "upper-roman" | "decimal-leading-zero" | "hangul")
    } else {
        !matches!(format, "" | "disc" | "circle" | "square")
    }
}

fn css_list_type(format: &str, ordered: bool) -> String {
    if let Some(picture) = crate::pagex::bullet_picture(format).filter(|_| !ordered) {
        return format!("disc;list-style-image:{}", crate::pagex::bullet_image(picture, 13.33));
    }
    if let (_, Some(bullet)) = crate::pagex::list_parts(format) {
        return if ordered { "decimal".into() } else { format!("'{}  '", html_escape(&bullet.replace(['\'', '\\', ';'], ""))) };
    }
    match format {
        "lower-alpha" => "lower-alpha",
        "upper-alpha" => "upper-alpha",
        "lower-roman" => "lower-roman",
        "upper-roman" => "upper-roman",
        "decimal-leading-zero" => "decimal-leading-zero",
        "hangul" => "hangul",
        "circle" if !ordered => "circle",
        "square" => "square",
        "dash" => "'–  '",
        "arrow" => "'➢  '",
        "check" => "'✓  '",
        _ if ordered => "decimal",
        _ => "disc",
    }
    .into()
}

fn block_html(ctx: &mut Ctx, block: &Block) -> String {
    match block {
        Block::Paragraph(p) => paragraph(ctx, p, false),
        Block::Table(t) => table(ctx, t),
        Block::PageBreak => "<hr class=\"page-break\">".into(),
        // (The setup is the section's that ends here; a continuous break starts no page.)
        Block::SectionBreak { page } => {
            // (Its own headers and footers as markup: the editor edits that.)
            let mut setup = page.clone();
            setup.x.own_html = own_parts(ctx.doc, page);
            setup.x.own = None;
            format!(
                "<hr class=\"{}section-break\" data-section=\"{}\">",
                if ctx.next_continuous(page) { "" } else { "page-break " },
                html_escape(&serde_json::to_string(&setup).unwrap_or_default())
            )
        }
        Block::Rule => "<hr>".into(),
        Block::ColumnBreak => "<hr class=\"column-break\">".into(),
        Block::SubDoc(sub) => format!(
            "<hr class=\"subdoc\" data-href=\"{}\"{}{}>",
            html_escape(&sub.href),
            if sub.collapsed { " data-collapsed=\"1\"" } else { "" },
            if sub.state.is_empty() { String::new() } else { format!(" data-state=\"{}\"", html_escape(&sub.state)) }
        ),
        Block::SubDocEnd => "<hr class=\"subdoc-end\">".into(),
        Block::Toc { levels, label, x } => {
            let label_attr = if label.is_empty() { String::new() } else { format!(" data-label=\"{}\"", html_escape(label)) };
            let mut out = format!("<div class=\"toc\" data-toc=\"1\" data-levels=\"{levels}\"{label_attr}{}>", x.attrs());
            if label == crate::citation::BIBLIOGRAPHY {
                for (_, text, _) in super::toc_entries(ctx.doc, *levels, label) {
                    out.push_str(&format!("<p class=\"bib\">{}</p>", html_escape(&text)));
                }
                out.push_str("</div>");
                return out;
            }
            let entries = if label.is_empty() { crate::tocx::entries(ctx.doc, *levels, x) } else { super::toc_entries(ctx.doc, *levels, label) };
            for (level, text, id) in entries {
                if x.no_links {
                    out.push_str(&format!("<p class=\"l{level}\">{}</p>", html_escape(&text)));
                } else {
                    out.push_str(&format!("<p class=\"l{level}\"><a href=\"#{}\">{}</a></p>", html_escape(&id), html_escape(&text)));
                }
            }
            out.push_str("</div>");
            out
        }
    }
}

/// A section's own headers and footers as the editor's markup, by name.
pub fn own_parts(doc: &Document, page: &PageSetup) -> std::collections::BTreeMap<String, String> {
    let mut out = page.x.own_html.clone();
    if let Some(own) = &page.x.own {
        for (name, ..) in crate::pagex::PARTS {
            if let Some(list) = own.get(name) {
                out.insert(name.to_string(), blocks(&mut Ctx::notes(doc), list));
            }
        }
    }
    out
}

/// The single line of a paragraph whose text has fonts of its own, as the DOCX layout sets each line: its
/// tallest font's (util::word_line), the style's or document's too where text has none
/// (var(--font-line)), and an East Asian font's for Hangul in a Latin one. None: no fonts of its own.
/// With it the font of all of its text, if one (the paragraph's own lines are then in that font
/// too, not taller where two fonts' baselines meet). The editor works out the same for each
/// paragraph (src/editor/format.js textLine).
fn text_line(p: &Paragraph) -> Option<(String, Option<String>)> {
    // Each run in a font of its own sets its lines (--run-line, run_html), so a line is as tall as
    // its tallest font, as the DOCX layout sets each line. The paragraph's own line (its strut) is then the
    // lowest of them, in that font, where all its text has fonts of its own; text in the style's
    // font keeps the style's line (no --text-line).
    let mut lowest: Option<(f32, &str)> = None;
    for inline in &p.inlines {
        let Inline::Text(run) = inline else { continue };
        if run.text.trim().is_empty() {
            continue;
        }
        if run.marks.font.is_empty() {
            return None;
        }
        let unit = run_line(run);
        if lowest.is_none_or(|(low, _)| unit < low) {
            lowest = Some((unit, run.marks.font.as_str()));
        }
    }
    let (unit, font) = lowest?;
    Some((unit.to_string(), Some(format!("'{}'", font.replace(['\'', '"', ';'], "")))))
}

/// The fields that show a text of their own (format.js textSize has the same).
const SHOWN: [&str; 8] = ["page", "pages", "date", "time", "title", "author", "filename", "seq"];

/// The size of a paragraph's own line where all of its text has sizes of its own: the smallest of them
/// (the text sets taller lines itself); without text, the size it keeps.
fn text_size(p: &Paragraph) -> Option<f32> {
    // (A page number, a date … is a letter of the paragraph's own size.)
    if p.inlines.iter().any(|i| matches!(i, Inline::Field { field } if crate::marks::begins(field).is_none() && SHOWN.contains(&field.split(':').next().unwrap_or("")))) {
        return None;
    }
    let runs = |blank: bool| p.inlines.iter().filter_map(move |i| if let Inline::Text(r) = i { (blank || !r.text.trim().is_empty()).then_some(r.marks.size) } else { None });
    let blank = runs(false).next().is_none();
    let least = runs(blank).fold(f32::INFINITY, f32::min);
    if least > 0.0 && least.is_finite() { Some(least) } else { Some(p.x.mark_size).filter(|s| blank && *s > 0.0) }
}

/// The DOCX layout's single line of a run in a font of its own (ems): the font's, or the East Asian font's
/// that Hangul falls back to where the font has none.
pub fn run_line(run: &TextRun) -> f32 {
    let mut unit = util::word_line(&run.marks.font);
    if util::has_hangul(&run.text) && !util::east_asian_font(&run.marks.font) {
        unit = unit.max(util::hangul_fallback_line(&run.marks.font));
    }
    unit
}

pub fn paragraph_style(p: &Paragraph) -> String {
    let mut style = String::new();
    if let Some(size) = text_size(p) {
        style.push_str(&format!("--text-size:{}pt;", util::round2(size)));
    }
    if let Some((line, font)) = text_line(p).or_else(|| Some(p.x.mark_font.as_str()).filter(|f| !f.is_empty() && p.plain().trim().is_empty()).map(|f| (util::word_line(f).to_string(), Some(format!("'{}'", f.replace(['\'', '"', ';'], "")))))) {
        style.push_str(&format!("--text-line:{line};"));
        if let Some(font) = font {
            style.push_str(&format!("--text-font:{font};"));
        }
    }
    if p.align == "distribute" {
        style.push_str("text-align:justify;text-align-last:justify;");
    } else if p.align == "divide" {
        style.push_str("text-align:justify;text-align-last:justify;text-justify:inter-word;");
    } else if !p.align.is_empty() {
        style.push_str(&format!("text-align:{};", p.align));
    }
    if p.indent_left != 0.0 {
        style.push_str(&format!("margin-left:{}pt;", util::round2(p.indent_left)));
    }
    if p.indent_right != 0.0 {
        style.push_str(&format!("margin-right:{}pt;", util::round2(p.indent_right)));
    }
    if p.indent_first != 0.0 {
        style.push_str(&format!("text-indent:{}pt;", util::round2(p.indent_first)));
    }
    if let Some(v) = p.space_before {
        style.push_str(&format!("margin-top:{}pt;", util::round2(v)));
    }
    if let Some(v) = p.space_after {
        style.push_str(&format!("margin-bottom:{}pt;", util::round2(v)));
    }
    if let Some(v) = crate::linefit::css(&p.x.line_rule, p.line_height, 0.0).filter(|_| p.x.line_rule == "em") {
        style.push_str(&format!("--em:{v};"));
    } else if let Some(v) = p.line_height {
        // m of the DOCX layout's lines in the font (--line, see util::word_line).
        // --lines too: the runs in fonts of their own take their lines from it.
        // (--em: not its style's.)
        style.push_str(&format!("--lines:{0};line-height:calc({0} * var(--line, 1.15));--em:initial;", util::round2(v)));
    }
    if !p.shading.is_empty() {
        style.push_str(&format!("background-color:{};", p.shading));
    }
    if !p.border.is_empty() {
        style.push_str(&format!("border:{};padding:2pt 4pt;", p.border));
    }
    if p.page_break_before {
        style.push_str("break-before:page;");
    }
    if p.keep_with_next {
        style.push_str("break-after:avoid;");
    }
    if p.keep_lines {
        style.push_str("break-inside:avoid;");
    }
    if p.rtl {
        style.push_str("direction:rtl;");
    }
    style.push_str(&p.x.html().0);
    style
}

fn paragraph(ctx: &mut Ctx, p: &Paragraph, in_list: bool) -> String {
    let index = ctx.paragraph_index;
    ctx.paragraph_index += 1;
    let (tag, class) = match p.style.as_str() {
        h @ ("h1" | "h2" | "h3" | "h4" | "h5" | "h6") => (h, ""),
        "p" | "" => ("p", ""),
        other => ("p", other),
    };
    let mut attrs = p.x.html().1;
    if let Some(number) = ctx.numbers.get(index).filter(|n| !n.is_empty()) {
        attrs.push_str(&format!(" data-hnum=\"{}\"", html_escape(number)));
    }
    if !class.is_empty() {
        attrs.push_str(&format!(" class=\"{class}\""));
    }
    if p.heading_level().is_some() || !p.bookmark.is_empty() || p.caption_label().is_some() || !p.index_entries().is_empty() {
        attrs.push_str(&format!(" id=\"{}\"", html_escape(&heading_id(p, index))));
    }
    let style = paragraph_style(p);
    if !style.is_empty() {
        attrs.push_str(&format!(" style=\"{style}\""));
    }
    if p.drop_cap > 0 {
        attrs.push_str(&format!(" data-drop-cap=\"{}\"", p.drop_cap.min(10)));
    }
    if !p.tabs.is_empty() {
        attrs.push_str(&format!(" data-tabs=\"{}\"", html_escape(&TabStop::list_to_attr(&p.tabs))));
    }
    let spaced = if p.style == "code" { None } else { hard_spaces(&p.inlines) };
    let content = inlines(ctx, spaced.as_deref().unwrap_or(&p.inlines));
    let content = if content.is_empty() { "<br>".to_string() } else { content };
    let _ = in_list;
    format!("<{tag}{attrs}>{content}</{tag}>")
}

/// The content control an inline is in: its own, or for a break, tab or field between two runs of
/// one control, that control.
pub(crate) fn control_at(list: &[Inline], i: usize) -> Option<&Control> {
    fn own(i: &Inline) -> Option<&Control> {
        if let Inline::Text(run) = i { run.marks.control.as_deref() } else { None }
    }
    if let Inline::Text(_) = &list[i] {
        return own(&list[i]);
    }
    let before = list[..i].iter().rev().find(|x| matches!(x, Inline::Text(_))).and_then(own)?;
    let after = list[i + 1..].iter().find(|x| matches!(x, Inline::Text(_))).and_then(own)?;
    (before.id == after.id).then_some(before)
}

/// HTML drops spaces at a paragraph's start and end and shows several as one: those are written as
/// no-break spaces, which import/html.rs reads as spaces again. None where there are none.
fn hard_spaces(list: &[Inline]) -> Option<Vec<Inline>> {
    let last = list.iter().rposition(|i| matches!(i, Inline::Text(r) if !r.text.is_empty())).filter(|at| at + 1 == list.len());
    let mut out: Option<Vec<Inline>> = None;
    // Whether a space here would be dropped.
    let mut dropped = true;
    for (at, inline) in list.iter().enumerate() {
        let Inline::Text(run) = inline else {
            dropped = matches!(inline, Inline::Break);
            continue;
        };
        if run.text.contains(' ') {
            let end = run.text.chars().count();
            let mut text = String::with_capacity(run.text.len() + 4);
            for (n, c) in run.text.chars().enumerate() {
                let hard = c == ' ' && (dropped || (Some(at) == last && n + 1 == end));
                text.push(if hard { '\u{a0}' } else { c });
                dropped = c == ' ' && !hard;
            }
            if text != run.text {
                if let Inline::Text(r) = &mut out.get_or_insert_with(|| list.to_vec())[at] {
                    r.text = text;
                }
            }
        } else if !run.text.is_empty() {
            dropped = false;
        }
    }
    out
}

pub fn inlines(ctx: &Ctx, list: &[Inline]) -> String {
    let mut out = String::new();
    let mut open: Option<&Control> = None;
    for (i, inline) in list.iter().enumerate() {
        let control = control_at(list, i);
        if control != open {
            if open.is_some() {
                out.push_str("</span>");
            }
            if let Some(c) = control {
                out.push_str(&crate::effects::control_open(c));
            }
            open = control;
        }
        match inline {
            Inline::Text(run) => {
                let markup = run_markup(run, ctx.alone);
                match ctx.doc.comments.iter().find(|c| !run.marks.comment.is_empty() && c.id == run.marks.comment) {
                    // The comment itself travels on its span, so a saved page keeps it.
                    Some(c) => {
                        let anchor = format!("data-comment=\"{}\"", html_escape(&c.id));
                        let mut attrs = format!("{anchor} data-comment-text=\"{}\" data-comment-author=\"{}\" data-comment-date=\"{}\"", html_escape(&c.text), html_escape(&c.author), html_escape(&c.date));
                        if c.done {
                            attrs.push_str(" data-comment-done=\"1\"");
                        }
                        if !c.sign.is_empty() {
                            attrs.push_str(&format!(" data-comment-sign=\"{}\"", html_escape(&c.sign)));
                        }
                        if !c.replies.is_empty() {
                            attrs.push_str(&format!(" data-comment-replies=\"{}\"", html_escape(&serde_json::to_string(&c.replies).unwrap_or_default())));
                        }
                        out.push_str(&markup.replacen(&anchor, &attrs, 1));
                    }
                    None => out.push_str(&markup),
                }
            }
            Inline::Image(image) => out.push_str(&image_html(image)),
            Inline::Break => out.push_str("<br>"),
            Inline::Tab => out.push_str("<span data-tab=\"1\" class=\"tab\">\t</span>"),
            Inline::Note { id, endnote } => out.push_str(&format!(
                "<sup class=\"fn-ref\" data-note=\"{}\"{}><a href=\"#fn-{}\">{}</a></sup>",
                html_escape(id),
                if *endnote { " data-endnote=\"1\"" } else { "" },
                html_escape(id),
                html_escape(id)
            )),
            // Where a bookmark begins is a place links can go to.
            Inline::Field { field } if crate::marks::begins(field).is_some() => out.push_str(&format!("<span class=\"field\" data-field=\"{}\" id=\"{}\"></span>", html_escape(field), html_escape(&field[3..]))),
            Inline::Field { field } if crate::fieldcode::is_code(field) => {
                let (instr, result) = crate::fieldcode::split(field).unwrap_or_default();
                out.push_str(&format!("<span class=\"field\" data-field=\"fld:{}\">{}</span>", html_escape(&crate::fieldcode::printable(instr)), html_escape(result)));
            }
            Inline::Field { field } => out.push_str(&format!("<span class=\"field\" data-field=\"{}\">{}</span>", html_escape(field), html_escape(&field_text(ctx.doc, field)))),
            // Drawn as MathML; the TeX it is written in stays with it.
            Inline::Equation { tex, place } => out.push_str(&equation_html(tex, place)),
            Inline::Shape(shape) => out.push_str(&shape_html(shape, &|list| blocks(&mut ctx.inner(), list))),
        }
    }
    if open.is_some() {
        out.push_str("</span>");
    }
    out
}

pub fn image_html(image: &Image) -> String {
    let mut style = String::new();
    if image.width > 0.0 {
        style.push_str(&format!("width:{}pt;", util::round2(image.width)));
    }
    if image.height > 0.0 {
        style.push_str(&format!("height:{}pt;", util::round2(image.height)));
    }
    let (wrap, align) = image.placement();
    style.push_str(&placement_style(wrap, align, image.x, image.y, image.dist));
    style.push_str(&image.fx.css((image.width, image.height), wrap, align, image.dist));
    let mut data = image.fx.data();
    if image.fx.hidden {
        data.push_str(" data-hidden=\"\"");
    }
    if wrap != "inline" {
        data.push_str(&format!(" data-wrap=\"{wrap}\""));
        if !align.is_empty() {
            data.push_str(&format!(" data-align=\"{align}\""));
        }
        data.push_str(&format!(" data-x=\"{}\" data-y=\"{}\" data-dist=\"{}\"", util::round2(image.x), util::round2(image.y), util::round2(image.dist)));
    }
    let mut caption = if image.caption.is_empty() { String::new() } else { format!(" data-caption=\"{}\"", html_escape(&image.caption)) };
    if let Some(g) = &image.graphic {
        caption.push_str(&format!(" data-graphic=\"{}\" data-graphic-data=\"{}\"", html_escape(&g.kind), html_escape(&g.data.to_string())));
    }
    format!("<img src=\"{}\" alt=\"{}\" style=\"{style}\"{data}{caption}>", html_escape(&image.src), html_escape(&image.alt))
}

/// The CSS of a picture's placement (the editor's editor/placement.js writes the same).
pub fn placement_style(wrap: &str, align: &str, x: f32, y: f32, dist: f32) -> String {
    let d = util::round2(dist.max(0.0));
    match wrap {
        "square" if align == "right" => format!("float:right;margin:0 0 {d}pt {d}pt;"),
        "square" => format!("float:left;margin:0 {d}pt {d}pt 0;"),
        "topBottom" => {
            let (l, r) = match align {
                "center" => ("auto", "auto"),
                "right" => ("auto", "0"),
                _ => ("0", "auto"),
            };
            format!("display:block;margin:{d}pt {r} {d}pt {l};")
        }
        "behind" | "front" => format!("position:absolute;left:{}pt;top:{}pt;z-index:{};", util::round2(x), util::round2(y), if wrap == "behind" { -1 } else { 3 }),
        _ => String::new(),
    }
}

/// A shape's or an equation's placement as CSS and data attributes (none for in line).
pub fn place_html(place: &Place) -> (String, String) {
    if place.is_inline() {
        return (String::new(), String::new());
    }
    let style = placement_style(&place.wrap, &place.align, place.x, place.y, place.dist);
    let mut data = format!(" data-wrap=\"{}\"", html_escape(&place.wrap));
    if !place.align.is_empty() {
        data.push_str(&format!(" data-align=\"{}\"", html_escape(&place.align)));
    }
    data.push_str(&format!(" data-x=\"{}\" data-y=\"{}\" data-dist=\"{}\"", util::round2(place.x), util::round2(place.y), util::round2(place.dist)));
    (style, data)
}

pub fn equation_html(tex: &str, place: &Place) -> String {
    let (mut style, mut data) = place_html(place);
    if let Some(fx) = &place.fx {
        let eq = fx.obj.as_ref().and_then(|o| o.eq.as_ref());
        let size = eq.filter(|e| e.own.len() == 2).map_or((0.0, 0.0), |e| (e.own[0] as f32, e.own[1] as f32));
        style.push_str(&fx.css(size, if place.is_inline() { "inline" } else { &place.wrap }, &place.align, place.dist));
        if let Some(e) = eq {
            if e.size > 0.0 {
                style.push_str(&format!("font-size:{}pt;", crate::drawx::r2(e.size)));
            }
            if !e.color.is_empty() && e.color != "#000000" {
                style.push_str(&format!("color:{};", e.color));
            }
        }
        data.push_str(&fx.data());
        if fx.hidden {
            data.push_str(" data-hidden=\"\"");
        }
    }
    let style = if style.is_empty() { String::new() } else { format!(" style=\"{style}\"") };
    let linear = place.fx.as_ref().and_then(|fx| fx.obj.as_ref()).and_then(|o| o.eq.as_ref()).is_some_and(|e| e.linear);
    let drawn = if linear { format!("<span class=\"math-linear\">{}</span>", html_escape(&crate::unimath::from_tex(tex))) } else { crate::math::to_mathml(tex, false) };
    format!("<span class=\"math\" data-tex=\"{}\"{data}{style} contenteditable=\"false\">{drawn}</span>", html_escape(tex))
}

/// A shape; `inside` writes what is in it (its paragraphs and tables).
pub fn shape_html(shape: &Shape, inside: &dyn Fn(&[Block]) -> String) -> String {
    let drawn = crate::drawx::is_drawn(shape);
    let (mut place_style, mut place_data) = place_html(&shape.place);
    let wrap = if shape.place.is_inline() { "inline" } else { shape.place.wrap.as_str() };
    let mut fx = shape.fx.clone();
    if drawn && shape.kind != "group" {
        // (Only the drawing is mirrored, not its text.)
        (fx.flip_h, fx.flip_v) = (false, false);
    }
    place_style.push_str(&fx.css((shape.width, shape.height), wrap, &shape.place.align, shape.place.dist));
    place_data.push_str(&shape.fx.data());
    if shape.fx.hidden {
        place_data.push_str(" data-hidden=\"\"");
    }
    let stroke = if shape.stroke.is_empty() { "#404040" } else { shape.stroke.as_str() };
    // Linked text boxes: the box's name and the box its text goes on in.
    let link = [("data-name", &shape.name), ("data-next", &shape.next)].iter().filter(|(_, v)| !v.is_empty()).map(|(k, v)| format!(" {k}=\"{}\"", html_escape(v))).collect::<String>();
    let data = format!(
        "data-shape=\"{}\" data-w=\"{}\" data-h=\"{}\" data-fill=\"{}\" data-stroke=\"{}\" data-sw=\"{}\" data-float=\"{}\"{place_data}{link}",
        html_escape(&shape.kind),
        shape.width,
        shape.height,
        html_escape(&shape.fill),
        html_escape(&shape.stroke),
        shape.stroke_width,
        html_escape(&shape.float),
    );
    if drawn {
        let obj = shape.fx.obj.as_deref().cloned().unwrap_or_default();
        let size = (crate::drawx::r2(shape.width.into()), crate::drawx::r2(shape.height.into()));
        let picture = if shape.kind == "group" { String::new() } else { crate::drawx::drawing(&shape.kind, &obj, size, &shape.fill, &shape.stroke, crate::drawx::r2(shape.stroke_width.into()), (shape.fx.flip_h, shape.fx.flip_v)) };
        let text = if shape.blocks.is_empty() && !shape.text.is_empty() { shape.text.split('\n').map(|l| format!("<p>{}</p>", html_escape(l))).collect() } else if shape.blocks.is_empty() { String::new() } else { inside(&shape.blocks) };
        let body = if text.is_empty() { String::new() } else { format!("<object class=\"bx{}\" style=\"{}\">{text}</object>", if crate::drawx::beside(&obj).is_some() { " beside" } else { "" }, crate::drawx::body_style(&obj)) };
        let parts: String = shape
            .parts
            .iter()
            .map(|p| match p {
                Inline::Image(i) => image_html(i),
                Inline::Shape(s) => shape_html(s, inside),
                Inline::Equation { tex, place } => equation_html(tex, place),
                _ => String::new(),
            })
            .collect();
        let position = if place_style.contains("position:absolute") { "" } else { "position:relative;" };
        return format!("<span class=\"shape drawn\" {data} style=\"display:inline-block;{position}width:{}pt;height:{}pt;{place_style}\">{picture}{body}{parts}</span>", shape.width, shape.height);
    }
    let outline = crate::shapes::background(&shape.kind, shape.width, shape.height, &shape.fill, stroke, shape.stroke_width);
    format!(
        "<span class=\"shape\" {data} style=\"display:inline-block;width:{}pt;height:{}pt;background:{};border:{}pt solid {};{}{place_style}\">{}</span>",
        shape.width,
        shape.height,
        // A drawn outline (star, heart …) is a picture behind the text; the border keeps its room.
        outline.clone().unwrap_or_else(|| if shape.fill.is_empty() { "transparent".to_string() } else { shape.fill.clone() }),
        shape.stroke_width,
        if outline.is_some() { "transparent" } else { stroke },
        if shape.kind == "ellipse" { "border-radius:50%;" } else if shape.kind == "roundrect" { "border-radius:10pt;" } else { "" },
        html_escape(&shape.text)
    )
}

pub fn run_html(run: &TextRun) -> String {
    run_markup(run, false)
}

/// `alone`: for a page without the editor's script, which draws scaled letters.
fn run_markup(run: &TextRun, alone: bool) -> String {
    let m = &run.marks;
    let mut text = html_escape(&run.text);
    if text.contains("  ") {
        text = text.replace("  ", " \u{a0}");
    }
    text = crate::effects::wrap(m, text, &run.text);
    if alone && m.x.scale > 0.0 {
        text = crate::fmtx::scaled(&text, m.x.scale);
    }
    // Inside the run's own size, which they are a part of.
    if m.sup {
        text = format!("<sup>{text}</sup>");
    }
    if m.sub {
        text = format!("<sub>{text}</sub>");
    }
    let mut style = String::new();
    if !m.color.is_empty() {
        style.push_str(&format!("color:{};", m.color));
    }
    if !m.highlight.is_empty() {
        style.push_str(&format!("background-color:{};", m.highlight));
    }
    if !m.font.is_empty() {
        style.push_str(&format!("font-family:'{}';", m.font.replace('\'', "")));
        if !run.text.trim().is_empty() {
            style.push_str(&format!("--run-line:{};", run_line(run)));
        }
    }
    if m.size > 0.0 {
        style.push_str(&format!("font-size:{}pt;", util::round2(m.size)));
    }
    if m.small_caps {
        style.push_str("font-variant:small-caps;");
    }
    if m.caps {
        style.push_str("text-transform:uppercase;");
    }
    if m.spacing != 0.0 {
        style.push_str(&format!("letter-spacing:{}pt;", util::round2(m.spacing)));
    }
    let (more, attrs) = m.x.html(&m.font);
    style.push_str(&more);
    if !m.effect.is_empty() {
        style.push_str(&crate::effects::Effect::parse(&m.effect).css());
        text = format!("<span data-fx=\"{}\"{attrs} style=\"{style}\">{text}</span>", html_escape(&m.effect));
    } else if !style.is_empty() {
        text = format!("<span{attrs} style=\"{style}\">{text}</span>");
    } else if !attrs.is_empty() {
        text = format!("<span{attrs}>{text}</span>");
    }
    if m.code {
        text = format!("<code>{text}</code>");
    }
    if m.strike || m.x.double_strike {
        text = if m.x.double_strike { format!("<s data-double=\"1\" style=\"text-decoration-style:double\">{text}</s>") } else { format!("<s>{text}</s>") };
    }
    if !m.underline.is_empty() {
        let mut line = String::new();
        if m.underline != "single" {
            line.push_str(&format!("text-decoration-style:{};", m.underline));
        }
        if !m.x.line_color.is_empty() {
            line.push_str(&format!("text-decoration-color:{};", m.x.line_color));
        }
        text = if line.is_empty() { format!("<u>{text}</u>") } else { format!("<u style=\"{line}\">{text}</u>") };
    }
    if m.italic {
        text = format!("<em>{text}</em>");
    }
    if m.bold {
        text = format!("<strong>{text}</strong>");
    }
    if !m.link.is_empty() {
        text = format!("<a href=\"{}\">{text}</a>", html_escape(&m.link));
    }
    if !m.comment.is_empty() {
        text = format!("<span data-comment=\"{}\">{text}</span>", html_escape(&m.comment));
    }
    if let Some(change) = &m.ins {
        let moved = if change.moved.is_empty() { String::new() } else { format!(" data-move=\"{}\"", html_escape(&change.moved)) };
        text = format!("<ins data-author=\"{}\" data-date=\"{}\"{moved}>{text}</ins>", html_escape(&change.author), html_escape(&change.date));
    }
    if let Some(change) = &m.del {
        let moved = if change.moved.is_empty() { String::new() } else { format!(" data-move=\"{}\"", html_escape(&change.moved)) };
        text = format!("<del data-author=\"{}\" data-date=\"{}\"{moved}>{text}</del>", html_escape(&change.author), html_escape(&change.date));
    }
    text
}

fn table(ctx: &mut Ctx, t: &Table) -> String {
    let borders = if t.borders.is_empty() { "grid" } else { t.borders.as_str() };
    let mut attrs = format!(" class=\"{borders}\" data-borders=\"{borders}\"");
    if !t.style.is_empty() {
        attrs.push_str(&format!(" data-style=\"{}\"", html_escape(&t.style)));
    }
    // The text goes around a square table (on the side away from it), else it stands alone on its lines.
    let frame = crate::tablefx::frame(t, util::mm_to_pt(ctx.doc.page.margin_left));
    if frame.is_some() && !t.wrap.is_empty() {
        attrs.push_str(&format!(" data-wrap=\"{}\" data-dist=\"{}\"", t.wrap, util::round2(t.dist.max(0.0))));
    }
    if !t.align.is_empty() && frame.is_some() {
        attrs.push_str(&format!(" data-align=\"{}\"", t.align));
    }
    let mut style = if let Some(css) = frame {
        css
    } else if t.wrap == "square" {
        let d = util::round2(t.dist.max(0.0));
        let right = t.align == "right";
        attrs.push_str(&format!(" data-wrap=\"square\" data-dist=\"{d}\""));
        if right { format!("float:right;margin:0 0 {d}pt {d}pt;") } else { format!("float:left;margin:0 {d}pt {d}pt 0;") }
    } else {
        match t.align.as_str() {
            "center" => "margin-left:auto;margin-right:auto;".to_string(),
            "right" => "margin-left:auto;".to_string(),
            _ => String::new(),
        }
    };
    // Set column widths are exact (as in the DOCX layout): a fixed layout as wide as the columns together.
    if !t.widths.is_empty() {
        style.push_str(&format!("width:{}pt;table-layout:fixed;", util::round2(t.widths.iter().sum())));
    }
    let (more, data) = t.x.html();
    style.push_str(&more);
    style.push_str(&crate::tablefx::zones_look(t));
    attrs.push_str(&data);
    if !style.is_empty() {
        attrs.push_str(&format!(" style=\"{style}\""));
    }
    let mut out = format!("<table{attrs}>");
    if !t.caption_blocks.is_empty() {
        out.push_str(&format!("<caption>{}</caption>", blocks(ctx, &t.caption_blocks)));
    } else if !t.caption.is_empty() {
        out.push_str(&format!("<caption>{}</caption>", html_escape(&t.caption)));
    }
    if !t.widths.is_empty() {
        out.push_str("<colgroup>");
        for w in &t.widths {
            out.push_str(&format!("<col style=\"width:{}pt\">", util::round2(*w)));
        }
        out.push_str("</colgroup>");
    }
    let marks = crate::tablestyle::marks(t);
    for (index, row) in t.rows.iter().enumerate() {
        let header = (index as u32) < t.header_rows;
        let height = if row.height > 0.0 { format!(" style=\"height:{}pt\"", row.height) } else { String::new() };
        out.push_str(&format!("<tr{height}>"));
        for (k, cell) in row.cells.iter().enumerate() {
            let tag = if header { "th" } else { "td" };
            let mut attrs = marks.get(index).and_then(|l| l.get(k)).map(|m| format!(" data-at=\"{m}\"")).unwrap_or_default();
            if cell.colspan > 1 {
                attrs.push_str(&format!(" colspan=\"{}\"", cell.colspan));
            }
            if cell.rowspan > 1 {
                attrs.push_str(&format!(" rowspan=\"{}\"", cell.rowspan));
            }
            let mut style = String::new();
            if !cell.shading.is_empty() {
                style.push_str(&format!("background-color:{};", cell.shading));
            }
            if !cell.valign.is_empty() {
                style.push_str(&format!("vertical-align:{};", cell.valign));
            }
            if cell.borders.iter().any(|b| !b.is_empty()) {
                attrs.push_str(" data-cell-borders=\"1\"");
                for (side, border) in ["top", "right", "bottom", "left"].iter().zip(&cell.borders).filter(|(_, b)| !b.is_empty()) {
                    // (Hidden, not none: it wins over the neighbour's border where the two meet.)
                    style.push_str(&format!("border-{side}:{};", if border == "none" { "hidden" } else { border.as_str() }));
                }
            }
            let (more, data) = cell.x.html();
            style.push_str(&more);
            attrs.push_str(&data);
            if let Some((css, data)) = crate::tablefx::kinds_look(&cell.x, &cell.borders) {
                style.push_str(&css);
                attrs.push_str(&data);
            }
            if !style.is_empty() {
                attrs.push_str(&format!(" style=\"{style}\""));
            }
            out.push_str(&format!("<{tag}{attrs}>{}</{tag}>", blocks(ctx, &cell.blocks)));
        }
        out.push_str("</tr>");
    }
    out.push_str("</table>");
    out
}
