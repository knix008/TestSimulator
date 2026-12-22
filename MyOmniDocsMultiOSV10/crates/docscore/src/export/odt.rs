//! OpenDocument text (.odt) for other office suites.

#[path = "odt_object.rs"]
mod object;

use super::ListCounter;
use crate::graphics;
use crate::model::*;
use crate::odfx;
use crate::pagex::{SectionParts, PARTS};
use crate::util::{self, xml_escape as esc, ZipOut};
use std::collections::HashMap;

const NS: &str = r#"xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:omd="urn:myomnidocs:graphic" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0" office:version="1.3""#;
/// The media type of an embedded formula object.
const FORMULA: &str = "application/vnd.oasis.opendocument.formula";

#[derive(Default)]
struct Writer {
    /// The document's named styles.
    named: crate::odfstyles::Styles,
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
    /// Graphic styles of frames and shapes (by their properties).
    graphic_styles: Vec<String>,
    /// The graphic styles of the styles file.
    style_graphics: Vec<String>,
    graphic_by_key: HashMap<String, String>,
    /// The next object is placed by the page: its place in the style's words, across and down (pt).
    by_page: Option<(String, f32, f32)>,
    /// Embedded formula and chart objects: (name, content.xml, media type).
    objects: Vec<(String, String, &'static str)>,
    /// Frames holding tables the text goes around: anchored at the start of the next paragraph.
    pending: String,
    /// The parts of embedded files: path, bytes, content type (a folder of them begins with its own entry).
    embeds: Vec<(String, Vec<u8>, String)>,
    /// How many files are embedded.
    embedded: usize,
    /// How deep in table cells the paragraphs being written are.
    in_cell: u32,
    /// The exact height of the lines of manuscript paper (pt).
    exact_line: Option<f32>,
    /// The size of the text (pt): equations are set at it.
    font_size: f32,
    /// text:changed-region elements (tracked insertions and deletions).
    changes: Vec<String>,
    /// The page layouts of sections on paper of their own, after the first ("pm1").
    page_layouts: Vec<Master>,
    /// The section being written has no line numbers (others have).
    uncounted: bool,
    /// The first page number of the next paragraph's page (a number started anew).
    next_number: Option<u32>,
    /// The watermark's shape (its style is written), for every header.
    watermark: String,
    /// The master page the next paragraph starts (a new page with that page's setup).
    next_page: Option<String>,
    /// Section styles, and how many sections are written.
    section_styles: Vec<String>,
    sections: u32,
    /// Gradients, dashes and arrow heads (what they are, and what they say).
    definitions: Vec<(String, String)>,
    /// How many tables of contents and indexes are written.
    indexes: u32,
}

/// A section's page: its setup, its headers and footers, and the two as XML.
struct Master {
    page: PageSetup,
    parts: SectionParts,
    first: bool,
    header: String,
    footer: String,
}

/// The space above and below a paragraph of a style of styles.xml (pt).
/// `master`: a master document file (.odm), not a text document.
pub fn write(doc: &Document, master: bool) -> util::Result<Vec<u8>> {
    let mut w = Writer { named: crate::odfstyles::Styles::of(doc), exact_line: crate::pagestyle::exact_line(&doc.page), font_size: if doc.look.font_size > 0.0 { doc.look.font_size } else { 11.0 }, ..Default::default() };
    if !doc.look.watermark.is_empty() {
        let (style, shape) = odfx::watermark(&doc.look.watermark, &doc.look.x.watermark.clone().unwrap_or_default());
        w.watermark = shape;
        // (In the styles file: its headers are there.)
        w.style_graphics.push(style);
    }
    let mut body = String::new();
    w.body(doc, &mut body);
    body = crate::commentx::odt_ranges(doc, body);
    let picture = w.picture(&doc.look.x.picture).map(|name| odfx::background(&doc.look.x, &format!("Pictures/{name}"))).unwrap_or_default();

    let tracked = if w.changes.is_empty() { String::new() } else { format!("<text:tracked-changes>{}</text:tracked-changes>", w.changes.join("")) };
    let kind = if master { "application/vnd.oasis.opendocument.text-master" } else { "application/vnd.oasis.opendocument.text" };
    let automatic = format!("{}{}{}{}{}{}", w.section_styles.join(""), w.para_styles.join(""), w.text_styles.join(""), w.list_styles.join(""), w.table_styles.join(""), w.graphic_styles.join(""));
    // The headers and footers are in the styles file: what they look like has to be there too.
    let mut banded = w.style_graphics.join("");
    if w.page_layouts.iter().any(|m| !m.header.is_empty() || !m.footer.is_empty()) {
        banded.push_str(&format!("{}{}{}{}{}", w.para_styles.iter().filter(|s| !s.contains("style:master-page-name")).map(String::as_str).collect::<String>(), w.text_styles.join(""), w.list_styles.join(""), w.table_styles.join(""), w.graphic_styles.join("")));
    }
    let content = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document-content {NS}><office:automatic-styles><style:style style:name="PageBreak" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:break-before="page"/></style:style><style:style style:name="ColumnBreak" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:break-before="column"/></style:style>{automatic}</office:automatic-styles><office:body><office:text>{tracked}{body}</office:text></office:body></office:document-content>"#
    );
    let mut zip = ZipOut::new();
    zip.add("mimetype", kind.as_bytes(), true)?;
    let mut manifest = String::from(r#"<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="KIND"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="settings.xml" manifest:media-type="text/xml"/>"#).replace("KIND", kind);
    for (name, bytes) in &w.pictures {
        let mime = util::image_mime(bytes, name);
        manifest.push_str(&format!(r#"<manifest:file-entry manifest:full-path="Pictures/{name}" manifest:media-type="{mime}"/>"#));
    }
    for (name, _, kind) in &w.objects {
        manifest.push_str(&format!(r#"<manifest:file-entry manifest:full-path="{name}/" manifest:version="1.3" manifest:media-type="{kind}"/><manifest:file-entry manifest:full-path="{name}/content.xml" manifest:media-type="text/xml"/>"#));
        if *kind == FORMULA {
            manifest.push_str(&format!(r#"<manifest:file-entry manifest:full-path="{name}/settings.xml" manifest:media-type="text/xml"/>"#));
        }
    }
    for (name, _, kind) in &w.embeds {
        manifest.push_str(&format!(r#"<manifest:file-entry manifest:full-path="{}" manifest:media-type="{kind}"/>"#, esc(name)));
    }
    manifest.push_str("</manifest:manifest>");
    zip.add_text("META-INF/manifest.xml", &manifest)?;
    for (name, bytes, _) in w.embeds.iter().filter(|e| !e.0.ends_with('/')) {
        zip.add(name, bytes, false)?;
    }
    zip.add_text("content.xml", &content)?;
    zip.add_text("styles.xml", &styles_xml(doc, &w.page_layouts, &picture, &banded).replacen("</office:styles>", &format!("{}</office:styles>", w.definitions_xml()), 1))?;
    zip.add_text("meta.xml", &meta_xml(doc))?;
    // Lines as the DOCX layout sets them: an East Asian font's line (Malgun Gothic, the default) is about a third
    // taller in the DOCX layout than its plain font height, which the ODF suite uses unless told. And objects
    // placed as today's office suites place them: a file without the setting gets the former way,
    // which puts a float on a paragraph above the space after the paragraph before it.
    // Tab stops are counted from the text's edge, not from the paragraph's indent. And what may be changed.
    let locked = match doc.protection.mode.as_str() {
        "readOnly" | "comments" => "LoadReadonly",
        "forms" => "ProtectForm",
        _ => "",
    };
    let mut locked = if locked.is_empty() { String::new() } else { format!(r#"<config:config-item config:name="{locked}" config:type="boolean">true</config:config-item>"#) };
    // Ours: the edit mode and the styles formatting is limited to (no such setting in the format).
    if !doc.protection.is_off() {
        locked.push_str(&format!(r#"<config:config-item config:name="MyOmniDocsProtection" config:type="string">{}</config:config-item>"#, esc(&serde_json::to_string(&doc.protection).unwrap_or_default())));
    }
    zip.add_text("settings.xml", &format!(r#"<?xml version="1.0" encoding="UTF-8"?><office:document-settings xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" xmlns:ooo="http://openoffice.org/2004/office" office:version="1.3"><office:settings><config:config-item-set config:name="ooo:configuration-settings"><config:config-item config:name="MsWordCompGridMetrics" config:type="boolean">true</config:config-item><config:config-item config:name="UseFormerObjectPositioning" config:type="boolean">false</config:config-item><config:config-item config:name="TabsRelativeToIndent" config:type="boolean">false</config:config-item>{locked}</config:config-item-set></office:settings></office:document-settings>"#))?;
    for (name, bytes) in &w.pictures {
        zip.add(&format!("Pictures/{name}"), bytes, false)?;
    }
    let settings = formula_settings(w.font_size);
    for (name, content, kind) in &w.objects {
        zip.add_text(&format!("{name}/content.xml"), content)?;
        if *kind == FORMULA {
            zip.add_text(&format!("{name}/settings.xml"), &settings)?;
        }
    }
    zip.finish()
}

/// A formula's own settings, as the DOCX layout sets equations: Cambria Math (variables in italic) at the size of
/// the text, no margins. The ODF suite takes its formula fonts only from here (not from the MathML), and
/// only with the ooo namespace declared.
fn formula_settings(size: f32) -> String {
    let font = "Cambria Math";
    let mut items = format!(r#"<config:config-item config:name="BaseFontHeight" config:type="short">{}</config:config-item>"#, size.round().max(1.0) as i32);
    for name in ["FontNameVariables", "FontNameFunctions", "FontNameNumbers", "FontNameText", "FontNameMath", "CustomFontNameSerif"] {
        items.push_str(&format!(r#"<config:config-item config:name="{name}" config:type="string">{font}</config:config-item>"#));
    }
    for (name, on) in [("FontVariablesIsItalic", true), ("FontFunctionsIsItalic", false), ("FontNumbersIsItalic", false), ("FontTextIsItalic", false)] {
        items.push_str(&format!(r#"<config:config-item config:name="{name}" config:type="boolean">{on}</config:config-item>"#));
    }
    for name in ["LeftMargin", "RightMargin", "TopMargin", "BottomMargin"] {
        items.push_str(&format!(r#"<config:config-item config:name="{name}" config:type="short">0</config:config-item>"#));
    }
    format!(r#"<?xml version="1.0" encoding="UTF-8"?><office:document-settings xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" xmlns:ooo="http://openoffice.org/2004/office" office:version="1.3"><office:settings><config:config-item-set config:name="ooo:configuration-settings">{items}</config:config-item-set></office:settings></office:document-settings>"#)
}

fn meta_xml(doc: &Document) -> String {
    let m = &doc.meta;
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document-meta {NS}><office:meta><meta:generator>MyOmniDocs</meta:generator><dc:title>{}</dc:title><dc:subject>{}</dc:subject><meta:initial-creator>{}</meta:initial-creator><dc:creator>{}</dc:creator><meta:keyword>{}</meta:keyword><dc:description>{}</dc:description>{}{}</office:meta></office:document-meta>"#,
        esc(&m.title),
        esc(&m.subject),
        esc(&m.author),
        esc(&m.author),
        esc(&m.keywords),
        esc(&m.description),
        [("meta:creation-date", &m.created), ("dc:date", &m.modified), ("dc:language", &m.language)].iter().filter(|(_, v)| !v.is_empty()).map(|(tag, v)| format!("<{tag}>{}</{tag}>", esc(v))).collect::<String>(),
        odfx::meta_fields(m)
    )
}

/// The styles file of an empty document: what the built-in styles look like without the user's changes.
pub(crate) fn usual_styles() -> String {
    styles_xml(&Document::new(), &[], "", "")
}

fn styles_xml(doc: &Document, pages: &[Master], picture: &str, graphics: &str) -> String {
    let font = if doc.look.font.is_empty() { "Malgun Gothic" } else { doc.look.font.as_str() };
    let size = if doc.look.font_size > 0.0 { doc.look.font_size } else { 11.0 };
    let heading = |n: u8, size: u32, color: &str| {
        format!(r#"<style:style style:name="Heading_20_{n}" style:display-name="Heading {n}" style:family="paragraph" style:parent-style-name="Heading" style:next-style-name="Standard" style:default-outline-level="{n}"><style:text-properties fo:font-size="{size}pt" fo:color="{color}" fo:font-weight="bold"/></style:style>"#)
    };
    let mut styles = format!(
        r#"<style:default-style style:family="paragraph"><style:paragraph-properties fo:margin-bottom="8pt" fo:line-height="115%"/><style:text-properties style:font-name="{f}" fo:font-family="'{f}'" style:font-family-asian="'{f}'" fo:font-size="{size}pt" style:font-size-asian="{size}pt"/></style:default-style><style:style style:name="Standard" style:family="paragraph" style:class="text"/><style:style style:name="Heading" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Standard"><style:paragraph-properties fo:margin-top="12pt" fo:margin-bottom="4pt" fo:keep-with-next="always"/></style:style>"#,
        f = esc(font)
    );
    // The kinds of frame (each frame's own style says the rest).
    styles.push_str(r#"<style:style style:name="Graphics" style:family="graphic"/><style:style style:name="Frame" style:family="graphic"/><style:style style:name="Formula" style:family="graphic"/>"#);
    styles.push_str(&heading(1, 20, "#1f3864"));
    styles.push_str(&heading(2, 16, "#2f5496"));
    styles.push_str(&heading(3, 14, "#1f3864"));
    styles.push_str(&heading(4, 12, "#2f5496"));
    styles.push_str(&heading(5, 11, "#2f5496"));
    styles.push_str(&heading(6, 11, "#595959"));
    styles.push_str(r##"<style:style style:name="Title" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Standard"><style:text-properties fo:font-size="28pt"/></style:style><style:style style:name="Subtitle" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Standard"><style:text-properties fo:font-size="15pt" fo:color="#595959"/></style:style><style:style style:name="Quotations" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="36pt" fo:margin-right="36pt" fo:text-align="center"/><style:text-properties fo:font-style="italic" fo:color="#404040"/></style:style><style:style style:name="Intense_20_Quote" style:display-name="Intense Quote" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="54pt" fo:margin-right="54pt" fo:text-align="center" fo:border-top="0.5pt solid #2f5496" fo:border-bottom="0.5pt solid #2f5496" fo:padding="6pt"/><style:text-properties fo:font-style="italic" fo:color="#2f5496"/></style:style><style:style style:name="Preformatted_20_Text" style:display-name="Preformatted Text" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-bottom="0pt" fo:background-color="#f4f4f4"/><style:text-properties style:font-name="Consolas" fo:font-family="Consolas" fo:font-size="10pt"/></style:style><style:style style:name="Caption" style:family="paragraph" style:parent-style-name="Standard"><style:text-properties fo:font-size="9pt" fo:font-style="italic" fo:color="#44546a"/></style:style><style:style style:name="No_20_Spacing" style:display-name="No Spacing" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-bottom="0pt"/></style:style><style:style style:name="Header" style:family="paragraph" style:parent-style-name="Standard"/><style:style style:name="Table_20_Contents" style:display-name="Table Contents" style:family="paragraph" style:parent-style-name="Standard" style:class="extra"><style:paragraph-properties fo:margin-top="0pt" fo:margin-bottom="0pt" fo:line-height="100%"/></style:style><style:style style:name="Footer" style:family="paragraph" style:parent-style-name="Standard"/>"##);
    crate::odfstyles::write(doc, &mut styles);
    styles.push_str(&odfx::document_styles(doc));
    let border = if doc.look.page_border.is_empty() { String::new() } else { format!(r#" fo:border="{}" fo:padding="12pt""#, esc(&doc.look.page_border)) };
    let background = odfx::page_colours(&doc.look);
    let notes = odfx::note_line(&doc.look.x);
    // The header stands `header_distance` from the paper's edge and reaches down to the text: its
    // height and the space under it make up the rest of the margin. Without one, the margin is the text's.
    let band = |edge: &str, margin: f32, distance: f32, present: bool| {
        if !present {
            return (margin, format!("<style:{edge}-style/>"));
        }
        let distance = distance.clamp(0.0, margin);
        let space = (margin - distance).clamp(0.0, 4.0);
        let height = util::round2((margin - distance - space).max(0.0));
        let side = if edge == "header" { "bottom" } else { "top" };
        (util::round2(distance), format!(r#"<style:{edge}-style><style:header-footer-properties fo:min-height="{height}mm" fo:margin-{side}="{}mm"/></style:{edge}-style>"#, util::round2(space)))
    };
    let layout_of = |name: &str, m: &Master, columns: &str| {
        let p = &m.page;
        let (top, header_style) = band("header", p.margin_top, p.header_distance, !m.header.is_empty());
        let (bottom, footer_style) = band("footer", p.margin_bottom, p.footer_distance, !m.footer.is_empty());
        let border = if p.x.has_borders() { "" } else { border.as_str() };
        let (facing, own) = (odfx::layout_attrs(p), odfx::layout_props(p));
        let writing = if p.vertical { r#" style:writing-mode="tb-rl""# } else { "" };
        format!(
            r#"<style:page-layout style:name="{name}"{facing}><style:page-layout-properties fo:page-width="{}mm" fo:page-height="{}mm" style:print-orientation="{}" fo:margin-top="{}mm" fo:margin-bottom="{}mm" fo:margin-left="{}mm" fo:margin-right="{}mm"{writing}{border}{background}{own}>{picture}{columns}{notes}</style:page-layout-properties>{header_style}{footer_style}</style:page-layout>"#,
            p.width,
            p.height,
            if p.landscape() { "landscape" } else { "portrait" },
            top,
            bottom,
            p.margin_left,
            p.margin_right
        )
    };
    // One section: the page's own columns. Several: each has columns of its own (Writer::body).
    let columns = if section_runs(doc).len() == 1 && doc.page.columns > 1 { columns_xml(&doc.page) } else { String::new() };
    let mut layout = String::new();
    let mut masters = String::new();
    for (i, m) in pages.iter().enumerate() {
        let n = i + 1;
        layout.push_str(&layout_of(&format!("pm{n}"), m, if i == 0 { &columns } else { "" }));
        let name = if i == 0 { r#"style:name="Standard""#.to_string() } else { format!(r#"style:name="Section{n}" style:display-name="Section {n}""#) };
        masters.push_str(&format!(r#"<style:master-page {name} style:page-layout-name="pm{n}">{}{}</style:master-page>"#, m.header, m.footer));
    }
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document-styles {NS}{look}><office:font-face-decls><style:font-face style:name="{f}" svg:font-family="'{f}'"/><style:font-face style:name="Consolas" svg:font-family="Consolas"/></office:font-face-decls><office:styles>{styles}</office:styles><office:automatic-styles>{graphics}{layout}</office:automatic-styles><office:master-styles>{masters}</office:master-styles></office:document-styles>"#,
        look = odfx::look_rider(doc),
        f = esc(font)
    )
}

/// A section's columns: their number, the gap and the line between them.
fn columns_xml(p: &PageSetup) -> String {
    let n = p.columns.max(1);
    let x = &p.x;
    let line = if p.column_line && n > 1 {
        let style = match x.column_rule_style.as_str() {
            "dotted" => "dotted",
            "dashed" | "long-dash" => "dashed",
            "dash-dot" => "dot-dashed",
            _ => "solid",
        };
        let width = if x.column_rule_width > 0.0 { x.column_rule_width } else { 0.5 };
        let color = if x.column_rule_color.is_empty() { "#000000" } else { x.column_rule_color.as_str() };
        format!(r#"<style:column-sep style:width="{}pt" style:color="{color}" style:height="100%" style:style="{style}"/>"#, util::round2(width))
    } else {
        String::new()
    };
    let own = odfx::own_columns(p);
    if !own.is_empty() {
        return format!(r#"<style:columns fo:column-count="{n}">{line}{own}</style:columns>"#);
    }
    format!(r#"<style:columns fo:column-count="{n}" fo:column-gap="{}mm">{line}</style:columns>"#, if n > 1 { util::round2(p.column_gap) } else { 0.0 })
}

/// The same paper and margins (the columns are the section's, not the page's).
fn same_paper(a: &PageSetup, b: &PageSetup) -> bool {
    let key = |p: &PageSetup| [p.width, p.height, p.margin_top, p.margin_bottom, p.margin_left, p.margin_right, p.header_distance, p.footer_distance].map(|v| (v * 10.0).round() as i32);
    a.vertical == b.vertical && key(a) == key(b) && odfx::page_rider(a) == odfx::page_rider(b)
}

/// The body's sections: (first block, block after the last, page setup). The breaks inside linked
/// documents are theirs.
fn section_runs(doc: &Document) -> Vec<(usize, usize, &PageSetup)> {
    let blocks = &doc.blocks;
    let mut runs = Vec::new();
    let mut start = 0;
    let mut at = 0;
    while at < blocks.len() {
        match &blocks[at] {
            Block::SubDoc(_) => at = crate::master::region_end(blocks, at),
            Block::SectionBreak { page } => {
                runs.push((start, at, page));
                at += 1;
                start = at;
            }
            _ => at += 1,
        }
    }
    runs.push((start, blocks.len(), &doc.page));
    runs
}

impl Writer {
    /// The body: its sections one after another. A section on a new page starts a page with its own
    /// setup (a master page); one that goes on on the same page, and every one with columns, is a
    /// text section.
    fn body(&mut self, doc: &Document, out: &mut String) {
        let runs = section_runs(doc);
        let lines = runs.iter().any(|r| r.2.x.lines.is_some());
        let mut parts = SectionParts {
            header: Some(doc.header.clone()),
            footer: Some(doc.footer.clone()),
            first_header: Some(doc.first_header.clone()),
            first_footer: Some(doc.first_footer.clone()),
            even_header: Some(doc.even_header.clone()),
            even_footer: Some(doc.even_footer.clone()),
        };
        self.master(doc, runs[0].2, &parts, doc.different_first);
        if runs[0].2.start_number > 1 && matches!(doc.blocks.first(), Some(Block::Paragraph(p)) if p.list.is_none()) {
            (self.next_page, self.next_number) = (Some("Standard".into()), Some(runs[0].2.start_number));
        }
        if runs.len() == 1 {
            self.blocks(doc, out, &doc.blocks);
            return;
        }
        // The setup of the pages the text is on now.
        let mut under = runs[0].2;
        for (i, &(from, to, page)) in runs.iter().enumerate() {
            let part = &doc.blocks[from..to];
            self.uncounted = lines && page.x.lines.is_none();
            if let Some(mut own) = page.x.own.as_deref().cloned().filter(|_| i > 0) {
                for (name, ..) in PARTS {
                    if let (Some(slot), Some(now)) = (own.slot(name), parts.slot(name)) {
                        if slot.is_some() {
                            *now = slot.take();
                        }
                    }
                }
            }
            if i > 0 && !page.continuous {
                under = page;
                let k = self.master(doc, page, &parts, page.x.title_page);
                self.next_page = Some(if k == 0 { "Standard".into() } else { format!("Section{}", k + 1) });
                self.next_number = page.x.restart.then_some(page.start_number.max(1));
                // (A list, a table … cannot start a page here: an empty line does, as at a page break.)
                if !matches!(part.first(), Some(Block::Paragraph(p)) if p.list.is_none()) {
                    self.paragraph(doc, out, &Paragraph::styled("p", Vec::new()));
                }
            }
            let before = i.checked_sub(1).map(|k| runs[k].2);
            let own = page.columns > 1 || (page.continuous && (before.is_some_and(|b| b.columns < 2) || odfx::page_rider(page) != odfx::page_rider(under)));
            if !own {
                self.blocks(doc, out, part);
                continue;
            }
            // Above a section that goes on on the same page the columns end even.
            let even = runs.get(i + 1).is_some_and(|r| r.2.continuous);
            self.sections += 1;
            let n = self.sections;
            self.section_styles.push(format!(
                r#"<style:style style:name="Sect{n}" style:family="section"><style:section-properties text:dont-balance-text-columns="{}" fo:background-color="transparent"{}>{}</style:section-properties></style:style>"#,
                !even,
                odfx::page_rider(page),
                columns_xml(page)
            ));
            out.push_str(&format!(r#"<text:section text:style-name="Sect{n}" text:name="Section {n}" omd:section="1">"#));
            let empty = out.len();
            self.blocks(doc, out, part);
            if out.len() == empty {
                out.push_str(r#"<text:p text:style-name="Standard"/>"#);
            }
            out.push_str("</text:section>");
        }
    }

    /// The number of the page (master page and layout) with this setup and these headers and footers.
    fn master(&mut self, doc: &Document, page: &PageSetup, parts: &SectionParts, first: bool) -> usize {
        if let Some(k) = self.page_layouts.iter().position(|m| same_paper(&m.page, page) && m.parts == *parts && m.first == first) {
            return k;
        }
        // The first page's and the even pages' own (ODF calls the even ones left).
        let mut bands = |names: [&str; 3], tag: &str| {
            let shown = [true, doc.different_odd_even, first];
            let xml: Vec<String> = names
                .iter()
                .zip(shown)
                .map(|(name, on)| {
                    let mut xml = String::new();
                    if on {
                        self.blocks(doc, &mut xml, parts.get(name).map_or(&[], |b| b.as_slice()));
                        if tag == "header" && !self.watermark.is_empty() {
                            xml.push_str(&format!(r#"<text:p text:style-name="Standard">{}</text:p>"#, self.watermark));
                        }
                    }
                    xml
                })
                .collect();
            if xml[0].is_empty() && !shown[1] && !shown[2] {
                return String::new();
            }
            let whole = |k: usize, tag: String| if shown[k] { format!("<style:{tag}>{}</style:{tag}>", if xml[k].is_empty() { r#"<text:p text:style-name="Standard"/>"# } else { &xml[k] }) } else { String::new() };
            whole(0, tag.into()) + &whole(1, format!("{tag}-left")) + &whole(2, format!("{tag}-first"))
        };
        let header = bands(["header", "evenHeader", "firstHeader"], "header");
        let footer = bands(["footer", "evenFooter", "firstFooter"], "footer");
        self.page_layouts.push(Master { page: page.clone(), parts: parts.clone(), first, header, footer });
        self.page_layouts.len() - 1
    }

    /// A linked document: a protected section that names the file, with its text as read last.
    fn sub_document(&mut self, doc: &Document, out: &mut String, sub: &SubDoc, inner: &[Block]) {
        self.sections += 1;
        let n = self.sections;
        if self.section_styles.iter().all(|s| !s.contains(r#"style:name="Linked""#)) {
            self.section_styles.push(r#"<style:style style:name="Linked" style:family="section"><style:section-properties fo:background-color="transparent"><style:columns fo:column-count="1" fo:column-gap="0mm"/></style:section-properties></style:style>"#.into());
        }
        // (Addresses are from inside the package, one level below the folder the file is in.)
        let uri = crate::master::href_to_uri(&sub.href);
        let uri = if uri.starts_with("file:") { uri } else { format!("../{uri}") };
        let name = sub.href.rsplit('/').next().unwrap_or("").to_string();
        out.push_str(&format!(
            r#"<text:section text:style-name="Linked" text:name="{} {n}" text:protected="true"{}><text:section-source xlink:type="simple" xlink:show="embed" xlink:href="{}"/>"#,
            esc(&name),
            if sub.collapsed { r#" omd:collapsed="1""# } else { "" },
            esc(&uri)
        ));
        if inner.is_empty() {
            out.push_str(r#"<text:p text:style-name="Standard"/>"#);
        } else {
            self.blocks(doc, out, inner);
        }
        out.push_str("</text:section>");
    }

    fn text_style(&mut self, m: &Marks) -> Option<String> {
        let mut props = String::new();
        if m.bold {
            props.push_str(r#" fo:font-weight="bold" style:font-weight-asian="bold""#);
        } else if m.x.no_bold {
            props.push_str(r#" fo:font-weight="normal" style:font-weight-asian="normal""#);
        }
        if m.italic {
            props.push_str(r#" fo:font-style="italic" style:font-style-asian="italic""#);
        } else if m.x.no_italic {
            props.push_str(r#" fo:font-style="normal" style:font-style-asian="normal""#);
        }
        if !m.underline.is_empty() {
            let (style, kind) = match m.underline.as_str() {
                "double" => ("solid", "double"),
                "dotted" => ("dotted", "single"),
                "dashed" => ("dash", "single"),
                "wavy" => ("wave", "single"),
                _ => ("solid", "single"),
            };
            props.push_str(&format!(r#" style:text-underline-style="{style}" style:text-underline-type="{kind}" style:text-underline-width="auto" style:text-underline-color="{}""#, if m.x.line_color.is_empty() { "font-color" } else { &m.x.line_color }));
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
        } else if m.control.as_ref().is_some_and(|c| c.empty) {
            props.push_str(r##" fo:color="#808080""##);
        }
        if !m.effect.is_empty() {
            // Outline and shadow as OpenDocument has them; the exact effects ride along.
            let e = crate::effects::Effect::parse(&m.effect);
            if e.outline.is_some() {
                props.push_str(r#" style:text-outline="true""#);
            }
            if !e.relief.is_empty() {
                props.push_str(if e.relief == "emboss" { r#" style:font-relief="embossed""# } else { r#" style:font-relief="engraved""# });
            }
            if let Some((color, x, y, _)) = &e.shadow {
                props.push_str(&format!(r#" fo:text-shadow="{x}pt {y}pt {color}""#));
            }
            props.push_str(&format!(r#" omd:effect="{}""#, esc(&m.effect)));
        }
        if !m.highlight.is_empty() {
            props.push_str(&format!(r#" fo:background-color="{}""#, m.highlight));
        }
        if !m.font.is_empty() {
            props.push_str(&format!(r#" style:font-name="{f}" fo:font-family="'{f}'" style:font-family-asian="'{}'""#, esc(if m.x.asian_font.is_empty() { &m.font } else { &m.x.asian_font }), f = esc(&m.font)));
        } else if !m.x.asian_font.is_empty() {
            props.push_str(&format!(r#" style:font-family-asian="'{}'""#, esc(&m.x.asian_font)));
        } else if m.code {
            props.push_str(r#" fo:font-family="Consolas" style:font-family-asian="D2Coding""#);
        }
        if m.size > 0.0 {
            props.push_str(&format!(r#" fo:font-size="{s}pt" style:font-size-asian="{s}pt""#, s = util::round2(m.size)));
        }
        if m.spacing != 0.0 {
            props.push_str(&format!(r#" fo:letter-spacing="{}pt""#, util::round2(m.spacing)));
        }
        props.push_str(&odfx::char_props(m, self.font_size));
        if props.is_empty() {
            return None;
        }
        let parent = self.named.name(&m.x.style).map(|n| format!(r#" style:parent-style-name="{}""#, esc(&n))).unwrap_or_default();
        let key = format!("{parent}|{props}");
        if let Some(name) = self.text_by_key.get(&key) {
            return Some(name.clone());
        }
        let name = format!("T{}", self.text_styles.len() + 1);
        self.text_styles.push(format!(r#"<style:style style:name="{name}" style:family="text"{parent}><style:text-properties{props}/></style:style>"#));
        self.text_by_key.insert(key, name.clone());
        Some(name)
    }

    fn para_style(&mut self, p: &Paragraph) -> String {
        // Text in a table cell: no space after, single lines (as in a DOCX table).
        let parent = self.named.name(&p.style).unwrap_or_else(|| "Standard".into());
        let parent = if parent == "Standard" && self.in_cell > 0 { "Table_20_Contents".to_string() } else { parent };
        let mut props = String::new();
        if !p.align.is_empty() && p.align != "distribute" && p.align != "divide" {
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
        // Both or neither: given one, the ODF suite takes the other from the default style, not the parent.
        if p.space_before.is_some() || p.space_after.is_some() {
            let (above, below) = self.named.spacing(&parent);
            props.push_str(&format!(r#" fo:margin-top="{}pt" fo:margin-bottom="{}pt""#, util::round2(p.space_before.unwrap_or(above)), util::round2(p.space_after.unwrap_or(below))));
        }
        if let Some(v) = p.line_height.filter(|_| p.x.line().is_none()) {
            props.push_str(&format!(r#" fo:line-height="{}%""#, (v * 100.0).round()));
        } else if let Some(v) = self.exact_line.filter(|_| p.space_before == Some(0.0)) {
            props.push_str(&format!(r#" fo:line-height="{}pt" omd:grid="1""#, util::round2(v)));
        }
        if !p.shading.is_empty() {
            props.push_str(&format!(r#" fo:background-color="{}""#, p.shading));
        }
        if !p.border.is_empty() && !p.x.has_borders() {
            props.push_str(&format!(r#" fo:border="{}" fo:padding="3pt""#, esc(&p.border)));
        }
        if p.page_break_before {
            props.push_str(r#" fo:break-before="page""#);
        }
        if p.keep_with_next {
            props.push_str(r#" fo:keep-with-next="always""#);
        } else if p.x.loose {
            props.push_str(r#" fo:keep-with-next="auto""#);
        }
        if p.rtl {
            props.push_str(r#" style:writing-mode="rl-tb""#);
        }
        if p.keep_lines {
            props.push_str(r#" fo:keep-together="always""#);
        }
        props.push_str(&odfx::para_props(p, self.uncounted));
        let inside = odfx::tabs_and_cap(p);
        let page = if self.in_cell == 0 { self.next_page.take() } else { None };
        if let Some(n) = self.next_number.take_if(|_| page.is_some()) {
            props.push_str(&format!(r#" style:page-number="{n}""#));
        }
        // (A line without text.)
        let mark = if p.x.mark_size > 0.0 { format!(r#"<style:text-properties fo:font-size="{0}pt" style:font-size-asian="{0}pt"/>"#, util::round2(p.x.mark_size)) } else { String::new() };
        if props.is_empty() && page.is_none() && mark.is_empty() && inside.is_empty() {
            return parent;
        }
        let page = page.map(|name| format!(r#" style:master-page-name="{name}""#)).unwrap_or_default();
        let key = format!("{parent}|{props}|{inside}|{page}|{mark}");
        if let Some(name) = self.para_by_key.get(&key) {
            return name.clone();
        }
        let name = format!("P{}", self.para_styles.len() + 1);
        self.para_styles.push(format!(r#"<style:style style:name="{name}" style:family="paragraph" style:parent-style-name="{parent}"{page}><style:paragraph-properties{props}>{inside}</style:paragraph-properties>{mark}</style:style>"#));
        self.para_by_key.insert(key, name.clone());
        name
    }

    /// A list style; `levels`: (counts, format) of the levels the list has.
    fn list_style(&mut self, levels: &[Option<(bool, String)>], start: u32) -> String {
        let name = format!("L{}", self.list_styles.len() + 1);
        let ordered = levels.first().cloned().flatten().is_some_and(|l| l.0);
        let mut out = String::new();
        for level in 0..10usize {
            let indent = 18 * (level + 1);
            let props = format!(r#"<style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" fo:text-indent="-18pt" fo:margin-left="{indent}pt"/></style:list-level-properties>"#);
            let (counts, format) = match levels.get(level).cloned().flatten() {
                Some(own) => own,
                None if ordered => (true, ["decimal", "lower-alpha", "lower-roman"][level % 3].to_string()),
                None => (false, ["disc", "circle", "square"][level % 3].to_string()),
            };
            out.push_str(&odfx::list_level(level, counts, &format, if level == 0 { start } else { 1 }, &props));
        }
        self.list_styles.push(format!(r#"<text:list-style style:name="{name}">{out}</text:list-style>"#));
        name
    }

    fn blocks(&mut self, doc: &Document, out: &mut String, blocks: &[Block]) {
        let bare = super::docx::unframed(blocks);
        let blocks = bare.as_deref().unwrap_or(blocks);
        let mut index = 0;
        while index < blocks.len() {
            // A table the text goes around waits for the next paragraph: anything else first gets a paragraph of its own.
            if !matches!(&blocks[index], Block::Paragraph(_)) && !self.pending.is_empty() {
                let pending = std::mem::take(&mut self.pending);
                out.push_str(&format!(r#"<text:p text:style-name="Standard">{pending}</text:p>"#));
            }
            match &blocks[index] {
                Block::Table(t) if t.wrap == "square" => {
                    // (The paragraphs in its cells must not take the frames waiting before it.)
                    let waiting = std::mem::take(&mut self.pending);
                    let mut table = String::new();
                    self.table(doc, &mut table, t);
                    let frame = self.table_frame(doc, t, &table);
                    self.pending = waiting + &frame;
                }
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
                Block::SubDoc(sub) => {
                    let end = crate::master::region_end(blocks, index);
                    let closed = matches!(blocks.get(end - 1), Some(Block::SubDocEnd));
                    self.sub_document(doc, out, sub, &blocks[index + 1..if closed { end - 1 } else { end }]);
                    index = end;
                    continue;
                }
                Block::SubDocEnd => {}
                Block::PageBreak | Block::SectionBreak { .. } => out.push_str(r#"<text:p text:style-name="PageBreak"/>"#),
                Block::ColumnBreak => out.push_str(r#"<text:p text:style-name="ColumnBreak"/>"#),
                Block::Rule => {
                    let name = self.para_style(&Paragraph { border: "0.5pt solid #808080".into(), ..Default::default() });
                    out.push_str(&format!(r#"<text:p text:style-name="{name}"/>"#));
                }
                Block::Toc { levels, label, x } => {
                    let (kind, source) = odfx::index_kind(*levels, label);
                    self.indexes += 1;
                    // Ours: the options of a table of contents.
                    let own = if x.is_default() { String::new() } else { format!(r#" omd:toc="{}""#, esc(&serde_json::to_string(x).unwrap_or_default())) };
                    out.push_str(&format!(r#"<text:{kind} text:name="Contents{}"{own}><text:{kind}-source {source}/><text:index-body>"#, self.indexes));
                    let entries = if label.is_empty() { crate::tocx::entries(doc, *levels, x) } else { super::toc_entries(doc, *levels, label) };
                    for (level, text, _) in entries {
                        out.push_str(&format!(r#"<text:p text:style-name="Standard">{}{}</text:p>"#, "<text:tab/>".repeat(usize::from(level - 1)), esc(&text)));
                    }
                    out.push_str(&format!("</text:index-body></text:{kind}>"));
                }
            }
            index += 1;
        }
        if !self.pending.is_empty() {
            let pending = std::mem::take(&mut self.pending);
            out.push_str(&format!(r#"<text:p text:style-name="Standard">{pending}</text:p>"#));
        }
    }

    fn list(&mut self, doc: &Document, out: &mut String, items: &[Block]) {
        let first = match &items[0] {
            Block::Paragraph(p) => p.list.clone().unwrap_or_default(),
            _ => return,
        };
        let mut levels: Vec<Option<(bool, String)>> = Vec::new();
        for l in items.iter().filter_map(|b| if let Block::Paragraph(p) = b { p.list.as_ref() } else { None }) {
            let k = usize::from(l.level);
            if levels.len() <= k {
                levels.resize(k + 1, None);
            }
            if levels[k].is_none() && !l.format.is_empty() {
                levels[k] = Some((l.ordered, l.format.clone()));
            }
        }
        let style = self.list_style(&levels, first.start);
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
        if p.heading_level().is_none() && p.inlines.iter().any(|i| matches!(i, Inline::Equation { place, .. } if place.wrap == "topBottom")) {
            self.equation_lines(doc, out, p);
            return;
        }
        let style = self.para_style(p);
        let pending = std::mem::take(&mut self.pending);
        let mut content = format!("{pending}{}", self.inlines(doc, &p.inlines));
        if !p.bookmark.is_empty() {
            let name = esc(&p.bookmark);
            content = format!(r#"<text:bookmark-start text:name="{name}"/>{content}<text:bookmark-end text:name="{name}"/>"#);
        }
        if let Some(level) = p.heading_level() {
            out.push_str(&format!(r#"<text:h text:style-name="{style}" text:outline-level="{level}">{content}</text:h>"#));
        } else if p.x.outline > 0 {
            out.push_str(&format!(r#"<text:h text:style-name="{style}" text:outline-level="{}" omd:text="1">{content}</text:h>"#, p.x.outline));
        } else {
            out.push_str(&format!(r#"<text:p text:style-name="{style}">{content}</text:p>"#));
        }
    }

    /// A paragraph with display equations, as the DOCX layout shows it: each equation alone on its line, aligned as
    /// it is. A line can only be aligned on its own as a paragraph, so the pieces are paragraphs with
    /// no space between them (other office suites make an equation alone in its paragraph a
    /// display equation); the equation's name says which pieces are one paragraph, for reading back.
    fn equation_lines(&mut self, doc: &Document, out: &mut String, p: &Paragraph) {
        enum Piece<'a> {
            Text(Vec<Inline>),
            Equation(&'a str, &'a Place),
        }
        let mut pieces = Vec::new();
        let mut text = Vec::new();
        for inline in &p.inlines {
            match inline {
                Inline::Equation { tex, place } if place.wrap == "topBottom" => {
                    if !text.is_empty() {
                        pieces.push(Piece::Text(std::mem::take(&mut text)));
                    }
                    pieces.push(Piece::Equation(tex, place));
                }
                other => text.push(other.clone()),
            }
        }
        if !text.is_empty() {
            pieces.push(Piece::Text(text));
        }
        let count = pieces.len();
        // Only equations: no line says how the paragraph itself is aligned, so the first one's name does.
        let only_equations = pieces.iter().all(|piece| matches!(piece, Piece::Equation(..)));
        for (i, piece) in pieces.into_iter().enumerate() {
            let (before, after) = (i > 0, i + 1 < count);
            let mut q = Paragraph { inlines: Vec::new(), ..p.clone() };
            if before {
                // A line further down the paragraph: no space above it, no first-line indent.
                q.space_before = Some(0.0);
                q.indent_first = 0.0;
                q.page_break_before = false;
            }
            if after {
                q.space_after = Some(0.0);
            }
            let content = match piece {
                Piece::Text(inlines) => self.inlines(doc, &inlines),
                Piece::Equation(tex, place) => {
                    q.align = match place.align.as_str() {
                        "left" => "left",
                        "right" => "right",
                        _ => "center",
                    }
                    .into();
                    let mut mark = String::from(" (display");
                    mark.push_str(match (before, after) {
                        (true, true) => ", text before and after",
                        (true, false) => ", text before",
                        (false, true) => ", text after",
                        _ => "",
                    });
                    if (place.dist - 6.0).abs() > 0.05 {
                        mark.push_str(&format!(", space {}pt", util::round2(place.dist.max(0.0))));
                    }
                    let shown = match q.align.as_str() {
                        "left" => "",
                        other => other,
                    };
                    if only_equations && i == 0 && p.align != shown {
                        mark.push_str(&format!(", paragraph {}", if p.align.is_empty() { "default" } else { &p.align }));
                    }
                    mark.push(')');
                    self.equation(tex, &Place { fx: place.fx.clone(), ..Default::default() }, &mark)
                }
            };
            let pending = if i == 0 { std::mem::take(&mut self.pending) } else { String::new() };
            let style = self.para_style(&q);
            out.push_str(&format!(r#"<text:p text:style-name="{style}">{pending}{content}</text:p>"#));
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
        let joined = super::hwp_object::joined(list);
        let list = joined.as_deref().unwrap_or(list);
        let mut out = String::new();
        // The comment whose range is open.
        let mut open: Option<String> = None;
        let mut field: Option<&Control> = None;
        for (index, inline) in list.iter().enumerate() {
            let control = super::html::control_at(list, index);
            if control != field {
                if field.is_some() {
                    out.push_str("</loext:content-control>");
                }
                if let Some(c) = control {
                    out.push_str(&control_open(c));
                }
                field = control;
            }
            let comment = match inline {
                Inline::Text(run) if !run.marks.comment.is_empty() => doc.comments.iter().find(|c| c.id == run.marks.comment),
                _ => None,
            };
            if open.as_deref() != comment.map(|c| c.id.as_str()) {
                if let Some(c) = open.take().and_then(|id| doc.comments.iter().find(|c| c.id == id)) {
                    out.push_str(&crate::commentx::odt_end(c));
                }
                if let Some(c) = comment {
                    out.push_str(&crate::commentx::odt_start(c));
                    open = Some(c.id.clone());
                }
            }
            match inline {
                Inline::Text(run) => {
                    if let Some(change) = &run.marks.del {
                        // A deletion: the removed text lives in the change list, a marker in the text.
                        let id = format!("ct{}", self.changes.len() + 1);
                        let name = self.text_style(&run.marks);
                        self.changes.push(format!(
                            r#"<text:changed-region text:id="{id}" xml:id="{id}"{}><text:deletion><office:change-info><dc:creator>{}</dc:creator><dc:date>{}</dc:date></office:change-info><text:p>{}</text:p></text:deletion></text:changed-region>"#,
                            moved_attr(change),
                            esc(&change.author),
                            esc(&change_date(&change.date)),
                            match name {
                                Some(name) => format!(r#"<text:span text:style-name="{name}">{}</text:span>"#, spaces(&esc(&run.text))),
                                None => spaces(&esc(&run.text)),
                            }
                        ));
                        out.push_str(&format!(r#"<text:change text:change-id="{id}"/>"#));
                        continue;
                    }
                    let m = &run.marks;
                    let text = spaces(&esc(&crate::effects::plain_enclosed(m, &run.text)));
                    let mut piece = match self.text_style(m) {
                        Some(name) => format!(r#"<text:span text:style-name="{name}">{text}</text:span>"#),
                        None => text,
                    };
                    if !m.enclose.is_empty() || m.stack {
                        // (OpenDocument has no letters in a shape: the nearest characters, and what they are for reading back.)
                        piece = format!(r#"<text:span omd:enclose="{}" omd:stack="{}" omd:text="{}">{piece}</text:span>"#, m.enclose, m.stack as u8, esc(&run.text));
                    }
                    if !m.ruby.is_empty() {
                        let name = if m.ruby_under { "RubyBelow" } else { "RubyAbove" };
                        let style = format!(r#"<style:style style:name="{name}" style:family="ruby"><style:ruby-properties style:ruby-position="{}" style:ruby-align="center"/></style:style>"#, if m.ruby_under { "below" } else { "above" });
                        if !self.text_styles.contains(&style) {
                            self.text_styles.push(style);
                        }
                        piece = format!(r#"<text:ruby text:style-name="{name}"><text:ruby-base>{piece}</text:ruby-base><text:ruby-text>{}</text:ruby-text></text:ruby>"#, esc(&m.ruby));
                    }
                    if !run.marks.link.is_empty() {
                        piece = format!(r#"<text:a xlink:type="simple" xlink:href="{}">{piece}</text:a>"#, esc(&run.marks.link));
                    }
                    if let Some(change) = &run.marks.ins {
                        let id = format!("ct{}", self.changes.len() + 1);
                        self.changes.push(format!(
                            r#"<text:changed-region text:id="{id}" xml:id="{id}"{}><text:insertion><office:change-info><dc:creator>{}</dc:creator><dc:date>{}</dc:date></office:change-info></text:insertion></text:changed-region>"#,
                            moved_attr(change),
                            esc(&change.author),
                            esc(&change_date(&change.date))
                        ));
                        piece = format!(r#"<text:change-start text:change-id="{id}"/>{piece}<text:change-end text:change-id="{id}"/>"#);
                    }
                    if let Some(was) = &run.marks.x.was {
                        // A change of the look: who and when; the look before for reading it back.
                        let id = format!("ct{}", self.changes.len() + 1);
                        self.changes.push(format!(
                            r#"<text:changed-region text:id="{id}" xml:id="{id}" omd:was="{}"><text:format-change><office:change-info><dc:creator>{}</dc:creator><dc:date>{}</dc:date></office:change-info></text:format-change></text:changed-region>"#,
                            esc(&serde_json::to_string(&was.marks).unwrap_or_default()),
                            esc(&was.author),
                            esc(&change_date(&was.date))
                        ));
                        piece = format!(r#"<text:change-start text:change-id="{id}"/>{piece}<text:change-end text:change-id="{id}"/>"#);
                    }
                    out.push_str(&piece);
                }
                Inline::Image(image) => {
                    if let Some(xml) = self.graphic(image) {
                        out.push_str(&xml);
                        continue;
                    }
                    let (object, image) = self.embedded(image);
                    let image = image.as_ref();
                    let Some(name) = self.picture(&image.src) else { continue };
                    self.frames += 1;
                    let (wrap, align) = image.placement();
                    let place = Place::new(wrap, align, image.x, image.y, image.dist);
                    let w = if image.width > 0.0 { image.width } else { 200.0 };
                    let h = if image.height > 0.0 { image.height } else { 150.0 };
                    let natural = util::parse_data_url(&image.src).and_then(|(_, b)| util::image_size(&b));
                    self.by_page = odfx::by_page(&image.fx, &place);
                    let at = self.placed(&place, &odfx::image_props(&image.fx, natural), "Graphics") + &odfx::object_attrs(&image.fx);
                    out.push_str(&format!(
                        // (Numbered names keep the order of objects at one place in the text, for reading back.)
                        r#"<draw:frame draw:name="Image {}"{at} svg:width="{w}pt" svg:height="{h}pt" draw:z-index="{}">{object}<draw:image xlink:href="Pictures/{name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/><svg:desc>{}</svg:desc></draw:frame>"#,
                        self.frames,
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
                Inline::Field { field } if field.starts_with("merge:") => {
                    let name = &field[6..];
                    out.push_str(&format!(r#"<text:database-display text:table-name="" text:table-type="table" text:database-name="" text:column-name="{}">«{}»</text:database-display>"#, esc(name), esc(name)));
                }
                Inline::Field { field } if field == "mergenext" => out.push_str(r#"<text:database-next text:table-name="" text:table-type="table" text:database-name=""/>"#),
                Inline::Field { field } if field == "mergerec" => out.push_str(r#"<text:database-row-number text:table-name="" text:table-type="table" text:database-name="" style:num-format="1">1</text:database-row-number>"#),
                Inline::Field { field } if field.starts_with("if:") => {
                    if let Some(f) = crate::merge::IfField::parse(field) {
                        let (op, value) = f.word_parts();
                        let op = match op.as_str() {
                            "=" => "==",
                            "<>" => "!=",
                            other => other,
                        };
                        let condition = format!("ooow:[.{}] {op} \"{}\"", f.field, value.replace('"', ""));
                        out.push_str(&format!(r#"<text:conditional-text text:condition="{}" text:string-value-if-true="{}" text:string-value-if-false="{}" text:current-value="true">{}</text:conditional-text>"#, esc(&condition), esc(&f.then), esc(&f.otherwise), esc(&f.then)));
                    }
                }
                Inline::Field { field } if crate::marks::is_mark(field) => {
                    let (word, name) = if let Some(n) = crate::marks::begins(field) { ("start", n) } else { ("end", &field[4..]) };
                    out.push_str(&format!(r#"<text:bookmark-{word} text:name="{}"/>"#, esc(name)));
                }
                Inline::Field { field } if crate::fieldcode::is_code(field) => out.push_str(&crate::fieldcode::odt_xml(field)),
                Inline::Field { field } if crate::model::editable_range(field).is_some() || field.starts_with("perme:") => {
                    // An editable range: a point bookmark of ours where it begins and one where it ends (the format has none).
                    let name = match crate::model::editable_range(field) {
                        Some((id, who)) => format!("__permstart:{id}:{who}"),
                        None => format!("__permend:{}", &field[6..]),
                    };
                    out.push_str(&format!(r#"<text:bookmark text:name="{}"/>"#, esc(&name)));
                }
                Inline::Field { field } if !matches!(field.as_str(), "page" | "pages" | "date" | "time" | "title" | "author" | "filename") => {
                    // (No element of its own: what it shows, and what it is for reading back.)
                    out.push_str(&format!(r#"<text:span omd:field="{}">{}</text:span>"#, esc(field), spaces(&esc(&super::field_text(doc, field)))));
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
                Inline::Equation { tex, place } => {
                    // A display equation hangs below the text before it, the text after it goes on below
                    // it: a line break starts that text on a line of its own (MyOmniDocs drops it when reading).
                    let display = place.wrap == "topBottom";
                    let frame = self.equation(tex, place, "");
                    out.push_str(&frame);
                    if display && index + 1 < list.len() {
                        out.push_str("<text:line-break/>");
                    }
                }
                Inline::Shape(shape) => {
                    let xml = if crate::drawx::is_drawn(shape) { self.drawn(doc, shape) } else { self.shape(doc, shape) };
                    out.push_str(&xml);
                }
            }
        }
        if field.is_some() {
            out.push_str("</loext:content-control>");
        }
        // (A range over several paragraphs: commentx.rs joins its pieces.)
        if let Some(c) = open.take().and_then(|id| doc.comments.iter().find(|c| c.id == id)) {
            out.push_str(&crate::commentx::odt_end(c));
        }
        out
    }

    /// Where a frame or shape sits: its graphic style and anchor (and its offset when it is placed by
    /// one) as attributes. `extra`: more graphic properties (fill, line). `equation`: an equation in
    /// line sits on the middle of the text; on its own lines it is anchored at its place in the text.
    /// A chart (an embedded chart object, its picture as the replacement), a diagram (its picture)
    /// or a drawing (a drawing group), with its data in MyOmniDocs's own attributes.
    /// An embedded file as an object of the frame, and its picture without the file's data.
    fn embedded<'i>(&mut self, image: &'i Image) -> (String, std::borrow::Cow<'i, Image>) {
        use std::borrow::Cow;
        let Some(e) = crate::embedded::of(image) else { return (String::new(), Cow::Borrowed(image)) };
        self.embedded += 1;
        let name = format!("Embedded {}", self.embedded);
        let mut shown = image.clone();
        shown.fx.more().ole.clear();
        if shown.fx.obj.as_ref().is_some_and(|o| o.is_empty()) {
            shown.fx.obj = None;
        }
        if shown.src.is_empty() {
            shown.src = crate::embedded::icon();
        }
        // (An OpenDocument file is a folder of its parts.)
        let tag = match e.file.as_ref().and_then(|f| crate::embedded::odf_parts(&f.1)) {
            Some((kind, parts)) => {
                self.embeds.push((format!("{name}/"), Vec::new(), kind));
                for (path, data) in parts {
                    let kind = crate::embedded::part_type(&path, &data).to_string();
                    self.embeds.push((format!("{name}/{path}"), data, kind));
                }
                shown.fx.more().ole_name = e.name().into();
                "object"
            }
            None => {
                self.embeds.push((name.clone(), e.storage, "application/vnd.sun.star.oleobject".into()));
                "object-ole"
            }
        };
        (format!(r#"<draw:{tag} xlink:href="./{name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>"#), Cow::Owned(shown))
    }

    fn graphic(&mut self, image: &Image) -> Option<String> {
        let g = image.graphic.as_ref()?;
        let (wrap, align) = image.placement();
        let place = Place::new(wrap, align, image.x, image.y, image.dist);
        let w = if image.width > 0.0 { image.width } else { 200.0 };
        let h = if image.height > 0.0 { image.height } else { 150.0 };
        if g.kind == "drawing" {
            self.frames += 1;
            let z = self.frames;
            // The group has no position of its own: its members carry the offset.
            let at = self.placed(&place, "", "");
            let at = at.split(" svg:").next().unwrap_or("").to_string();
            let dx = if matches!(place.wrap.as_str(), "behind" | "front") { place.x } else { 0.0 };
            let dy = if place.is_inline() { 0.0 } else { place.y };
            let attrs = format!(r#" draw:name="Image {z}"{at} draw:z-index="{z}"{}"#, odfx::object_attrs(&image.fx));
            let mut styler = |s: &graphics::Stroke| self.stroke_style(s);
            let group = graphics::drawing_odf(&g.data, (w as f64, h as f64), (dx as f64, dy as f64), &attrs, &mut styler);
            // What the picture shows comes first in its group.
            return Some(match group.split_once('>') {
                Some((open, rest)) if !image.alt.is_empty() && !open.ends_with('/') => format!("{open}><svg:desc>{}</svg:desc>{rest}", esc(&image.alt)),
                _ => group,
            });
        }
        let object = match g.kind.as_str() {
            "chart" => graphics::hooks().and_then(|hk| (hk.chart_object)(&g.data, w as f64, h as f64)),
            _ => None,
        };
        let picture = self.picture(&image.src);
        if object.is_none() && picture.is_none() {
            return None;
        }
        self.frames += 1;
        let z = self.frames;
        let at = self.placed(&place, "", "Graphics") + &odfx::object_attrs(&image.fx);
        let mut inner = String::new();
        if let Some(content) = object {
            let name = format!("Object {}", self.objects.len() + 1);
            inner.push_str(&format!(r#"<draw:object xlink:href="./{name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>"#));
            self.objects.push((name, content, "application/vnd.oasis.opendocument.chart"));
        }
        if let Some(p) = picture {
            inner.push_str(&format!(r#"<draw:image xlink:href="Pictures/{p}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>"#));
        }
        Some(format!(
            r#"<draw:frame draw:name="Image {z}"{at} svg:width="{w}pt" svg:height="{h}pt" draw:z-index="{z}" omd:graphic="{}" omd:data="{}">{inner}<svg:desc>{}</svg:desc></draw:frame>"#,
            esc(&g.kind),
            esc(&g.data.to_string()),
            esc(&image.alt)
        ))
    }

    /// The graphic style of a drawing's stroke.
    fn stroke_style(&mut self, s: &graphics::Stroke) -> String {
        let props = format!(
            r#" draw:stroke="solid" svg:stroke-color="{}" svg:stroke-width="{}pt" svg:stroke-linecap="round" draw:stroke-linejoin="round" draw:fill="none"{}"#,
            esc(&s.color),
            util::round2(s.width as f32),
            if s.opacity < 1.0 { format!(r#" svg:stroke-opacity="{}%""#, (s.opacity * 100.0).round()) } else { String::new() }
        );
        let key = format!("stroke|{props}");
        if let Some(name) = self.graphic_by_key.get(&key) {
            return name.clone();
        }
        let name = format!("fr{}", self.graphic_styles.len() + 1);
        self.graphic_styles.push(format!(r#"<style:style style:name="{name}" style:family="graphic"><style:graphic-properties{props}/></style:style>"#));
        self.graphic_by_key.insert(key, name.clone());
        name
    }

    fn placed(&mut self, place: &Place, extra: &str, family: &str) -> String {
        let equation = family == "Formula";
        let dist = util::round2(place.dist.max(0.0));
        let margins = format!(r#" fo:margin-left="{dist}pt" fo:margin-right="{dist}pt" fo:margin-top="{dist}pt" fo:margin-bottom="{dist}pt""#);
        let align = match place.align.as_str() {
            "center" => "center",
            "right" => "right",
            _ => "left",
        };
        let mut offset = String::new();
        let (anchor, props) = match place.wrap.as_str() {
            "square" => {
                offset = format!(r#" svg:y="{}pt""#, util::round2(place.y));
                // No distance on the side of the column edge: the DOCX layout puts it on the edge.
                let margins = if align == "right" { margins.replace(&format!(r#"fo:margin-right="{dist}pt""#), r#"fo:margin-right="0pt""#) } else { margins.replace(&format!(r#"fo:margin-left="{dist}pt""#), r#"fo:margin-left="0pt""#) };
                ("char", format!(r#" style:wrap="parallel" style:number-wrapped-paragraphs="no-limit" style:horizontal-pos="{}" style:horizontal-rel="paragraph" style:vertical-pos="from-top" style:vertical-rel="paragraph"{margins}"#, if align == "right" { "right" } else { "left" }))
            }
            "topBottom" if equation => ("char", format!(r#" style:wrap="none" style:horizontal-pos="{align}" style:horizontal-rel="paragraph" style:vertical-pos="below" style:vertical-rel="char"{margins}"#)),
            "topBottom" => {
                offset = format!(r#" svg:y="{}pt""#, util::round2(place.y));
                ("char", format!(r#" style:wrap="none" style:horizontal-pos="{align}" style:horizontal-rel="paragraph" style:vertical-pos="from-top" style:vertical-rel="paragraph"{margins}"#))
            }
            "behind" | "front" => {
                let by_page = self.by_page.take();
                let (x, y) = by_page.as_ref().map_or((place.x, place.y), |b| (b.1, b.2));
                let by = by_page.map_or_else(|| r#"style:horizontal-pos="from-left" style:horizontal-rel="paragraph" style:vertical-pos="from-top" style:vertical-rel="paragraph""#.to_string(), |b| b.0);
                offset = format!(r#" svg:x="{}pt" svg:y="{}pt""#, util::round2(x), util::round2(y));
                (
                    "char",
                    format!(
                        r#" style:wrap="run-through" style:run-through="{}" {by}{margins}"#,
                        if place.wrap == "behind" { "background" } else { "foreground" }
                    ),
                )
            }
            _ if equation => ("as-char", r#" style:vertical-pos="middle" style:vertical-rel="text""#.to_string()),
            _ => ("as-char", r#" style:vertical-pos="top" style:vertical-rel="baseline""#.to_string()),
        };
        let key = format!("{family}|{props}{extra}");
        // A frame's kind is its parent style: the ODF suite reads a text frame without one as a drawing (and drops a table in it).
        let parent = if family.is_empty() { String::new() } else { format!(r#" style:parent-style-name="{family}""#) };
        let name = match self.graphic_by_key.get(&key) {
            Some(name) => name.clone(),
            None => {
                let name = format!("fr{}", self.graphic_styles.len() + 1);
                self.graphic_styles.push(format!(r#"<style:style style:name="{name}" style:family="graphic"{parent}><style:graphic-properties{props}{extra}/></style:style>"#));
                self.graphic_by_key.insert(key, name.clone());
                name
            }
        };
        format!(r#" draw:style-name="{name}" text:anchor-type="{anchor}"{offset}"#)
    }

    /// An equation: an embedded formula object (MathML, with its TeX kept for reading back) in a frame
    /// placed as the equation is. `mark`: what its name says besides its number (a display line).
    fn equation(&mut self, tex: &str, place: &Place, mark: &str) -> String {
        self.frames += 1;
        let z = self.frames;
        let n = self.objects.len() + 1;
        let name = format!("Object {n}");
        let display = place.wrap == "topBottom" || !mark.is_empty();
        self.objects.push((name.clone(), format!(r#"<?xml version="1.0" encoding="UTF-8"?>{}"#, crate::math::to_odf_mathml(tex, display, self.font_size)), FORMULA));
        let floating = matches!(place.wrap.as_str(), "square" | "behind" | "front");
        // No size: the formula is laid out at its own size (a size given here stretches it to fit).
        let in_line = Place::default();
        let at = self.placed(if floating { &in_line } else { place }, "", "Formula");
        // (Its script, letter size and colour ride along, when it has them.)
        let own = place.fx.as_ref().map(|f| odfx::rider(f)).unwrap_or_default();
        let formula = format!(
            r#"<draw:frame draw:name="Equation {z}{}"{at} draw:z-index="{z}"{own}><draw:object xlink:href="./{name}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/><svg:desc>{}</svg:desc></draw:frame>"#,
            esc(mark),
            esc(tex)
        );
        if !floating {
            return formula;
        }
        // An equation is text, as in the DOCX layout: to float it goes into a text frame of its own, as large as
        // it is (Word reading the file puts any formula frame in the line).
        let at = self.placed(place, r#" draw:fill="none" fo:border="none" fo:padding="0pt""#, "Frame");
        let line = self.para_style(&Paragraph { style: "p".into(), space_before: Some(0.0), space_after: Some(0.0), line_height: Some(1.0), ..Default::default() });
        format!(r#"<draw:frame draw:name="Equation box {z}"{at} draw:z-index="{z}"><draw:text-box fo:min-height="1pt" fo:min-width="1pt"><text:p text:style-name="{line}">{formula}</text:p></draw:text-box></draw:frame>"#)
    }

    /// A shape: a drawn shape (a text box is a text frame, a line a line), placed as it is.
    fn shape(&mut self, doc: &Document, shape: &Shape) -> String {
        self.frames += 1;
        let z = self.frames;
        let w = util::round2(shape.width.max(12.0));
        let h = util::round2(shape.height.max(12.0));
        // An older shape with only a left / right float: square on that side.
        let place = if shape.place.is_inline() && (shape.float == "left" || shape.float == "right") { Place::new("square", &shape.float, 0.0, 0.0, 6.0) } else { shape.place.clone() };
        let fill = if shape.fill.is_empty() { r#" draw:fill="none""#.to_string() } else { format!(r#" draw:fill="solid" draw:fill-color="{}""#, esc(&shape.fill)) };
        let lined = !shape.stroke.is_empty() && shape.stroke_width > 0.0;
        let turned = odfx::object_attrs(&shape.fx);
        self.by_page = odfx::by_page(&shape.fx, &place);
        let stroke = if lined { format!(r#" draw:stroke="solid" svg:stroke-color="{}" svg:stroke-width="{}pt""#, esc(&shape.stroke), util::round2(shape.stroke_width)) } else { r#" draw:stroke="none""#.to_string() };
        let center = self.para_style(&Paragraph { style: "p".into(), align: "center".into(), space_before: Some(0.0), space_after: Some(0.0), line_height: Some(1.0), ..Default::default() });
        // Linked text boxes: the first of a chain holds the chain's text, which runs on into the next.
        let chain = if shape.kind == "textbox" && !shape.name.is_empty() { doc.text_box_chains().into_iter().find(|c| c.contains(&shape.name)) } else { None };
        let own_text = match &chain {
            Some(c) if c[0] == shape.name => {
                let mut texts: Vec<(String, String)> = Vec::new();
                doc.clone().for_each_inline_mut(&mut |i| {
                    if let Inline::Shape(s) = i {
                        texts.push((s.name.clone(), s.text.clone()));
                    }
                });
                c.iter().filter_map(|n| texts.iter().find(|(m, _)| m == n)).map(|(_, t)| t.trim().to_string()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" ")
            }
            Some(_) => String::new(),
            None => shape.text.clone(),
        };
        let text: String = own_text.split('\n').map(|line| format!(r#"<text:p text:style-name="{center}">{}</text:p>"#, spaces(&esc(line)))).collect();
        match shape.kind.as_str() {
            "textbox" => {
                // A text frame: its fill and border are a frame's.
                let background = if shape.fill.is_empty() { String::new() } else { format!(r#" fo:background-color="{}""#, esc(&shape.fill)) };
                let border = if lined { format!(r#" fo:border="{}pt solid {}""#, util::round2(shape.stroke_width), esc(&shape.stroke)) } else { r#" fo:border="none""#.to_string() };
                // (The border is also given as a drawn line, for readers that draw frames that way.)
                // The DOCX layout's 3pt margins at the sides; none above and below, where the ODF suite would cut
                // a last line that the DOCX layout still shows (its lines are as tall as the DOCX layout's, see settings.xml).
                let at = self.placed(&place, &format!(r#"{fill}{stroke}{background}{border} fo:padding-left="3pt" fo:padding-right="3pt" fo:padding-top="0pt" fo:padding-bottom="0pt" draw:textarea-vertical-align="middle""#), "Frame");
                let (name, next) = match &chain {
                    Some(_) => (esc(&shape.name), if shape.next.is_empty() { String::new() } else { format!(r#" draw:chain-next-name="{}""#, esc(&shape.next)) }),
                    None => (format!("Text box {z}"), String::new()),
                };
                format!(r#"<draw:frame draw:name="{name}"{at}{turned} svg:width="{w}pt" svg:height="{h}pt" draw:z-index="{z}"><draw:text-box{next}>{text}</draw:text-box></draw:frame>"#)
            }
            "line" => {
                // A line has no frame: its ends say where it is.
                let at = self.placed(&place, &stroke, "");
                let at = at.split(" svg:").next().unwrap_or(&at).to_string();
                let (x, y) = if place.is_inline() { (0.0, 0.0) } else { (util::round2(place.x), util::round2(place.y)) };
                let (w, h) = (util::round2(shape.width.max(0.0)), util::round2(shape.height.max(0.0)));
                format!(r#"<draw:line draw:name="Line {z}"{at}{turned} svg:x1="{x}pt" svg:y1="{y}pt" svg:x2="{}pt" svg:y2="{}pt" draw:z-index="{z}">{text}</draw:line>"#, util::round2(x + w), util::round2(y + h))
            }
            kind => {
                let geometry = match kind {
                    "roundrect" => "round-rectangle",
                    "ellipse" => "ellipse",
                    "triangle" => "isosceles-triangle",
                    "diamond" => "diamond",
                    "arrow" => "right-arrow",
                    "star" => "star5",
                    "callout" => "round-rectangular-callout",
                    "hexagon" => "hexagon",
                    "heart" => "heart",
                    "cloud" => "cloud",
                    _ => "rectangle",
                };
                // The shape keeps its size (the ODF suite otherwise shrinks a shape with text to its text),
                // and a long text wraps in it, with no padding, as the DOCX layout wraps it (the ODF suite would
                // run it out of the shape on one line).
                let at = self.placed(&place, &format!(r#"{fill}{stroke} draw:textarea-vertical-align="middle" draw:auto-grow-height="false" draw:auto-grow-width="false" fo:wrap-option="wrap" fo:padding-top="0pt" fo:padding-bottom="0pt" fo:padding-left="0pt" fo:padding-right="0pt""#), "");
                format!(
                    r#"<draw:custom-shape draw:name="Shape {z}"{at}{turned} svg:width="{w}pt" svg:height="{h}pt" draw:z-index="{z}">{text}{}</draw:custom-shape>"#,
                    // The outline itself with the preset's name: some readers draw only the outline.
                    // (The shapes MyOmniDocs draws its own way go with its outline.)
                    crate::shapes::odf_geometry(kind)
                        .or_else(|| super::odf_shapes::geometry(geometry).map(String::from))
                        .unwrap_or_else(|| format!(r#"<draw:enhanced-geometry svg:viewBox="0 0 21600 21600" draw:type="{geometry}"/>"#))
                )
            }
        }
    }

    /// A table the text goes around: in a frame of its own, on its side of the text column.
    fn table_frame(&mut self, doc: &Document, t: &Table, table: &str) -> String {
        self.frames += 1;
        let place = Place::new("square", if t.align == "right" { "right" } else { "left" }, 0.0, 0.0, t.dist);
        let at = self.placed(&place, r#" draw:fill="none" fo:border="none" fo:padding="0pt""#, "Frame");
        format!(
            r#"<draw:frame draw:name="Table frame {}"{at} svg:width="{}pt" draw:z-index="{}"><draw:text-box fo:min-height="12pt">{table}</draw:text-box></draw:frame>"#,
            self.frames,
            util::round2(table_width(doc, t)),
            self.frames
        )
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
        self.table_styles.push(format!(r#"<style:style style:name="{name}" style:family="table"><style:table-properties style:width="{}pt" table:align="{align}"{}/></style:style>"#, util::round2(total), odfx::table_props(&t.x)));
        for (c, w) in widths.iter().enumerate() {
            self.table_styles.push(format!(r#"<style:style style:name="{name}.C{c}" style:family="table-column"><style:table-column-properties style:column-width="{}pt"/></style:style>"#, util::round2(*w)));
        }
        let border = match t.borders.as_str() {
            "none" => "none",
            _ => "0.5pt solid #808080",
        };
        out.push_str(&format!(r#"<table:table table:name="{name}" table:style-name="{name}"{}>"#, if t.style.is_empty() { String::new() } else { format!(r#" table:template-name="{}""#, esc(&t.style)) }));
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
            if t.x.keep_rows || row.height > 0.0 {
                let height = if row.height > 0.0 { format!(r#" style:min-row-height="{}pt""#, util::round2(row.height)) } else { String::new() };
                self.table_styles.push(format!(r#"<style:style style:name="{name}.R{row_index}" style:family="table-row"><style:table-row-properties{height} fo:keep-together="{}"/></style:style>"#, if t.x.keep_rows { "always" } else { "auto" }));
                out.push_str(&format!(r#"<table:table-row table:style-name="{name}.R{row_index}">"#));
            } else {
                out.push_str("<table:table-row>");
            }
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
                let lines = if cell.borders.iter().all(String::is_empty) {
                    format!(r#" fo:border="{border}""#)
                } else {
                    ["top", "right", "bottom", "left"]
                        .iter()
                        .enumerate()
                        .map(|(i, side)| format!(r#" fo:border-{side}="{}""#, cell.borders.get(i).filter(|b| !b.is_empty()).map_or(border, |b| b.as_str())))
                        .collect()
                };
                let background = if cell.shading.is_empty() { String::new() } else { format!(r#" fo:background-color="{}""#, cell.shading) };
                let valign = match cell.valign.as_str() {
                    "middle" | "center" => r#" style:vertical-align="middle""#,
                    "bottom" => r#" style:vertical-align="bottom""#,
                    _ => "",
                };
                // (A pattern is a picture behind the cell there; it says itself what it is.)
                let tile = crate::tablefx::shade_tile(&cell.x.pattern, if cell.x.pattern_color.is_empty() { "#808080" } else { &cell.x.pattern_color }, &cell.shading)
                    .and_then(|png| self.picture(&util::data_url(&png, "a.png")))
                    .map(|href| format!(r#"<style:background-image xlink:href="Pictures/{href}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad" style:repeat="repeat"/>"#))
                    .unwrap_or_default();
                self.table_styles.push(format!(r#"<style:style style:name="{style}" style:family="table-cell"><style:table-cell-properties{}{lines}{background}{valign}>{tile}</style:table-cell-properties></style:style>"#, odfx::cell_props(&cell.x, &t.x)));
                let span = cell.colspan.max(1).min((columns - column) as u32);
                let value = crate::tablecalc::odf_attrs(cell, (row_index, column), (t.rows.len(), columns)).unwrap_or_else(|| r#" office:value-type="string""#.into());
                let mut attrs = format!(r#" table:style-name="{style}"{value}"#);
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
                self.in_cell += 1;
                self.blocks(doc, &mut inner, &cell.blocks);
                self.in_cell -= 1;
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

/// The start of a content control: the ODF suite's own element, the control itself riding along.
fn control_open(c: &Control) -> String {
    let mut a = String::new();
    if c.empty {
        a.push_str(r#" loext:showing-place-holder="true""#);
    }
    for (name, value) in [("alias", &c.title), ("tag", &c.tag)] {
        if !value.is_empty() {
            a.push_str(&format!(r#" loext:{name}="{}""#, esc(value)));
        }
    }
    let lock = match (c.lock_delete, c.lock_edit) {
        (true, true) => "sdtContentLocked",
        (true, false) => "sdtLocked",
        (false, true) => "contentLocked",
        _ => "",
    };
    if !lock.is_empty() {
        a.push_str(&format!(r#" loext:lock="{lock}""#));
    }
    let mut items = String::new();
    match c.kind.as_str() {
        "checkbox" => a.push_str(&format!(r#" loext:checkbox="true" loext:checked="{}" loext:checked-state="☒" loext:unchecked-state="☐""#, c.checked)),
        "dropdown" | "combo" => {
            a.push_str(if c.kind == "combo" { r#" loext:combobox="true""# } else { r#" loext:dropdown="true""# });
            for i in &c.items {
                items.push_str(&format!(r#"<loext:list-item loext:display-text="{0}" loext:value="{0}"/>"#, esc(i)));
            }
        }
        "date" => a.push_str(&format!(r#" loext:date="true" loext:date-format="{}" loext:date-rfc-language-tag="ko-KR""#, esc(if c.format.is_empty() { "yyyy-MM-dd" } else { &c.format }))),
        "text" => a.push_str(r#" loext:plain-text="true""#),
        _ => {}
    }
    format!(r#"<loext:content-control{a} omd:control="{}">{items}"#, esc(&serde_json::to_string(c).unwrap_or_default()))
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
/// Ours: the name of a move (OpenDocument keeps a move as a deletion and an insertion).
fn moved_attr(change: &Change) -> String {
    if change.moved.is_empty() { String::new() } else { format!(r#" omd:move="{}""#, esc(&change.moved)) }
}

fn change_date(date: &str) -> String {
    let d = if date.is_empty() { "2024-01-01T00:00:00" } else { date };
    d.trim_end_matches('Z').to_string()
}

/// A table's width (pt): its columns, or the text column shared out.
fn table_width(doc: &Document, t: &Table) -> f32 {
    let columns = t.rows.iter().map(|r| r.cells.iter().map(|c| c.colspan.max(1) as usize).sum::<usize>()).max().unwrap_or(1).max(1);
    let text_width = util::mm_to_pt(doc.page.width - doc.page.margin_left - doc.page.margin_right);
    (0..columns).map(|c| t.widths.get(c).copied().filter(|w| *w > 0.0).unwrap_or(text_width / columns as f32)).sum()
}

