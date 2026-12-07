//! Word (.docx / .dotx): WordprocessingML that Word, LibreOffice, Pages and Google Docs open.

use super::{headings, ListCounter};
use crate::model::*;
use crate::util::{self, xml_escape as esc, ZipOut};
use std::collections::HashMap;

const NS: &str = r#"xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:w10="urn:schemas-microsoft-com:office:word" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" mc:Ignorable="w14 wp14""#;

/// One part being written (document, header, footnotes…): its relationships.
#[derive(Default)]
struct Part {
    rels: Vec<(String, String, String, bool)>,
}

impl Part {
    fn rel(&mut self, kind: &str, target: &str, external: bool) -> String {
        if let Some((id, ..)) = self.rels.iter().find(|(_, k, t, _)| k == kind && t == target) {
            return id.clone();
        }
        let id = format!("rId{}", self.rels.len() + 100);
        self.rels.push((id.clone(), kind.to_string(), target.to_string(), external));
        id
    }

    fn xml(&self, base: &[(&str, &str, &str)]) -> String {
        let mut out = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#);
        for (id, kind, target) in base {
            out.push_str(&format!(r#"<Relationship Id="{id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{kind}" Target="{target}"/>"#));
        }
        for (id, kind, target, external) in &self.rels {
            out.push_str(&format!(
                r#"<Relationship Id="{id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{kind}" Target="{}"{}/>"#,
                esc(target),
                if *external { r#" TargetMode="External""# } else { "" }
            ));
        }
        out.push_str("</Relationships>");
        out
    }
}

struct Writer<'a> {
    doc: &'a Document,
    media: Vec<(String, Vec<u8>)>,
    media_by_src: HashMap<String, String>,
    numbering: Vec<NumDef>,
    footnote_ids: HashMap<String, u32>,
    endnote_ids: HashMap<String, u32>,
    comment_ids: HashMap<String, u32>,
    change_id: u32,
    drawing_id: u32,
    bookmark_id: u32,
    paragraph_index: usize,
    /// Comments that are open (started, not yet ended) in the current part.
    open_comment: Option<String>,
}

/// A list instance: its levels' formats.
struct NumDef {
    levels: Vec<(bool, String)>,
    start: u32,
}

pub fn write(doc: &Document, template: bool) -> util::Result<Vec<u8>> {
    let mut w = Writer {
        doc,
        media: Vec::new(),
        media_by_src: HashMap::new(),
        numbering: Vec::new(),
        footnote_ids: HashMap::new(),
        endnote_ids: HashMap::new(),
        comment_ids: HashMap::new(),
        change_id: 1,
        drawing_id: 1,
        bookmark_id: 100_000,
        paragraph_index: 0,
        open_comment: None,
    };
    for (index, note) in doc.footnotes.iter().enumerate() {
        w.footnote_ids.insert(note.id.clone(), index as u32 + 1);
    }
    for (index, note) in doc.endnotes.iter().enumerate() {
        w.endnote_ids.insert(note.id.clone(), index as u32 + 1);
    }
    for (index, comment) in doc.comments.iter().enumerate() {
        w.comment_ids.insert(comment.id.clone(), index as u32);
    }

    let mut zip = ZipOut::new();
    let mut main = Part::default();
    // Body.
    let mut body = String::new();
    w.blocks(&mut body, &mut main, &doc.blocks);
    w.close_comment(&mut body);
    // Headers and footers.
    let mut extra_parts: Vec<(String, String, Part)> = Vec::new();
    let mut references = String::new();
    for (blocks, kind, which, name) in [
        (&doc.header, "header", "default", "header1.xml"),
        (&doc.footer, "footer", "default", "footer1.xml"),
        (&doc.first_header, "header", "first", "header2.xml"),
        (&doc.first_footer, "footer", "first", "footer2.xml"),
        (&doc.even_header, "header", "even", "header3.xml"),
        (&doc.even_footer, "footer", "even", "footer3.xml"),
    ] {
        if which == "even" && !doc.different_odd_even {
            continue;
        }
        let needed = !blocks.is_empty() || (which == "first" && doc.different_first) || which == "even" || (which == "default" && kind == "header" && !doc.look.watermark.is_empty());
        if !needed {
            continue;
        }
        let mut part = Part::default();
        let mut xml = String::new();
        if kind == "header" && !doc.look.watermark.is_empty() {
            xml.push_str(&watermark(&doc.look.watermark));
        }
        w.blocks(&mut xml, &mut part, blocks);
        w.close_comment(&mut xml);
        if !xml.contains("<w:p>") && !xml.contains("<w:p ") {
            xml.push_str("<w:p/>");
        }
        let root = if kind == "header" { "hdr" } else { "ftr" };
        let content = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:{root} {NS}>{xml}</w:{root}>"#);
        let id = main.rel(kind, name, false);
        references.push_str(&format!(r#"<w:{kind}Reference w:type="{which}" r:id="{id}"/>"#));
        extra_parts.push((name.to_string(), content, part));
    }
    body.push_str(&section_xml(&doc.page, doc, &references, true));
    let background = if doc.look.page_color.is_empty() { String::new() } else { format!(r#"<w:background w:color="{}"/>"#, util::ooxml_color(&doc.look.page_color)) };
    let document = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {NS}>{background}<w:body>{body}</w:body></w:document>"#);

    // Notes.
    let footnotes = w.notes_xml("footnote", &doc.footnotes, &mut main);
    let endnotes = w.notes_xml("endnote", &doc.endnotes, &mut main);
    let comments = w.comments_xml();

    zip.add_text("[Content_Types].xml", &content_types(&w, &extra_parts, template))?;
    zip.add_text("_rels/.rels", r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>"#)?;
    zip.add_text("docProps/core.xml", &core_xml(doc))?;
    zip.add_text("docProps/app.xml", r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>MyDocs</Application><DocSecurity>0</DocSecurity></Properties>"#)?;
    zip.add_text("word/document.xml", &document)?;
    zip.add_text("word/styles.xml", &styles_xml(doc))?;
    zip.add_text("word/settings.xml", &settings_xml(doc, footnotes.is_some(), endnotes.is_some()))?;
    zip.add_text("word/numbering.xml", &w.numbering_xml())?;
    let mut base = vec![("rId1", "styles", "styles.xml"), ("rId2", "settings", "settings.xml"), ("rId3", "numbering", "numbering.xml")];
    if footnotes.is_some() {
        base.push(("rId4", "footnotes", "footnotes.xml"));
    }
    if endnotes.is_some() {
        base.push(("rId5", "endnotes", "endnotes.xml"));
    }
    if comments.is_some() {
        base.push(("rId6", "comments", "comments.xml"));
    }
    if let Some(xml) = &footnotes {
        zip.add_text("word/footnotes.xml", xml)?;
    }
    if let Some(xml) = &endnotes {
        zip.add_text("word/endnotes.xml", xml)?;
    }
    if let Some(xml) = &comments {
        zip.add_text("word/comments.xml", xml)?;
    }
    for (name, content, part) in &extra_parts {
        zip.add_text(&format!("word/{name}"), content)?;
        if !part.rels.is_empty() {
            zip.add_text(&format!("word/_rels/{name}.rels"), &part.xml(&[]))?;
        }
    }
    zip.add_text("word/_rels/document.xml.rels", &main.xml(&base))?;
    for (name, bytes) in &w.media {
        zip.add(&format!("word/media/{name}"), bytes, false)?;
    }
    zip.finish()
}

fn content_types(w: &Writer, parts: &[(String, String, Part)], template: bool) -> String {
    let main = if template { "template.main" } else { "document.main" };
    let mut out = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>"#);
    let mut extensions: Vec<&str> = w.media.iter().filter_map(|(name, _)| name.rsplit('.').next()).collect();
    extensions.sort_unstable();
    extensions.dedup();
    for ext in extensions {
        let mime = match ext {
            "jpeg" | "jpg" => "image/jpeg",
            "svg" => "image/svg+xml",
            "wmf" => "image/x-wmf",
            "emf" => "image/x-emf",
            other => return_mime(other),
        };
        out.push_str(&format!(r#"<Default Extension="{ext}" ContentType="{mime}"/>"#));
    }
    out.push_str(&format!(r#"<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.{main}+xml"/>"#));
    for (part, kind) in [("styles", "styles"), ("settings", "settings"), ("numbering", "numbering")] {
        out.push_str(&format!(r#"<Override PartName="/word/{part}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.{kind}+xml"/>"#));
    }
    if !w.doc.footnotes.is_empty() {
        out.push_str(r#"<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>"#);
    }
    if !w.doc.endnotes.is_empty() {
        out.push_str(r#"<Override PartName="/word/endnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml"/>"#);
    }
    if !w.doc.comments.is_empty() {
        out.push_str(r#"<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>"#);
    }
    for (name, _, _) in parts {
        let kind = if name.starts_with("header") { "header" } else { "footer" };
        out.push_str(&format!(r#"<Override PartName="/word/{name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.{kind}+xml"/>"#));
    }
    out.push_str(r#"<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>"#);
    out
}

fn return_mime(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "webp" => "image/webp",
        "tiff" => "image/tiff",
        _ => "application/octet-stream",
    }
}

fn core_xml(doc: &Document) -> String {
    let m = &doc.meta;
    let date = |value: &str| if value.is_empty() { String::new() } else { format!(r#"<dcterms:created xsi:type="dcterms:W3CDTF">{}</dcterms:created>"#, esc(value)) };
    let modified = if m.modified.is_empty() { String::new() } else { format!(r#"<dcterms:modified xsi:type="dcterms:W3CDTF">{}</dcterms:modified>"#, esc(&m.modified)) };
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>{}</dc:title><dc:subject>{}</dc:subject><dc:creator>{}</dc:creator><cp:keywords>{}</cp:keywords><dc:description>{}</dc:description>{}{}{}</cp:coreProperties>"#,
        esc(&m.title),
        esc(&m.subject),
        esc(&m.author),
        esc(&m.keywords),
        esc(&m.description),
        if m.language.is_empty() { String::new() } else { format!("<dc:language>{}</dc:language>", esc(&m.language)) },
        date(&m.created),
        modified
    )
}

fn settings_xml(doc: &Document, footnotes: bool, endnotes: bool) -> String {
    // The separator notes are named only when their part exists: Word calls the file damaged otherwise.
    let footnote_pr = if footnotes { r#"<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>"# } else { "" };
    let endnote_pr = if endnotes { r#"<w:endnotePr><w:endnote w:id="-1"/><w:endnote w:id="0"/></w:endnotePr>"# } else { "" };
    // In the order of Word's schema (it refuses settings out of order).
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:zoom w:percent="100"/>{}<w:defaultTabStop w:val="720"/>{}{}<w:characterSpacingControl w:val="doNotCompress"/>{footnote_pr}{endnote_pr}<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>"#,
        if doc.look.page_color.is_empty() { "" } else { "<w:displayBackgroundShape/>" },
        if doc.look.hyphenate { "<w:autoHyphenation/>" } else { "" },
        if doc.different_odd_even { "<w:evenAndOddHeaders/>" } else { "" },
    )
}

fn styles_xml(doc: &Document) -> String {
    let font = if doc.look.font.is_empty() { "Malgun Gothic" } else { doc.look.font.as_str() };
    let size = if doc.look.font_size > 0.0 { (doc.look.font_size * 2.0).round() as i32 } else { 22 };
    let heading = |level: u8, size: i32, color: &str, extra: &str| {
        format!(
            r#"<w:style w:type="paragraph" w:styleId="Heading{level}"><w:name w:val="heading {level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="{}" w:after="80"/><w:outlineLvl w:val="{}"/></w:pPr><w:rPr>{extra}<w:color w:val="{color}"/><w:sz w:val="{size}"/><w:szCs w:val="{size}"/></w:rPr></w:style>"#,
            if level <= 2 { 360 } else { 160 },
            level - 1
        )
    };
    let mut out = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="{f}" w:eastAsia="{f}" w:hAnsi="{f}" w:cs="{f}"/><w:sz w:val="{size}"/><w:szCs w:val="{size}"/><w:lang w:val="en-US" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>"#,
        f = esc(font)
    );
    out.push_str(r#"<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>"#);
    out.push_str(r#"<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>"#);
    out.push_str(r#"<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>"#);
    out.push_str(r#"<w:style w:type="numbering" w:default="1" w:styleId="NoList"><w:name w:val="No List"/><w:semiHidden/></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="80" w:line="240" w:lineRule="auto"/><w:contextualSpacing/></w:pPr><w:rPr><w:spacing w:val="-10"/><w:kern w:val="28"/><w:sz w:val="56"/><w:szCs w:val="56"/></w:rPr></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:color w:val="595959"/><w:spacing w:val="15"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>"#);
    out.push_str(&heading(1, 40, "1F3864", ""));
    out.push_str(&heading(2, 32, "2F5496", ""));
    out.push_str(&heading(3, 28, "1F3864", ""));
    out.push_str(&heading(4, 24, "2F5496", "<w:i/><w:iCs/>"));
    out.push_str(&heading(5, 22, "2F5496", ""));
    out.push_str(&heading(6, 22, "595959", ""));
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="200" w:after="160"/><w:ind w:left="864" w:right="864"/><w:jc w:val="center"/></w:pPr><w:rPr><w:i/><w:iCs/><w:color w:val="404040"/></w:rPr></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="IntenseQuote"><w:name w:val="Intense Quote"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="10" w:color="2F5496"/><w:bottom w:val="single" w:sz="4" w:space="10" w:color="2F5496"/></w:pBdr><w:spacing w:before="360" w:after="360"/><w:ind w:left="864" w:right="864"/><w:jc w:val="center"/></w:pPr><w:rPr><w:i/><w:iCs/><w:color w:val="2F5496"/></w:rPr></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F4F4F4"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="D2Coding"/><w:sz w:val="20"/></w:rPr></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="200" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:i/><w:iCs/><w:color w:val="44546A"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="NoSpacing"><w:name w:val="No Spacing"/><w:qFormat/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="720"/><w:contextualSpacing/></w:pPr></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>"#);
    out.push_str(r#"<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="EndnoteText"><w:name w:val="endnote text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>"#);
    out.push_str(r#"<w:style w:type="character" w:styleId="EndnoteReference"><w:name w:val="endnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>"#);
    out.push_str(r#"<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/><w:pPr><w:tabs><w:tab w:val="center" w:pos="4513"/><w:tab w:val="right" w:pos="9026"/></w:tabs><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/><w:pPr><w:tabs><w:tab w:val="center" w:pos="4513"/><w:tab w:val="right" w:pos="9026"/></w:tabs><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="TOCHeading"><w:name w:val="TOC Heading"/><w:basedOn w:val="Heading1"/><w:next w:val="Normal"/><w:qFormat/></w:style>"#);
    for level in 1..=6 {
        out.push_str(&format!(r#"<w:style w:type="paragraph" w:styleId="TOC{level}"><w:name w:val="toc {level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9016"/></w:tabs><w:spacing w:after="100"/><w:ind w:left="{}"/></w:pPr></w:style>"#, (level - 1) * 220));
    }
    out.push_str(r#"<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr></w:style>"#);
    out.push_str("</w:styles>");
    out
}

fn style_id(style: &str) -> Option<&'static str> {
    Some(match style {
        "h1" => "Heading1",
        "h2" => "Heading2",
        "h3" => "Heading3",
        "h4" => "Heading4",
        "h5" => "Heading5",
        "h6" => "Heading6",
        "title" => "Title",
        "subtitle" => "Subtitle",
        "quote" => "Quote",
        "intense" => "IntenseQuote",
        "code" => "Code",
        "caption" => "Caption",
        "nospacing" => "NoSpacing",
        _ => return None,
    })
}

fn section_xml(page: &PageSetup, doc: &Document, references: &str, last: bool) -> String {
    let twips = util::mm_to_twips;
    let orient = if page.landscape() { r#" w:orient="landscape""# } else { "" };
    let mut out = String::from("<w:sectPr>");
    out.push_str(references);
    if !last {
        out.push_str(r#"<w:type w:val="nextPage"/>"#);
    }
    out.push_str(&format!(r#"<w:pgSz w:w="{}" w:h="{}"{orient}/>"#, twips(page.width), twips(page.height)));
    out.push_str(&format!(
        r#"<w:pgMar w:top="{}" w:right="{}" w:bottom="{}" w:left="{}" w:header="{}" w:footer="{}" w:gutter="0"/>"#,
        twips(page.margin_top),
        twips(page.margin_right),
        twips(page.margin_bottom),
        twips(page.margin_left),
        twips(page.header_distance),
        twips(page.footer_distance)
    ));
    if last && !doc.look.page_border.is_empty() {
        let (size, color) = border_parts(&doc.look.page_border);
        let side = |name: &str| format!(r#"<w:{name} w:val="single" w:sz="{size}" w:space="24" w:color="{color}"/>"#);
        out.push_str(&format!(r#"<w:pgBorders w:offsetFrom="page">{}{}{}{}</w:pgBorders>"#, side("top"), side("left"), side("bottom"), side("right")));
    }
    if last && doc.look.line_numbers {
        out.push_str(r#"<w:lnNumType w:countBy="1" w:restart="newPage"/>"#);
    }
    if page.start_number > 1 {
        out.push_str(&format!(r#"<w:pgNumType w:start="{}"/>"#, page.start_number));
    }
    out.push_str(&format!(r#"<w:cols w:num="{}" w:space="{}"/>"#, page.columns.max(1), twips(page.column_gap)));
    if last && doc.different_first {
        out.push_str("<w:titlePg/>");
    }
    out.push_str(r#"<w:docGrid w:linePitch="360"/></w:sectPr>"#);
    out
}

/// "1.5pt solid #ff0000" → (eighths of a point, RRGGBB)
fn border_parts(css: &str) -> (u32, String) {
    let mut size = 4;
    let mut color = "000000".to_string();
    for part in css.split_whitespace() {
        if let Some(pt) = util::parse_length(part) {
            size = ((pt * 8.0).round() as u32).clamp(2, 96);
        } else {
            let c = util::normalize_color(part);
            if !c.is_empty() {
                color = util::ooxml_color(&c);
            }
        }
    }
    (size, color)
}

fn watermark(text: &str) -> String {
    format!(
        r##"<w:p><w:pPr><w:pStyle w:val="Header"/></w:pPr><w:r><w:pict><v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e"><v:path textpathok="t" o:connecttype="custom"/><v:textpath on="t" fitshape="t"/></v:shapetype><v:shape id="MyDocsWatermark" o:spid="_x0000_s2049" type="#_x0000_t136" style="position:absolute;margin-left:0;margin-top:0;width:468pt;height:117pt;rotation:315;z-index:-251657216;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin" o:allowincell="f" fillcolor="silver" stroked="f"><v:fill opacity=".5"/><v:textpath style="font-family:&quot;Malgun Gothic&quot;;font-size:1pt" string="{}"/></v:shape></w:pict></w:r></w:p>"##,
        esc(text)
    )
}

impl Writer<'_> {
    fn blocks(&mut self, out: &mut String, part: &mut Part, blocks: &[Block]) {
        let mut counter = ListCounter::default();
        let mut num_id = 0usize;
        let mut previous_list = false;
        for block in blocks {
            match block {
                Block::Paragraph(p) => {
                    let number = counter.next(p.list.as_ref());
                    if let Some(list) = &p.list {
                        // A new list (after other text, or a list of another kind at level 0) gets its own numbering.
                        let restart = !previous_list || (list.level == 0 && number == list.start.max(1));
                        if restart || num_id == 0 {
                            self.numbering.push(NumDef { levels: Vec::new(), start: list.start.max(1) });
                            num_id = self.numbering.len();
                        }
                        let def = &mut self.numbering[num_id - 1];
                        let level = usize::from(list.level);
                        if def.levels.len() <= level {
                            def.levels.resize(level + 1, (false, String::new()));
                        }
                        if def.levels[level].1.is_empty() {
                            def.levels[level] = (list.ordered, list.format.clone());
                        }
                        previous_list = true;
                    } else {
                        previous_list = false;
                    }
                    self.paragraph(out, part, p, if p.list.is_some() { num_id } else { 0 });
                }
                Block::Table(t) => {
                    counter.next(None);
                    previous_list = false;
                    self.table(out, part, t);
                }
                Block::PageBreak => {
                    counter.next(None);
                    previous_list = false;
                    out.push_str(r#"<w:p><w:r><w:br w:type="page"/></w:r></w:p>"#);
                }
                Block::SectionBreak { page } => {
                    counter.next(None);
                    previous_list = false;
                    out.push_str(&format!("<w:p><w:pPr>{}</w:pPr></w:p>", section_xml(page, self.doc, "", false)));
                }
                Block::Rule => {
                    counter.next(None);
                    previous_list = false;
                    out.push_str(r#"<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr></w:pPr></w:p>"#);
                }
                Block::Toc { levels } => {
                    counter.next(None);
                    previous_list = false;
                    self.toc(out, *levels);
                }
            }
        }
    }

    fn toc(&mut self, out: &mut String, levels: u8) {
        let entries = headings(self.doc, levels);
        out.push_str(r#"<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent>"#);
        let instr = format!(r#"TOC \o "1-{levels}" \h \z \u"#);
        if entries.is_empty() {
            out.push_str(&format!(r#"<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> {} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t> </w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>"#, esc(&instr)));
        }
        let count = entries.len();
        for (index, (level, text, id)) in entries.into_iter().enumerate() {
            out.push_str(&format!(r#"<w:p><w:pPr><w:pStyle w:val="TOC{level}"/></w:pPr>"#));
            if index == 0 {
                out.push_str(&format!(r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> {} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>"#, esc(&instr)));
            }
            out.push_str(&format!(r#"<w:hyperlink w:anchor="{}" w:history="1"><w:r><w:t xml:space="preserve">{}</w:t></w:r></w:hyperlink>"#, esc(&bookmark_name(&id)), esc(&text)));
            if index + 1 == count {
                out.push_str(r#"<w:r><w:fldChar w:fldCharType="end"/></w:r>"#);
            }
            out.push_str("</w:p>");
        }
        out.push_str("</w:sdtContent></w:sdt>");
    }

    fn paragraph(&mut self, out: &mut String, part: &mut Part, p: &Paragraph, num_id: usize) {
        // A drop cap is written as Word writes it: the letter in a framed paragraph of its own, then the rest.
        if p.drop_cap > 0 {
            if let Some(Inline::Text(first)) = p.inlines.first() {
                if let Some(letter) = first.text.chars().next() {
                    let base = if self.doc.look.font_size > 0.0 { self.doc.look.font_size } else { 11.0 };
                    let lines = p.drop_cap.clamp(2, 10) as f32;
                    let size = (base * lines * 1.15 * 2.0).round() as i32;
                    let font = if first.marks.font.is_empty() { String::new() } else { format!(r#"<w:rFonts w:ascii="{0}" w:hAnsi="{0}" w:eastAsia="{0}"/>"#, esc(&first.marks.font)) };
                    out.push_str(&format!(
                        r#"<w:p><w:pPr><w:keepNext/><w:framePr w:dropCap="drop" w:lines="{}" w:wrap="around" w:vAnchor="text" w:hAnchor="text"/><w:spacing w:after="0" w:line="{}" w:lineRule="exact"/><w:textAlignment w:val="baseline"/></w:pPr><w:r><w:rPr>{font}<w:position w:val="-4"/><w:sz w:val="{size}"/><w:szCs w:val="{size}"/></w:rPr><w:t>{}</w:t></w:r></w:p>"#,
                        p.drop_cap.clamp(2, 10),
                        (size as f32 * 10.0 * 0.9) as i32,
                        esc(&letter.to_string())
                    ));
                    let mut rest = p.clone();
                    rest.drop_cap = 0;
                    if let Some(Inline::Text(run)) = rest.inlines.first_mut() {
                        run.text = run.text.chars().skip(1).collect();
                    }
                    return self.paragraph(out, part, &rest, num_id);
                }
            }
        }
        let index = self.paragraph_index;
        self.paragraph_index += 1;
        out.push_str("<w:p>");
        let mut ppr = String::new();
        if let Some(id) = style_id(&p.style) {
            ppr.push_str(&format!(r#"<w:pStyle w:val="{id}"/>"#));
        } else if p.list.is_some() {
            ppr.push_str(r#"<w:pStyle w:val="ListParagraph"/>"#);
        }
        if p.keep_with_next {
            ppr.push_str("<w:keepNext/>");
        }
        if p.keep_lines {
            ppr.push_str("<w:keepLines/>");
        }
        if p.page_break_before {
            ppr.push_str("<w:pageBreakBefore/>");
        }
        if let Some(list) = &p.list {
            ppr.push_str(&format!(r#"<w:numPr><w:ilvl w:val="{}"/><w:numId w:val="{num_id}"/></w:numPr>"#, list.level));
        }
        if !p.border.is_empty() {
            let (size, color) = border_parts(&p.border);
            let side = |name: &str| format!(r#"<w:{name} w:val="single" w:sz="{size}" w:space="4" w:color="{color}"/>"#);
            ppr.push_str(&format!("<w:pBdr>{}{}{}{}</w:pBdr>", side("top"), side("left"), side("bottom"), side("right")));
        }
        if !p.shading.is_empty() {
            ppr.push_str(&format!(r#"<w:shd w:val="clear" w:color="auto" w:fill="{}"/>"#, util::ooxml_color(&p.shading)));
        }
        if p.rtl {
            ppr.push_str("<w:bidi/>");
        }
        if p.space_before.is_some() || p.space_after.is_some() || p.line_height.is_some() {
            let mut spacing = String::from("<w:spacing");
            if let Some(v) = p.space_before {
                spacing.push_str(&format!(r#" w:before="{}""#, util::pt_to_twips(v)));
            }
            if let Some(v) = p.space_after {
                spacing.push_str(&format!(r#" w:after="{}""#, util::pt_to_twips(v)));
            }
            if let Some(v) = p.line_height {
                spacing.push_str(&format!(r#" w:line="{}" w:lineRule="auto""#, (v * 240.0).round() as i64));
            }
            spacing.push_str("/>");
            ppr.push_str(&spacing);
        }
        if p.indent_left != 0.0 || p.indent_right != 0.0 || p.indent_first != 0.0 {
            let mut ind = String::from("<w:ind");
            if p.indent_left != 0.0 {
                ind.push_str(&format!(r#" w:left="{}""#, util::pt_to_twips(p.indent_left)));
            }
            if p.indent_right != 0.0 {
                ind.push_str(&format!(r#" w:right="{}""#, util::pt_to_twips(p.indent_right)));
            }
            if p.indent_first > 0.0 {
                ind.push_str(&format!(r#" w:firstLine="{}""#, util::pt_to_twips(p.indent_first)));
            } else if p.indent_first < 0.0 {
                ind.push_str(&format!(r#" w:hanging="{}""#, util::pt_to_twips(-p.indent_first)));
            }
            ind.push_str("/>");
            ppr.push_str(&ind);
        }
        if !p.align.is_empty() {
            let jc = match p.align.as_str() {
                "center" => "center",
                "right" => "right",
                "justify" => "both",
                _ => "left",
            };
            ppr.push_str(&format!(r#"<w:jc w:val="{jc}"/>"#));
        }
        if !ppr.is_empty() {
            out.push_str(&format!("<w:pPr>{ppr}</w:pPr>"));
        }
        let bookmark = if p.heading_level().is_some() || !p.bookmark.is_empty() { Some(bookmark_name(&super::heading_id(p, index))) } else { None };
        if let Some(name) = &bookmark {
            out.push_str(&format!(r#"<w:bookmarkStart w:id="{}" w:name="{}"/>"#, self.bookmark_id, esc(name)));
        }
        if let Some(checked) = p.list.as_ref().and_then(|l| l.checked) {
            out.push_str(&format!(r#"<w:r><w:t xml:space="preserve">{} </w:t></w:r>"#, if checked { "☑" } else { "☐" }));
        }
        self.inlines(out, part, &p.inlines);
        if let Some(_name) = &bookmark {
            out.push_str(&format!(r#"<w:bookmarkEnd w:id="{}"/>"#, self.bookmark_id));
            self.bookmark_id += 1;
        }
        out.push_str("</w:p>");
    }

    fn close_comment(&mut self, out: &mut String) {
        if let Some(id) = self.open_comment.take() {
            if let Some(n) = self.comment_ids.get(&id) {
                out.push_str(&format!(r#"<w:commentRangeEnd w:id="{n}"/><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="{n}"/></w:r>"#));
            }
        }
    }

    fn inlines(&mut self, out: &mut String, part: &mut Part, list: &[Inline]) {
        for inline in list {
            let comment = match inline {
                Inline::Text(run) => run.marks.comment.clone(),
                _ => String::new(),
            };
            if self.open_comment.as_deref().unwrap_or("") != comment {
                self.close_comment(out);
                if !comment.is_empty() {
                    if let Some(n) = self.comment_ids.get(&comment) {
                        out.push_str(&format!(r#"<w:commentRangeStart w:id="{n}"/>"#));
                        self.open_comment = Some(comment.clone());
                    }
                }
            }
            match inline {
                Inline::Text(run) => self.run(out, part, run),
                Inline::Image(image) => {
                    let xml = self.image(part, image);
                    out.push_str(&format!("<w:r>{xml}</w:r>"));
                }
                Inline::Break => out.push_str("<w:r><w:br/></w:r>"),
                Inline::Tab => out.push_str("<w:r><w:tab/></w:r>"),
                Inline::Note { id, endnote } => {
                    let (map, tag, style) = if *endnote { (&self.endnote_ids, "endnoteReference", "EndnoteReference") } else { (&self.footnote_ids, "footnoteReference", "FootnoteReference") };
                    if let Some(n) = map.get(id) {
                        out.push_str(&format!(r#"<w:r><w:rPr><w:rStyle w:val="{style}"/></w:rPr><w:{tag} w:id="{n}"/></w:r>"#));
                    }
                }
                Inline::Field { field } => {
                    let instr = match field.as_str() {
                        "page" => "PAGE",
                        "pages" => "NUMPAGES",
                        "date" => r#"DATE \@ "yyyy-MM-dd""#,
                        "time" => r#"TIME \@ "HH:mm""#,
                        "title" => "TITLE",
                        "author" => "AUTHOR",
                        "filename" => "FILENAME",
                        _ => continue,
                    };
                    out.push_str(&format!(r#"<w:fldSimple w:instr=" {} "><w:r><w:t>{}</w:t></w:r></w:fldSimple>"#, esc(instr), esc(&super::field_text(self.doc, field))));
                }
                Inline::Equation { tex } => {
                    // A real Word equation; the exact TeX rides along in a comment for reading back.
                    use base64::Engine;
                    let keep = base64::engine::general_purpose::STANDARD.encode(tex.as_bytes());
                    out.push_str(&format!(r#"<m:oMath><!--mydocs-tex:{keep}-->{}</m:oMath>"#, crate::math::to_omml(tex)));
                }
                Inline::Shape(shape) => {
                    let xml = self.shape(shape);
                    out.push_str(&format!("<w:r>{xml}</w:r>"));
                }
            }
        }
    }

    fn run(&mut self, out: &mut String, part: &mut Part, run: &TextRun) {
        let m = &run.marks;
        let mut rpr = String::new();
        if !m.link.is_empty() {
            rpr.push_str(r#"<w:rStyle w:val="Hyperlink"/>"#);
        }
        if !m.font.is_empty() {
            rpr.push_str(&format!(r#"<w:rFonts w:ascii="{f}" w:hAnsi="{f}" w:eastAsia="{f}" w:cs="{f}"/>"#, f = esc(&m.font)));
        } else if m.code {
            rpr.push_str(r#"<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="D2Coding" w:cs="Consolas"/>"#);
        }
        if m.bold {
            rpr.push_str("<w:b/><w:bCs/>");
        }
        if m.italic {
            rpr.push_str("<w:i/><w:iCs/>");
        }
        if m.caps {
            rpr.push_str("<w:caps/>");
        }
        if m.small_caps {
            rpr.push_str("<w:smallCaps/>");
        }
        if m.strike {
            rpr.push_str("<w:strike/>");
        }
        if !m.color.is_empty() {
            rpr.push_str(&format!(r#"<w:color w:val="{}"/>"#, util::ooxml_color(&m.color)));
        }
        if m.spacing != 0.0 {
            rpr.push_str(&format!(r#"<w:spacing w:val="{}"/>"#, util::pt_to_twips(m.spacing)));
        }
        if m.size > 0.0 {
            let half = (m.size * 2.0).round() as i64;
            rpr.push_str(&format!(r#"<w:sz w:val="{half}"/><w:szCs w:val="{half}"/>"#));
        }
        let named = if m.highlight.is_empty() { None } else { Some(util::nearest_highlight(&m.highlight)) };
        if let Some(name) = named {
            let exact = util::highlight_color(name) == m.highlight;
            if exact {
                rpr.push_str(&format!(r#"<w:highlight w:val="{name}"/>"#));
            }
        }
        if !m.underline.is_empty() {
            let val = match m.underline.as_str() {
                "double" => "double",
                "dotted" => "dotted",
                "dashed" => "dash",
                "wavy" => "wave",
                _ => "single",
            };
            rpr.push_str(&format!(r#"<w:u w:val="{val}"/>"#));
        }
        if let Some(name) = named {
            if util::highlight_color(name) != m.highlight {
                rpr.push_str(&format!(r#"<w:shd w:val="clear" w:color="auto" w:fill="{}"/>"#, util::ooxml_color(&m.highlight)));
            }
        }
        if m.sup {
            rpr.push_str(r#"<w:vertAlign w:val="superscript"/>"#);
        } else if m.sub {
            rpr.push_str(r#"<w:vertAlign w:val="subscript"/>"#);
        }
        let deleted = m.del.is_some();
        let mut xml = String::new();
        // Keep tabs and line breaks in the text as Word elements.
        let mut piece = String::new();
        let flush = |xml: &mut String, piece: &mut String| {
            if !piece.is_empty() {
                let tag = if deleted { "w:delText" } else { "w:t" };
                xml.push_str(&format!(r#"<{tag} xml:space="preserve">{}</{tag}>"#, esc(piece)));
                piece.clear();
            }
        };
        for c in run.text.chars() {
            match c {
                '\t' => {
                    flush(&mut xml, &mut piece);
                    xml.push_str("<w:tab/>");
                }
                '\n' => {
                    flush(&mut xml, &mut piece);
                    xml.push_str("<w:br/>");
                }
                _ => piece.push(c),
            }
        }
        flush(&mut xml, &mut piece);
        let mut r = format!("<w:r>{}{xml}</w:r>", if rpr.is_empty() { String::new() } else { format!("<w:rPr>{rpr}</w:rPr>") });
        if let Some(change) = &m.del {
            r = format!(r#"<w:del w:id="{}" w:author="{}" w:date="{}">{r}</w:del>"#, self.next_change(), esc(&change.author), esc(&date_or_now(&change.date)));
        }
        if let Some(change) = &m.ins {
            r = format!(r#"<w:ins w:id="{}" w:author="{}" w:date="{}">{r}</w:ins>"#, self.next_change(), esc(&change.author), esc(&date_or_now(&change.date)));
        }
        if !m.link.is_empty() {
            if let Some(anchor) = m.link.strip_prefix('#') {
                r = format!(r#"<w:hyperlink w:anchor="{}" w:history="1">{r}</w:hyperlink>"#, esc(&bookmark_name(anchor)));
            } else {
                let id = part.rel("hyperlink", &m.link, true);
                r = format!(r#"<w:hyperlink r:id="{id}" w:history="1">{r}</w:hyperlink>"#);
            }
        }
        out.push_str(&r);
    }

    fn next_change(&mut self) -> u32 {
        self.change_id += 1;
        self.change_id
    }

    fn media_name(&mut self, src: &str) -> Option<String> {
        if let Some(name) = self.media_by_src.get(src) {
            return Some(name.clone());
        }
        let (mime, bytes) = util::parse_data_url(src)?;
        let name = format!("image{}.{}", self.media.len() + 1, util::extension_of_mime(&mime));
        self.media.push((name.clone(), bytes));
        self.media_by_src.insert(src.to_string(), name.clone());
        Some(name)
    }

    fn image(&mut self, part: &mut Part, image: &Image) -> String {
        let Some(name) = self.media_name(&image.src) else {
            // Linked (not embedded) picture: an external relationship.
            if image.src.is_empty() {
                return String::new();
            }
            let id = part.rel("image", &image.src, true);
            return self.drawing(&format!(r#"<a:blip r:link="{id}"/>"#), image);
        };
        let id = part.rel("image", &format!("media/{name}"), false);
        let blip = format!(r#"<a:blip r:embed="{id}"/>"#);
        self.drawing(&blip, image)
    }

    fn drawing(&mut self, blip: &str, image: &Image) -> String {
        let (w, h) = image_extent(image);
        let id = self.drawing_id;
        self.drawing_id += 1;
        let graphic = format!(
            r#"<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="{id}" name="Picture {id}" descr="{alt}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill>{blip}<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{w}" cy="{h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>"#,
            alt = esc(&image.alt)
        );
        let doc_pr = format!(r#"<wp:docPr id="{id}" name="Picture {id}" descr="{}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>"#, esc(&image.alt));
        let (wrap, align) = image.placement();
        if wrap == "inline" {
            return format!(r#"<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{w}" cy="{h}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>{doc_pr}{graphic}</wp:inline></w:drawing>"#);
        }
        // Anchored: square or top-and-bottom pictures sit by their alignment in the column; behind and
        // in front of the text by their offset. The paragraph is the vertical reference.
        let dist = util::pt_to_emu(image.dist.max(0.0));
        let position_h = match wrap {
            "behind" | "front" => format!(r#"<wp:positionH relativeFrom="column"><wp:posOffset>{}</wp:posOffset></wp:positionH>"#, util::pt_to_emu(image.x)),
            _ => format!(r#"<wp:positionH relativeFrom="column"><wp:align>{}</wp:align></wp:positionH>"#, if align.is_empty() { "left" } else { align }),
        };
        let position_v = format!(r#"<wp:positionV relativeFrom="paragraph"><wp:posOffset>{}</wp:posOffset></wp:positionV>"#, util::pt_to_emu(image.y));
        let wrapping = match wrap {
            "square" => r#"<wp:wrapSquare wrapText="bothSides"/>"#,
            "topBottom" => "<wp:wrapTopAndBottom/>",
            _ => "<wp:wrapNone/>",
        };
        format!(
            r#"<w:drawing><wp:anchor distT="{dist}" distB="{dist}" distL="{dist}" distR="{dist}" simplePos="0" relativeHeight="{}" behindDoc="{}" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>{position_h}{position_v}<wp:extent cx="{w}" cy="{h}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>{wrapping}{doc_pr}{graphic}</wp:anchor></w:drawing>"#,
            251658240 + id,
            if wrap == "behind" { 1 } else { 0 }
        )
    }

    fn shape(&mut self, shape: &Shape) -> String {
        let id = self.drawing_id;
        self.drawing_id += 1;
        let w = util::pt_to_emu(shape.width.max(12.0));
        let h = util::pt_to_emu(shape.height.max(12.0));
        let prst = match shape.kind.as_str() {
            "textbox" | "rect" => "rect",
            "roundrect" => "roundRect",
            "ellipse" => "ellipse",
            "triangle" => "triangle",
            "diamond" => "diamond",
            "arrow" => "rightArrow",
            "star" => "star5",
            "callout" => "wedgeRoundRectCallout",
            "line" => "line",
            "hexagon" => "hexagon",
            "heart" => "heart",
            "cloud" => "cloud",
            other => other,
        };
        let fill = if shape.fill.is_empty() { "<a:noFill/>".to_string() } else { format!(r#"<a:solidFill><a:srgbClr val="{}"/></a:solidFill>"#, util::ooxml_color(&shape.fill)) };
        let line = if shape.stroke.is_empty() || shape.stroke_width <= 0.0 {
            "<a:ln><a:noFill/></a:ln>".to_string()
        } else {
            format!(r#"<a:ln w="{}"><a:solidFill><a:srgbClr val="{}"/></a:solidFill></a:ln>"#, util::pt_to_emu(shape.stroke_width), util::ooxml_color(&shape.stroke))
        };
        let text: String = shape.text.split('\n').map(|line| format!(r#"<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#, esc(line))).collect();
        format!(
            r#"<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{w}" cy="{h}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="{id}" name="Shape {id}"/><wp:cNvGraphicFramePr/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{w}" cy="{h}"/></a:xfrm><a:prstGeom prst="{prst}"><a:avLst/></a:prstGeom>{fill}{line}</wps:spPr><wps:txbx><w:txbxContent>{text}</w:txbxContent></wps:txbx><wps:bodyPr anchor="ctr"/></wps:wsp></a:graphicData></a:graphic></wp:inline></w:drawing>"#
        )
    }

    fn table(&mut self, out: &mut String, part: &mut Part, t: &Table) {
        let columns = t.rows.iter().map(|r| r.cells.iter().map(|c| c.colspan.max(1) as usize).sum::<usize>()).max().unwrap_or(1).max(t.widths.len()).max(1);
        let text_width = util::mm_to_pt(self.doc.page.width - self.doc.page.margin_left - self.doc.page.margin_right);
        let widths: Vec<f32> = (0..columns).map(|c| t.widths.get(c).copied().filter(|w| *w > 0.0).unwrap_or(text_width / columns as f32)).collect();
        let borders = match t.borders.as_str() {
            "none" => r#"<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>"#.to_string(),
            "horizontal" => r#"<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="nil"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="nil"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="nil"/></w:tblBorders>"#.to_string(),
            "outer" => r#"<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>"#.to_string(),
            _ => String::new(),
        };
        let style = if t.borders == "none" { "" } else { r#"<w:tblStyle w:val="TableGrid"/>"# };
        let jc = match t.align.as_str() {
            "center" => r#"<w:jc w:val="center"/>"#,
            "right" => r#"<w:jc w:val="right"/>"#,
            _ => "",
        };
        let caption = if t.caption.is_empty() { String::new() } else { format!(r#"<w:tblCaption w:val="{}"/>"#, esc(&t.caption)) };
        out.push_str(&format!(r#"<w:tbl><w:tblPr>{style}<w:tblW w:w="0" w:type="auto"/>{jc}{borders}<w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>{caption}</w:tblPr><w:tblGrid>"#));
        for w in &widths {
            out.push_str(&format!(r#"<w:gridCol w:w="{}"/>"#, util::pt_to_twips(*w)));
        }
        out.push_str("</w:tblGrid>");
        // Columns covered by a cell from a row above: (rows left, colspan, shading).
        let mut covered: Vec<Option<(u32, u32, String)>> = vec![None; columns];
        for (row_index, row) in t.rows.iter().enumerate() {
            out.push_str("<w:tr>");
            let header = (row_index as u32) < t.header_rows;
            if header || row.height > 0.0 {
                out.push_str("<w:trPr>");
                if row.height > 0.0 {
                    out.push_str(&format!(r#"<w:trHeight w:val="{}"/>"#, util::pt_to_twips(row.height)));
                }
                if header {
                    out.push_str("<w:tblHeader/>");
                }
                out.push_str("</w:trPr>");
            }
            let mut column = 0usize;
            let mut cells = row.cells.iter();
            while column < columns {
                if let Some((left, span, shading)) = covered[column].clone() {
                    let width: f32 = widths[column..(column + span as usize).min(columns)].iter().sum();
                    out.push_str(&format!(r#"<w:tc><w:tcPr><w:tcW w:w="{}" w:type="dxa"/>{}<w:vMerge/>{}</w:tcPr><w:p/></w:tc>"#, util::pt_to_twips(width), grid_span(span), shd(&shading)));
                    covered[column] = if left > 1 { Some((left - 1, span, shading)) } else { None };
                    column += span as usize;
                    continue;
                }
                let Some(cell) = cells.next() else {
                    // A short row: fill it so the grid stays square.
                    out.push_str(&format!(r#"<w:tc><w:tcPr><w:tcW w:w="{}" w:type="dxa"/></w:tcPr><w:p/></w:tc>"#, util::pt_to_twips(widths[column])));
                    column += 1;
                    continue;
                };
                let span = cell.colspan.max(1).min((columns - column) as u32);
                let width: f32 = widths[column..column + span as usize].iter().sum();
                let mut tcpr = format!(r#"<w:tcW w:w="{}" w:type="dxa"/>{}"#, util::pt_to_twips(width), grid_span(span));
                if cell.rowspan > 1 {
                    tcpr.push_str(r#"<w:vMerge w:val="restart"/>"#);
                    covered[column] = Some((cell.rowspan - 1, span, cell.shading.clone()));
                }
                tcpr.push_str(&shd(&cell.shading));
                match cell.valign.as_str() {
                    "middle" | "center" => tcpr.push_str(r#"<w:vAlign w:val="center"/>"#),
                    "bottom" => tcpr.push_str(r#"<w:vAlign w:val="bottom"/>"#),
                    _ => {}
                }
                out.push_str(&format!("<w:tc><w:tcPr>{tcpr}</w:tcPr>"));
                let mut inner = String::new();
                self.blocks(&mut inner, part, &cell.blocks);
                self.close_comment(&mut inner);
                if !inner.ends_with("</w:p>") && !inner.ends_with("<w:p/>") {
                    // A cell must end with a paragraph.
                    inner.push_str("<w:p/>");
                }
                out.push_str(&inner);
                out.push_str("</w:tc>");
                column += span as usize;
            }
            out.push_str("</w:tr>");
        }
        out.push_str("</w:tbl>");
    }

    fn notes_xml(&mut self, kind: &str, notes: &[Note], main: &mut Part) -> Option<String> {
        if notes.is_empty() {
            return None;
        }
        let _ = main;
        let style = if kind == "footnote" { ("FootnoteText", "FootnoteReference", "footnoteRef") } else { ("EndnoteText", "EndnoteReference", "endnoteRef") };
        let mut out = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:{kind}s {NS}><w:{kind} w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:{kind}><w:{kind} w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:{kind}>"#
        );
        let mut part = Part::default();
        for (index, note) in notes.iter().enumerate() {
            out.push_str(&format!(r#"<w:{kind} w:id="{}">"#, index + 1));
            let mut body = String::new();
            self.blocks(&mut body, &mut part, &note.blocks);
            self.close_comment(&mut body);
            // The note's own number at the start of its first paragraph.
            let mark = format!(r#"<w:r><w:rPr><w:rStyle w:val="{}"/></w:rPr><w:{}/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>"#, style.1, style.2);
            let body = if let Some(at) = body.find("<w:p>") {
                let after = at + "<w:p>".len();
                let ppr_end = if body[after..].starts_with("<w:pPr>") { body[after..].find("</w:pPr>").map(|e| after + e + "</w:pPr>".len()).unwrap_or(after) } else { after };
                format!("{}<w:pPr><w:pStyle w:val=\"{}\"/></w:pPr>{}{}", &body[..after], style.0, mark, &body[ppr_end..])
            } else {
                format!(r#"<w:p><w:pPr><w:pStyle w:val="{}"/></w:pPr>{mark}</w:p>"#, style.0)
            };
            out.push_str(&body);
            out.push_str(&format!("</w:{kind}>"));
        }
        out.push_str(&format!("</w:{kind}s>"));
        if !part.rels.is_empty() {
            // Links inside notes: kept as text (their part relationships would be needed).
        }
        Some(out)
    }

    fn comments_xml(&self) -> Option<String> {
        if self.doc.comments.is_empty() {
            return None;
        }
        let mut out = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments {NS}>"#);
        for (index, comment) in self.doc.comments.iter().enumerate() {
            let initials: String = comment.author.split_whitespace().filter_map(|w| w.chars().next()).collect();
            out.push_str(&format!(r#"<w:comment w:id="{index}" w:author="{}" w:date="{}" w:initials="{}">"#, esc(&comment.author), esc(&date_or_now(&comment.date)), esc(&initials)));
            for line in comment.text.split('\n') {
                out.push_str(&format!(r#"<w:p><w:r><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#, esc(line)));
            }
            for reply in &comment.replies {
                out.push_str(&format!(r#"<w:p><w:r><w:t xml:space="preserve">↳ {}: {}</w:t></w:r></w:p>"#, esc(&reply.author), esc(&reply.text)));
            }
            out.push_str("</w:comment>");
        }
        out.push_str("</w:comments>");
        Some(out)
    }

    fn numbering_xml(&self) -> String {
        let mut out = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering {NS}>"#);
        for (index, def) in self.numbering.iter().enumerate() {
            out.push_str(&format!(r#"<w:abstractNum w:abstractNumId="{index}"><w:multiLevelType w:val="hybridMultilevel"/>"#));
            for level in 0..9usize {
                let (ordered, format) = def.levels.get(level).filter(|(_, f)| !f.is_empty()).cloned().unwrap_or_else(|| {
                    let ordered = def.levels.first().map(|(o, _)| *o).unwrap_or(false);
                    let format = if ordered { ["decimal", "lower-alpha", "lower-roman"][level % 3] } else { ["disc", "circle", "square"][level % 3] };
                    (ordered, format.to_string())
                });
                let (num_fmt, text) = if ordered {
                    let fmt = match format.as_str() {
                        "lower-alpha" => "lowerLetter",
                        "upper-alpha" => "upperLetter",
                        "lower-roman" => "lowerRoman",
                        "upper-roman" => "upperRoman",
                        "decimal-leading-zero" => "decimalZero",
                        "hangul" => "ganada",
                        "circled" => "decimalEnclosedCircle",
                        _ => "decimal",
                    };
                    let text = if fmt == "decimalEnclosedCircle" { format!("%{}", level + 1) } else { format!("%{}.", level + 1) };
                    (fmt, text)
                } else {
                    let bullet = match format.as_str() {
                        "circle" => "◦",
                        "square" => "▪",
                        "dash" => "–",
                        "arrow" => "➢",
                        "check" => "✓",
                        _ => "•",
                    };
                    ("bullet", bullet.to_string())
                };
                let start = if level == 0 { def.start } else { 1 };
                out.push_str(&format!(
                    r#"<w:lvl w:ilvl="{level}"><w:start w:val="{start}"/><w:numFmt w:val="{num_fmt}"/><w:lvlText w:val="{}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="{}" w:hanging="360"/></w:pPr></w:lvl>"#,
                    esc(&text),
                    720 * (level + 1)
                ));
            }
            out.push_str("</w:abstractNum>");
        }
        for index in 0..self.numbering.len() {
            out.push_str(&format!(r#"<w:num w:numId="{}"><w:abstractNumId w:val="{index}"/></w:num>"#, index + 1));
        }
        out.push_str("</w:numbering>");
        out
    }
}

fn grid_span(span: u32) -> String {
    if span > 1 {
        format!(r#"<w:gridSpan w:val="{span}"/>"#)
    } else {
        String::new()
    }
}

fn shd(color: &str) -> String {
    if color.is_empty() {
        String::new()
    } else {
        format!(r#"<w:shd w:val="clear" w:color="auto" w:fill="{}"/>"#, util::ooxml_color(color))
    }
}

/// Bookmark names: letters, digits and _ only, at most 40 characters, not starting with a digit.
fn bookmark_name(id: &str) -> String {
    let mut name: String = id.chars().map(|c| if c.is_alphanumeric() || c == '_' { c } else { '_' }).take(40).collect();
    if name.chars().next().is_none_or(|c| c.is_ascii_digit()) {
        name.insert(0, 'b');
    }
    name
}

fn date_or_now(date: &str) -> String {
    if date.is_empty() {
        "2024-01-01T00:00:00Z".into()
    } else {
        date.to_string()
    }
}

fn image_extent(image: &Image) -> (i64, i64) {
    let natural = util::parse_data_url(&image.src).and_then(|(_, bytes)| util::image_size(&bytes)).map(|(w, h)| (w as f32 * 0.75, h as f32 * 0.75));
    let (w, h) = match (image.width > 0.0, image.height > 0.0, natural) {
        (true, true, _) => (image.width, image.height),
        (true, false, Some((nw, nh))) => (image.width, image.width * nh / nw.max(1.0)),
        (false, true, Some((nw, nh))) => (image.height * nw / nh.max(1.0), image.height),
        (false, false, Some((nw, nh))) => {
            let scale = (450.0 / nw.max(1.0)).min(1.0);
            (nw * scale, nh * scale)
        }
        _ => (image.width.max(100.0), image.height.max(100.0)),
    };
    (util::pt_to_emu(w), util::pt_to_emu(h))
}
