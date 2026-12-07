//! OpenDocument text (.odt) for LibreOffice, OpenOffice, Google Docs and Pages.

use super::ListCounter;
use crate::model::*;
use crate::util::{self, xml_escape as esc, ZipOut};
use std::collections::HashMap;

const NS: &str = r#"xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.3""#;

#[derive(Default)]
struct Writer {
    text_styles: Vec<String>,
    text_by_key: HashMap<String, String>,
    para_styles: Vec<String>,
    para_by_key: HashMap<String, String>,
    list_styles: Vec<String>,
    table_styles: Vec<String>,
    pictures: Vec<(String, Vec<u8>)>,
    picture_by_src: HashMap<String, String>,
    frames: u32,
    tables: u32,
    /// text:changed-region elements (tracked insertions and deletions).
    changes: Vec<String>,
}

fn parent_style(style: &str) -> &'static str {
    match style {
        "h1" => "Heading_20_1",
        "h2" => "Heading_20_2",
        "h3" => "Heading_20_3",
        "h4" => "Heading_20_4",
        "h5" => "Heading_20_5",
        "h6" => "Heading_20_6",
        "title" => "Title",
        "subtitle" => "Subtitle",
        "quote" => "Quotations",
        "intense" => "Intense_20_Quote",
        "code" => "Preformatted_20_Text",
        "caption" => "Caption",
        "nospacing" => "No_20_Spacing",
        _ => "Standard",
    }
}

pub fn write(doc: &Document) -> util::Result<Vec<u8>> {
    let mut w = Writer::default();
    let mut body = String::new();
    w.blocks(doc, &mut body, &doc.blocks);
    let mut header = String::new();
    w.blocks(doc, &mut header, &doc.header);
    let mut footer = String::new();
    w.blocks(doc, &mut footer, &doc.footer);

    let tracked = if w.changes.is_empty() { String::new() } else { format!("<text:tracked-changes>{}</text:tracked-changes>", w.changes.join("")) };
    let automatic = format!("{}{}{}{}", w.para_styles.join(""), w.text_styles.join(""), w.list_styles.join(""), w.table_styles.join(""));
    let content = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document-content {NS}><office:automatic-styles><style:style style:name="PageBreak" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:break-before="page"/></style:style><style:style style:name="fr1" style:family="graphic"><style:graphic-properties style:wrap="none" style:vertical-pos="top" style:vertical-rel="baseline"/></style:style><style:style style:name="frL" style:family="graphic"><style:graphic-properties style:wrap="right" style:horizontal-pos="left" style:horizontal-rel="paragraph"/></style:style><style:style style:name="frR" style:family="graphic"><style:graphic-properties style:wrap="left" style:horizontal-pos="right" style:horizontal-rel="paragraph"/></style:style>{automatic}</office:automatic-styles><office:body><office:text>{tracked}{body}</office:text></office:body></office:document-content>"#
    );
    let mut zip = ZipOut::new();
    zip.add("mimetype", b"application/vnd.oasis.opendocument.text", true)?;
    let mut manifest = String::from(r#"<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>"#);
    for (name, bytes) in &w.pictures {
        let mime = util::image_mime(bytes, name);
        manifest.push_str(&format!(r#"<manifest:file-entry manifest:full-path="Pictures/{name}" manifest:media-type="{mime}"/>"#));
    }
    manifest.push_str("</manifest:manifest>");
    zip.add_text("META-INF/manifest.xml", &manifest)?;
    zip.add_text("content.xml", &content)?;
    zip.add_text("styles.xml", &styles_xml(doc, &header, &footer))?;
    zip.add_text("meta.xml", &meta_xml(doc))?;
    for (name, bytes) in &w.pictures {
        zip.add(&format!("Pictures/{name}"), bytes, false)?;
    }
    zip.finish()
}

fn meta_xml(doc: &Document) -> String {
    let m = &doc.meta;
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document-meta {NS}><office:meta><meta:generator>MyDocs</meta:generator><dc:title>{}</dc:title><dc:subject>{}</dc:subject><meta:initial-creator>{}</meta:initial-creator><dc:creator>{}</dc:creator><meta:keyword>{}</meta:keyword><dc:description>{}</dc:description></office:meta></office:document-meta>"#,
        esc(&m.title),
        esc(&m.subject),
        esc(&m.author),
        esc(&m.author),
        esc(&m.keywords),
        esc(&m.description)
    )
}

fn styles_xml(doc: &Document, header: &str, footer: &str) -> String {
    let font = if doc.look.font.is_empty() { "Malgun Gothic" } else { doc.look.font.as_str() };
    let size = if doc.look.font_size > 0.0 { doc.look.font_size } else { 11.0 };
    let p = &doc.page;
    let heading = |n: u8, size: u32, color: &str| {
        format!(r#"<style:style style:name="Heading_20_{n}" style:display-name="Heading {n}" style:family="paragraph" style:parent-style-name="Heading" style:next-style-name="Standard" style:default-outline-level="{n}"><style:text-properties fo:font-size="{size}pt" fo:color="{color}" fo:font-weight="{}"/></style:style>"#, if n <= 3 { "bold" } else { "normal" })
    };
    let mut styles = format!(
        r#"<style:default-style style:family="paragraph"><style:paragraph-properties fo:margin-bottom="8pt" fo:line-height="115%"/><style:text-properties style:font-name="{f}" fo:font-family="'{f}'" style:font-family-asian="'{f}'" fo:font-size="{size}pt" style:font-size-asian="{size}pt"/></style:default-style><style:style style:name="Standard" style:family="paragraph" style:class="text"/><style:style style:name="Heading" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Standard"><style:paragraph-properties fo:margin-top="12pt" fo:margin-bottom="4pt" fo:keep-with-next="always"/></style:style>"#,
        f = esc(font)
    );
    styles.push_str(&heading(1, 20, "#1f3864"));
    styles.push_str(&heading(2, 16, "#2f5496"));
    styles.push_str(&heading(3, 14, "#1f3864"));
    styles.push_str(&heading(4, 12, "#2f5496"));
    styles.push_str(&heading(5, 11, "#2f5496"));
    styles.push_str(&heading(6, 11, "#595959"));
    styles.push_str(r##"<style:style style:name="Title" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Standard"><style:text-properties fo:font-size="28pt"/></style:style><style:style style:name="Subtitle" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Standard"><style:text-properties fo:font-size="15pt" fo:color="#595959"/></style:style><style:style style:name="Quotations" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="36pt" fo:margin-right="36pt" fo:text-align="center"/><style:text-properties fo:font-style="italic" fo:color="#404040"/></style:style><style:style style:name="Intense_20_Quote" style:display-name="Intense Quote" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="54pt" fo:margin-right="54pt" fo:text-align="center" fo:border-top="0.5pt solid #2f5496" fo:border-bottom="0.5pt solid #2f5496" fo:padding="6pt"/><style:text-properties fo:font-style="italic" fo:color="#2f5496"/></style:style><style:style style:name="Preformatted_20_Text" style:display-name="Preformatted Text" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-bottom="0pt" fo:background-color="#f4f4f4"/><style:text-properties style:font-name="Consolas" fo:font-family="Consolas" fo:font-size="10pt"/></style:style><style:style style:name="Caption" style:family="paragraph" style:parent-style-name="Standard"><style:text-properties fo:font-size="9pt" fo:font-style="italic" fo:color="#44546a"/></style:style><style:style style:name="No_20_Spacing" style:display-name="No Spacing" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-bottom="0pt"/></style:style><style:style style:name="Header" style:family="paragraph" style:parent-style-name="Standard"/><style:style style:name="Footer" style:family="paragraph" style:parent-style-name="Standard"/>"##);
    let border = if doc.look.page_border.is_empty() { String::new() } else { format!(r#" fo:border="{}" fo:padding="12pt""#, esc(&doc.look.page_border)) };
    let background = if doc.look.page_color.is_empty() { String::new() } else { format!(r#" fo:background-color="{}""#, doc.look.page_color) };
    let columns = if p.columns > 1 { format!(r#"<style:columns fo:column-count="{}" fo:column-gap="{}mm"/>"#, p.columns, p.column_gap) } else { String::new() };
    let layout = format!(
        r#"<style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="{}mm" fo:page-height="{}mm" style:print-orientation="{}" fo:margin-top="{}mm" fo:margin-bottom="{}mm" fo:margin-left="{}mm" fo:margin-right="{}mm"{border}{background}>{columns}</style:page-layout-properties><style:header-style><style:header-footer-properties fo:min-height="0mm" fo:margin-bottom="4mm"/></style:header-style><style:footer-style><style:header-footer-properties fo:min-height="0mm" fo:margin-top="4mm"/></style:footer-style></style:page-layout>"#,
        p.width,
        p.height,
        if p.landscape() { "landscape" } else { "portrait" },
        (p.margin_top - 8.0).max(5.0),
        (p.margin_bottom - 8.0).max(5.0),
        p.margin_left,
        p.margin_right
    );
    let header = if header.is_empty() { String::new() } else { format!("<style:header>{header}</style:header>") };
    let footer = if footer.is_empty() { String::new() } else { format!("<style:footer>{footer}</style:footer>") };
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document-styles {NS}><office:font-face-decls><style:font-face style:name="{f}" svg:font-family="'{f}'"/><style:font-face style:name="Consolas" svg:font-family="Consolas"/></office:font-face-decls><office:styles>{styles}</office:styles><office:automatic-styles>{layout}</office:automatic-styles><office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1">{header}{footer}</style:master-page></office:master-styles></office:document-styles>"#,
        f = esc(font)
    )
}

impl Writer {
    fn text_style(&mut self, m: &Marks) -> Option<String> {
        let mut props = String::new();
        if m.bold {
            props.push_str(r#" fo:font-weight="bold" style:font-weight-asian="bold""#);
        }
        if m.italic {
            props.push_str(r#" fo:font-style="italic" style:font-style-asian="italic""#);
        }
        if !m.underline.is_empty() {
            let (style, kind) = match m.underline.as_str() {
                "double" => ("solid", "double"),
                "dotted" => ("dotted", "single"),
                "dashed" => ("dash", "single"),
                "wavy" => ("wave", "single"),
                _ => ("solid", "single"),
            };
            props.push_str(&format!(r#" style:text-underline-style="{style}" style:text-underline-type="{kind}" style:text-underline-width="auto" style:text-underline-color="font-color""#));
        }
        if m.strike {
            props.push_str(r#" style:text-line-through-style="solid""#);
        }
        if m.sup {
            props.push_str(r#" style:text-position="super 58%""#);
        } else if m.sub {
            props.push_str(r#" style:text-position="sub 58%""#);
        }
        if m.small_caps {
            props.push_str(r#" fo:font-variant="small-caps""#);
        }
        if m.caps {
            props.push_str(r#" fo:text-transform="uppercase""#);
        }
        if !m.color.is_empty() {
            props.push_str(&format!(r#" fo:color="{}""#, m.color));
        }
        if !m.highlight.is_empty() {
            props.push_str(&format!(r#" fo:background-color="{}""#, m.highlight));
        }
        if !m.font.is_empty() {
            props.push_str(&format!(r#" style:font-name="{f}" fo:font-family="'{f}'" style:font-family-asian="'{f}'""#, f = esc(&m.font)));
        } else if m.code {
            props.push_str(r#" fo:font-family="Consolas" style:font-family-asian="D2Coding""#);
        }
        if m.size > 0.0 {
            props.push_str(&format!(r#" fo:font-size="{s}pt" style:font-size-asian="{s}pt""#, s = util::round2(m.size)));
        }
        if m.spacing != 0.0 {
            props.push_str(&format!(r#" fo:letter-spacing="{}pt""#, util::round2(m.spacing)));
        }
        if props.is_empty() {
            return None;
        }
        if let Some(name) = self.text_by_key.get(&props) {
            return Some(name.clone());
        }
        let name = format!("T{}", self.text_styles.len() + 1);
        self.text_styles.push(format!(r#"<style:style style:name="{name}" style:family="text"><style:text-properties{props}/></style:style>"#));
        self.text_by_key.insert(props, name.clone());
        Some(name)
    }

    fn para_style(&mut self, p: &Paragraph) -> String {
        let parent = parent_style(&p.style);
        let mut props = String::new();
        if !p.align.is_empty() {
            props.push_str(&format!(r#" fo:text-align="{}""#, if p.align == "left" { "start" } else if p.align == "right" { "end" } else { &p.align }));
        }
        if p.indent_left != 0.0 {
            props.push_str(&format!(r#" fo:margin-left="{}pt""#, util::round2(p.indent_left)));
        }
        if p.indent_right != 0.0 {
            props.push_str(&format!(r#" fo:margin-right="{}pt""#, util::round2(p.indent_right)));
        }
        if p.indent_first != 0.0 {
            props.push_str(&format!(r#" fo:text-indent="{}pt""#, util::round2(p.indent_first)));
        }
        if let Some(v) = p.space_before {
            props.push_str(&format!(r#" fo:margin-top="{}pt""#, util::round2(v)));
        }
        if let Some(v) = p.space_after {
            props.push_str(&format!(r#" fo:margin-bottom="{}pt""#, util::round2(v)));
        }
        if let Some(v) = p.line_height {
            props.push_str(&format!(r#" fo:line-height="{}%""#, (v * 100.0).round()));
        }
        if !p.shading.is_empty() {
            props.push_str(&format!(r#" fo:background-color="{}""#, p.shading));
        }
        if !p.border.is_empty() {
            props.push_str(&format!(r#" fo:border="{}" fo:padding="3pt""#, esc(&p.border)));
        }
        if p.page_break_before {
            props.push_str(r#" fo:break-before="page""#);
        }
        if p.keep_with_next {
            props.push_str(r#" fo:keep-with-next="always""#);
        }
        if p.rtl {
            props.push_str(r#" style:writing-mode="rl-tb""#);
        }
        if props.is_empty() {
            return parent.to_string();
        }
        let key = format!("{parent}|{props}");
        if let Some(name) = self.para_by_key.get(&key) {
            return name.clone();
        }
        let name = format!("P{}", self.para_styles.len() + 1);
        self.para_styles.push(format!(r#"<style:style style:name="{name}" style:family="paragraph" style:parent-style-name="{parent}"><style:paragraph-properties{props}/></style:style>"#));
        self.para_by_key.insert(key, name.clone());
        name
    }

    fn list_style(&mut self, ordered: bool, format: &str) -> String {
        let name = format!("L{}", self.list_styles.len() + 1);
        let mut levels = String::new();
        for level in 1..=10u32 {
            let indent = 18 * level;
            let props = format!(r#"<style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" fo:text-indent="-18pt" fo:margin-left="{indent}pt"/></style:list-level-properties>"#);
            if ordered {
                let num = match (level, format) {
                    (1, "lower-alpha") => "a",
                    (1, "upper-alpha") => "A",
                    (1, "lower-roman") => "i",
                    (1, "upper-roman") => "I",
                    (1, "hangul") => "가",
                    (1, "circled") => "①",
                    (1, _) => "1",
                    (l, _) => ["1", "a", "i"][((l - 1) % 3) as usize],
                };
                levels.push_str(&format!(r#"<text:list-level-style-number text:level="{level}" style:num-suffix="." style:num-format="{num}">{props}</text:list-level-style-number>"#));
            } else {
                let bullet = match (level, format) {
                    (1, "circle") => "◦",
                    (1, "square") => "▪",
                    (1, "dash") => "–",
                    (1, "arrow") => "➢",
                    (1, "check") => "✓",
                    (1, _) => "•",
                    (l, _) => ["•", "◦", "▪"][((l - 1) % 3) as usize],
                };
                levels.push_str(&format!(r#"<text:list-level-style-bullet text:level="{level}" text:bullet-char="{bullet}">{props}</text:list-level-style-bullet>"#));
            }
        }
        self.list_styles.push(format!(r#"<text:list-style style:name="{name}">{levels}</text:list-style>"#));
        name
    }

    fn blocks(&mut self, doc: &Document, out: &mut String, blocks: &[Block]) {
        let mut index = 0;
        while index < blocks.len() {
            match &blocks[index] {
                Block::Paragraph(p) if p.list.is_some() => {
                    // A run of list items: one text:list, nested by level.
                    // A top-level item of another kind (bullets → numbers → check boxes) starts a new list.
                    let kind = |l: &ListInfo| (l.ordered, l.format.clone(), l.checked.is_some());
                    let first = kind(p.list.as_ref().expect("list"));
                    let start = index;
                    index += 1;
                    while index < blocks.len() {
                        match &blocks[index] {
                            Block::Paragraph(q) => match &q.list {
                                Some(l) if l.level > 0 || kind(l) == first => index += 1,
                                _ => break,
                            },
                            _ => break,
                        }
                    }
                    self.list(doc, out, &blocks[start..index]);
                    continue;
                }
                Block::Paragraph(p) => self.paragraph(doc, out, p),
                Block::Table(t) => self.table(doc, out, t),
                Block::PageBreak | Block::SectionBreak { .. } => out.push_str(r#"<text:p text:style-name="PageBreak"/>"#),
                Block::Rule => {
                    let name = self.para_style(&Paragraph { border: "0.5pt solid #808080".into(), ..Default::default() });
                    out.push_str(&format!(r#"<text:p text:style-name="{name}"/>"#));
                }
                Block::Toc { levels, label } => {
                    out.push_str(&format!(r#"<text:table-of-content text:name="Contents"><text:table-of-content-source text:outline-level="{levels}"/><text:index-body>"#));
                    for (level, text, _) in super::toc_entries(doc, *levels, label) {
                        out.push_str(&format!(r#"<text:p text:style-name="Standard">{}{}</text:p>"#, "<text:tab/>".repeat(usize::from(level - 1)), esc(&text)));
                    }
                    out.push_str("</text:index-body></text:table-of-content>");
                }
            }
            index += 1;
        }
    }

    fn list(&mut self, doc: &Document, out: &mut String, items: &[Block]) {
        let first = match &items[0] {
            Block::Paragraph(p) => p.list.clone().unwrap_or_default(),
            _ => return,
        };
        let style = self.list_style(first.ordered, &first.format);
        let mut counter = ListCounter::default();
        let mut depth = 0usize;
        out.push_str(&format!(r#"<text:list text:style-name="{style}">"#));
        for (n, block) in items.iter().enumerate() {
            let Block::Paragraph(p) = block else { continue };
            let list = p.list.clone().unwrap_or_default();
            counter.next(Some(&list));
            let level = usize::from(list.level);
            if n > 0 {
                if level > depth {
                    for _ in depth..level {
                        out.push_str("<text:list><text:list-item>");
                    }
                } else {
                    out.push_str("</text:list-item>");
                    for _ in level..depth {
                        out.push_str("</text:list></text:list-item>");
                    }
                    out.push_str("<text:list-item>");
                }
            } else {
                out.push_str("<text:list-item>");
                for _ in 0..level {
                    out.push_str("<text:list><text:list-item>");
                }
            }
            depth = level;
            let mut q = p.clone();
            if let Some(checked) = list.checked {
                q.inlines.insert(0, Inline::text(if checked { "☑ " } else { "☐ " }));
            }
            q.list = None;
            self.paragraph(doc, out, &q);
        }
        out.push_str("</text:list-item>");
        for _ in 0..depth {
            out.push_str("</text:list></text:list-item>");
        }
        out.push_str("</text:list>");
    }

    fn paragraph(&mut self, doc: &Document, out: &mut String, p: &Paragraph) {
        let style = self.para_style(p);
        let content = self.inlines(doc, &p.inlines);
        if let Some(level) = p.heading_level() {
            out.push_str(&format!(r#"<text:h text:style-name="{style}" text:outline-level="{level}">{content}</text:h>"#));
        } else {
            out.push_str(&format!(r#"<text:p text:style-name="{style}">{content}</text:p>"#));
        }
    }

    fn picture(&mut self, src: &str) -> Option<String> {
        if let Some(name) = self.picture_by_src.get(src) {
            return Some(name.clone());
        }
        let (mime, bytes) = util::parse_data_url(src)?;
        let name = format!("image{}.{}", self.pictures.len() + 1, util::extension_of_mime(&mime));
        self.pictures.push((name.clone(), bytes));
        self.picture_by_src.insert(src.to_string(), name.clone());
        Some(name)
    }

    fn inlines(&mut self, doc: &Document, list: &[Inline]) -> String {
        let mut out = String::new();
        // The comment whose range is open.
        let mut open: Option<String> = None;
        for inline in list {
            let comment = match inline {
                Inline::Text(run) if !run.marks.comment.is_empty() => doc.comments.iter().find(|c| c.id == run.marks.comment),
                _ => None,
            };
            if open.as_deref() != comment.map(|c| c.id.as_str()) {
                if let Some(name) = open.take() {
                    out.push_str(&format!(r#"<office:annotation-end office:name="{}"/>"#, esc(&name)));
                }
                if let Some(c) = comment {
                    out.push_str(&format!(
                        r#"<office:annotation office:name="{}"><dc:creator>{}</dc:creator><dc:date>{}</dc:date><text:p>{}</text:p></office:annotation>"#,
                        esc(&c.id),
                        esc(&c.author),
                        esc(&change_date(&c.date)),
                        esc(&c.text)
                    ));
                    open = Some(c.id.clone());
                }
            }
            match inline {
                Inline::Text(run) => {
                    if let Some(change) = &run.marks.del {
                        // A deletion: the removed text lives in the change list, a marker in the text.
                        let id = format!("ct{}", self.changes.len() + 1);
                        self.changes.push(format!(
                            r#"<text:changed-region text:id="{id}" xml:id="{id}"><text:deletion><office:change-info><dc:creator>{}</dc:creator><dc:date>{}</dc:date></office:change-info><text:p>{}</text:p></text:deletion></text:changed-region>"#,
                            esc(&change.author),
                            esc(&change_date(&change.date)),
                            spaces(&esc(&run.text))
                        ));
                        out.push_str(&format!(r#"<text:change text:change-id="{id}"/>"#));
                        continue;
                    }
                    let text = spaces(&esc(&run.text));
                    let mut piece = match self.text_style(&run.marks) {
                        Some(name) => format!(r#"<text:span text:style-name="{name}">{text}</text:span>"#),
                        None => text,
                    };
                    if !run.marks.link.is_empty() {
                        piece = format!(r#"<text:a xlink:type="simple" xlink:href="{}">{piece}</text:a>"#, esc(&run.marks.link));
                    }
                    if let Some(change) = &run.marks.ins {
                        let id = format!("ct{}", self.changes.len() + 1);
                        self.changes.push(format!(
                            r#"<text:changed-region text:id="{id}" xml:id="{id}"><text:insertion><office:change-info><dc:creator>{}</dc:creator><dc:date>{}</dc:date></office:change-info></text:insertion></text:changed-region>"#,
                            esc(&change.author),
                            esc(&change_date(&change.date))
                        ));
                        piece = format!(r#"<text:change-start text:change-id="{id}"/>{piece}<text:change-end text:change-id="{id}"/>"#);
                    }
                    out.push_str(&piece);
                }
                Inline::Image(image) => {
                    let Some(name) = self.picture(&image.src) else { continue };
                    self.frames += 1;
                    let (style, anchor) = match image.float.as_str() {
                        "left" => ("frL", "paragraph"),
                        "right" => ("frR", "paragraph"),
                        _ => ("fr1", "as-char"),
                    };
                    let w = if image.width > 0.0 { image.width } else { 200.0 };
                    let h = if image.height > 0.0 { image.height } else { 150.0 };
                    out.push_str(&format!(
                        r#"<draw:frame draw:style-name="{style}" draw:name="{}" text:anchor-type="{anchor}" svg:width="{w}pt" svg:height="{h}pt" draw:z-index="{}"><draw:image xlink:href="Pictures/{name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/><svg:desc>{}</svg:desc></draw:frame>"#,
                        if image.alt.is_empty() { format!("Image{}", self.frames) } else { esc(&image.alt) },
                        self.frames,
                        esc(&image.alt)
                    ));
                }
                Inline::Break => out.push_str("<text:line-break/>"),
                Inline::Tab => out.push_str("<text:tab/>"),
                Inline::Note { id, endnote } => {
                    let notes = if *endnote { &doc.endnotes } else { &doc.footnotes };
                    let Some(note) = notes.iter().find(|n| &n.id == id) else { continue };
                    let mut body = String::new();
                    self.blocks(doc, &mut body, &note.blocks);
                    out.push_str(&format!(
                        r#"<text:note text:id="ftn{}" text:note-class="{}"><text:note-citation>{}</text:note-citation><text:note-body>{body}</text:note-body></text:note>"#,
                        esc(id),
                        if *endnote { "endnote" } else { "footnote" },
                        esc(id)
                    ));
                }
                Inline::Field { field } => out.push_str(match field.as_str() {
                    "page" => r#"<text:page-number text:select-page="current">1</text:page-number>"#,
                    "pages" => "<text:page-count>1</text:page-count>",
                    "date" => "<text:date/>",
                    "time" => "<text:time/>",
                    "title" => "<text:title/>",
                    "author" => "<text:initial-creator/>",
                    "filename" => "<text:file-name/>",
                    _ => "",
                }),
                Inline::Equation { tex, .. } => out.push_str(&esc(tex)),
                Inline::Shape(shape) => out.push_str(&esc(&shape.text)),
            }
        }
        if let Some(name) = open.take() {
            out.push_str(&format!(r#"<office:annotation-end office:name="{}"/>"#, esc(&name)));
        }
        out
    }

    fn table(&mut self, doc: &Document, out: &mut String, t: &Table) {
        self.tables += 1;
        let name = format!("Table{}", self.tables);
        let columns = t.rows.iter().map(|r| r.cells.iter().map(|c| c.colspan.max(1) as usize).sum::<usize>()).max().unwrap_or(1).max(1);
        let text_width = util::mm_to_pt(doc.page.width - doc.page.margin_left - doc.page.margin_right);
        let widths: Vec<f32> = (0..columns).map(|c| t.widths.get(c).copied().filter(|w| *w > 0.0).unwrap_or(text_width / columns as f32)).collect();
        let total: f32 = widths.iter().sum();
        let align = match t.align.as_str() {
            "center" => "center",
            "right" => "right",
            _ => "left",
        };
        self.table_styles.push(format!(r#"<style:style style:name="{name}" style:family="table"><style:table-properties style:width="{}pt" table:align="{align}"/></style:style>"#, util::round2(total)));
        for (c, w) in widths.iter().enumerate() {
            self.table_styles.push(format!(r#"<style:style style:name="{name}.C{c}" style:family="table-column"><style:table-column-properties style:column-width="{}pt"/></style:style>"#, util::round2(*w)));
        }
        let border = match t.borders.as_str() {
            "none" => "none",
            _ => "0.5pt solid #808080",
        };
        out.push_str(&format!(r#"<table:table table:name="{name}" table:style-name="{name}">"#));
        for c in 0..columns {
            out.push_str(&format!(r#"<table:table-column table:style-name="{name}.C{c}"/>"#));
        }
        let mut covered: Vec<u32> = vec![0; columns];
        let mut cell_style_count = 0;
        for (row_index, row) in t.rows.iter().enumerate() {
            let header = (row_index as u32) < t.header_rows;
            if header && row_index == 0 {
                out.push_str("<table:table-header-rows>");
            }
            out.push_str("<table:table-row>");
            let mut column = 0;
            let mut cells = row.cells.iter();
            while column < columns {
                if covered[column] > 0 {
                    covered[column] -= 1;
                    out.push_str("<table:covered-table-cell/>");
                    column += 1;
                    continue;
                }
                let Some(cell) = cells.next() else {
                    out.push_str(r#"<table:table-cell office:value-type="string"><text:p/></table:table-cell>"#);
                    column += 1;
                    continue;
                };
                cell_style_count += 1;
                let style = format!("{name}.S{cell_style_count}");
                let background = if cell.shading.is_empty() { String::new() } else { format!(r#" fo:background-color="{}""#, cell.shading) };
                let valign = match cell.valign.as_str() {
                    "middle" | "center" => r#" style:vertical-align="middle""#,
                    "bottom" => r#" style:vertical-align="bottom""#,
                    _ => "",
                };
                self.table_styles.push(format!(r#"<style:style style:name="{style}" style:family="table-cell"><style:table-cell-properties fo:padding="2pt" fo:border="{border}"{background}{valign}/></style:style>"#));
                let span = cell.colspan.max(1).min((columns - column) as u32);
                let mut attrs = format!(r#" table:style-name="{style}" office:value-type="string""#);
                if span > 1 {
                    attrs.push_str(&format!(r#" table:number-columns-spanned="{span}""#));
                }
                if cell.rowspan > 1 {
                    attrs.push_str(&format!(r#" table:number-rows-spanned="{}""#, cell.rowspan));
                    for k in 0..span as usize {
                        covered[column + k] = cell.rowspan - 1;
                    }
                }
                let mut inner = String::new();
                self.blocks(doc, &mut inner, &cell.blocks);
                if inner.is_empty() {
                    inner.push_str("<text:p/>");
                }
                out.push_str(&format!("<table:table-cell{attrs}>{inner}</table:table-cell>"));
                for _ in 1..span {
                    out.push_str("<table:covered-table-cell/>");
                }
                // The covered columns of a rowspan cell beyond the first are marked above.
                if cell.rowspan > 1 {
                    for k in 1..span as usize {
                        let _ = k;
                    }
                }
                column += span as usize;
            }
            out.push_str("</table:table-row>");
            if header && (row_index as u32 + 1 == t.header_rows || row_index + 1 == t.rows.len()) {
                out.push_str("</table:table-header-rows>");
            }
        }
        out.push_str("</table:table>");
    }
}

/// Runs of spaces are text:s elements in ODF.
fn spaces(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut run = 0usize;
    let flush = |out: &mut String, run: &mut usize| {
        if *run > 0 {
            out.push(' ');
            if *run > 1 {
                out.push_str(&format!(r#"<text:s text:c="{}"/>"#, *run - 1));
            }
            *run = 0;
        }
    };
    for c in text.chars() {
        if c == ' ' {
            run += 1;
        } else {
            flush(&mut out, &mut run);
            if c == '\t' {
                out.push_str("<text:tab/>");
            } else if c == '\n' {
                out.push_str("<text:line-break/>");
            } else {
                out.push(c);
            }
        }
    }
    flush(&mut out, &mut run);
    out
}

/// ODF dates are xsd:dateTime without a zone letter.
fn change_date(date: &str) -> String {
    let d = if date.is_empty() { "2024-01-01T00:00:00" } else { date };
    d.trim_end_matches('Z').to_string()
}
