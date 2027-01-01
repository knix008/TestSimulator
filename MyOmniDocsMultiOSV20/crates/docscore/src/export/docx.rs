//! DOCX (.docx / .dotx): WordprocessingML that other word processors open.

#[path = "docx_object.rs"]
mod object;
pub use object::without_shapes;
pub use object::unframed;

use super::ListCounter;
use crate::graphics;
use crate::model::*;
use crate::util::{self, xml_escape as esc, ZipOut};
use crate::wordml;
use std::collections::HashMap;

/// Where an object stands in the text, as the style of its shape and the wrapping after it.
fn vml_place(image: &Image, n: u32) -> (String, String) {
    let (wrap, align) = image.placement();
    if wrap == "inline" {
        return Default::default();
    }
    let obj = image.fx.obj.as_deref();
    let free = matches!(wrap, "behind" | "front");
    let at = |i: usize| obj.filter(|o| o.at.len() == 2).map_or(0.0, |o| o.at[i] as f32);
    let (x, y) = if free { (image.x, image.y) } else { (at(0), image.y + at(1)) };
    let mut style = format!("position:absolute;margin-left:{}pt;margin-top:{}pt;z-index:{}{n};", util::round2(x), util::round2(y), if wrap == "behind" { "-" } else { "" });
    if free {
        return (style, String::new());
    }
    if x == 0.0 || align != "left" {
        style.push_str(&format!("mso-position-horizontal:{align};"));
    }
    for (i, side) in ["top", "right", "bottom", "left"].iter().enumerate() {
        let room = obj.filter(|o| o.margins.len() == 4).map_or(image.dist, |o| o.margins[i] as f32).max(0.0);
        style.push_str(&format!("mso-wrap-distance-{side}:{}pt;", util::round2(room)));
    }
    let side = match obj.map_or("", |o| o.side.as_str()) {
        side @ ("left" | "right" | "largest") => format!(r#" side="{side}""#),
        _ => String::new(),
    };
    let kind = match (wrap, obj.map_or("", |o| o.contour.as_str())) {
        ("topBottom", _) => "topAndBottom",
        (_, kind @ ("tight" | "through")) => kind,
        _ => "square",
    };
    (style, format!(r#"<w10:wrap type="{kind}"{side}/>"#))
}

const NS: &str = r#"xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:w10="urn:schemas-microsoft-com:office:word" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" mc:Ignorable="w14 wp14""#;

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
            // A kind is a short name of the standard set, or a whole type URI.
            let kind = if kind.starts_with("http") { kind.clone() } else { format!("http://schemas.openxmlformats.org/officeDocument/2006/relationships/{kind}") };
            out.push_str(&format!(
                r#"<Relationship Id="{id}" Type="{kind}" Target="{}"{}/>"#,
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
    /// Bookmarks begun and not ended yet: id and name.
    bookmarks: Vec<(u32, String)>,
    paragraph_index: usize,
    /// Comments that are open (started, not yet ended) in the current part.
    open_comment: Option<String>,
    /// Linked text boxes by name: (chain id, place in the chain, the chain's whole text for the first).
    box_links: HashMap<String, (usize, usize, String)>,
    /// Chart, diagram and workbook parts: (path in the package, bytes, content type if not by extension).
    files: Vec<(String, Vec<u8>, Option<&'static str>)>,
    charts: u32,
    diagrams: u32,
    /// How many embedded files are written.
    embedded: u32,
    /// The prompts of the content controls (the glossary part).
    prompts: Vec<String>,
    /// The section being written, and each section's header and footer references.
    section: usize,
    references: Vec<String>,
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
        bookmarks: Vec::new(),
        paragraph_index: 0,
        open_comment: None,
        box_links: HashMap::new(),
        files: Vec::new(),
        charts: 0,
        diagrams: 0,
        embedded: 0,
        prompts: Vec::new(),
        section: 0,
        references: Vec::new(),
    };
    // Linked text boxes: the first box of a chain holds all of its text, the others link to it.
    {
        let mut texts: HashMap<String, String> = HashMap::new();
        let mut copy = doc.clone();
        copy.for_each_inline_mut(&mut |i| {
            if let Inline::Shape(s) = i {
                if !s.name.is_empty() {
                    texts.insert(s.name.clone(), s.text.clone());
                }
            }
        });
        for (k, chain) in doc.text_box_chains().iter().enumerate() {
            let text = chain.iter().filter_map(|n| texts.get(n)).map(|t| t.trim()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" ");
            for (seq, name) in chain.iter().enumerate() {
                w.box_links.insert(name.clone(), (k + 1, seq, if seq == 0 { text.clone() } else { String::new() }));
            }
        }
    }
    for (index, note) in doc.footnotes.iter().enumerate() {
        w.footnote_ids.insert(note.id.clone(), index as u32 + 1);
    }
    for (index, note) in doc.endnotes.iter().enumerate() {
        w.endnote_ids.insert(note.id.clone(), index as u32 + 1);
    }
    w.comment_ids = crate::commentx::docx_numbers(doc);

    let mut zip = ZipOut::new();
    let mut main = Part::default();
    // Headers and footers: the document's, which are the first section's, then each section's own (a
    // section without has those of the one before it).
    let mut extra_parts: Vec<(String, String, Part)> = Vec::new();
    let sections = doc.sections();
    w.references = vec![String::new(); sections.len()];
    w.paragraph_index = 1 << 24;
    let empty = Vec::new();
    let mut all: Vec<(usize, &Vec<Block>, &str, &str)> = Vec::new();
    for (blocks, kind, which) in [
        (&doc.header, "header", "default"),
        (&doc.footer, "footer", "default"),
        (&doc.first_header, "header", "first"),
        (&doc.first_footer, "footer", "first"),
        (&doc.even_header, "header", "even"),
        (&doc.even_footer, "footer", "even"),
    ] {
        let needed = !blocks.is_empty() || (which == "first" && doc.different_first) || which == "even" || (which == "default" && kind == "header" && !doc.look.watermark.is_empty());
        if needed && (which != "even" || doc.different_odd_even) {
            all.push((0, blocks, kind, which));
        }
    }
    for (k, page) in sections.iter().enumerate().skip(1) {
        for (name, kind, which) in crate::pagex::PARTS {
            let own = page.x.own.as_ref().and_then(|o| o.get(name));
            let first = which == "first" && page.x.title_page;
            if own.is_some() || (first && !doc.different_first && sections[..k].iter().skip(1).all(|p| !p.x.title_page)) {
                all.push((k, own.unwrap_or(&empty), kind, which));
            }
        }
    }
    let mut counts = (0, 0);
    for (section, blocks, kind, which) in all {
        let count = if kind == "header" { &mut counts.0 } else { &mut counts.1 };
        *count += 1;
        let name = format!("{kind}{count}.xml");
        let mut part = Part::default();
        let mut xml = String::new();
        if kind == "header" && !doc.look.watermark.is_empty() {
            xml.push_str(&watermark(&doc.look.watermark, &doc.look.x.watermark.clone().unwrap_or_default()));
        }
        w.blocks(&mut xml, &mut part, blocks);
        w.close_comment(&mut xml);
        if !xml.contains("<w:p>") && !xml.contains("<w:p ") {
            xml.push_str("<w:p/>");
        }
        let root = if kind == "header" { "hdr" } else { "ftr" };
        let content = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:{root} {NS}>{xml}</w:{root}>"#);
        let id = main.rel(kind, &name, false);
        w.references[section].push_str(&format!(r#"<w:{kind}Reference w:type="{which}" r:id="{id}"/>"#));
        extra_parts.push((name, content, part));
    }
    // Body.
    w.paragraph_index = 0;
    let mut body = String::new();
    w.blocks(&mut body, &mut main, &doc.blocks);
    w.close_comment(&mut body);
    body = crate::commentx::docx_ranges(doc, body);
    body.push_str(&section_xml(&doc.page, doc, w.references.last().map_or("", |r| r), w.section == 0, true));
    let background = background_xml(&mut w, &mut main, doc);
    let document = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {NS}>{background}<w:body>{body}</w:body></w:document>"#);

    // Notes.
    let footnotes = w.notes_xml("footnote", &doc.footnotes);
    let endnotes = w.notes_xml("endnote", &doc.endnotes);
    let comments = crate::commentx::docx_comments(doc, NS);
    if comments.is_some() {
        main.rel(crate::commentx::EXTENDED_REL, "commentsExtended.xml", false);
        w.files.push(("word/commentsExtended.xml".into(), crate::commentx::docx_extended(doc).into_bytes(), Some(crate::commentx::EXTENDED_TYPE)));
    }

    if !w.prompts.is_empty() {
        main.rel("glossaryDocument", "glossary/document.xml", false);
        w.files.push(("word/glossary/document.xml".into(), wordml::glossary_xml(&w.prompts, NS).into_bytes(), Some("application/vnd.openxmlformats-officedocument.wordprocessingml.document.glossary+xml")));
    }

    // The theme: the document's own, or the standard one (other programs resolve theme names with it).
    let theme = doc.look.x.theme.clone().unwrap_or_else(crate::theme::DocTheme::standard);
    main.rel("theme", "theme/theme1.xml", false);
    w.files.push(("word/theme/theme1.xml".into(), theme.xml().into_bytes(), Some("application/vnd.openxmlformats-officedocument.theme+xml")));

    zip.add_text("[Content_Types].xml", &content_types(&w, &extra_parts, template))?;
    let custom = if doc.meta.custom.is_empty() { "" } else { r#"<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/>"# };
    zip.add_text("_rels/.rels", &format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>{custom}</Relationships>"#))?;
    zip.add_text("docProps/core.xml", &core_xml(doc))?;
    zip.add_text("docProps/app.xml", &format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">{}<Application>MyOmniDocs</Application><DocSecurity>0</DocSecurity>{}<AppVersion>10.0000</AppVersion></Properties>"#,
        if doc.meta.manager.is_empty() { String::new() } else { format!("<Manager>{}</Manager>", esc(&doc.meta.manager)) },
        if doc.meta.company.is_empty() { String::new() } else { format!("<Company>{}</Company>", esc(&doc.meta.company)) }
    ))?;
    if !doc.meta.custom.is_empty() {
        let list: String = doc.meta.custom.iter().enumerate().map(|(i, [name, value])| format!(r#"<property fmtid="{{D5CDD505-2E9C-101B-9397-08002B2CF9AE}}" pid="{}" name="{}"><vt:lpwstr>{}</vt:lpwstr></property>"#, i + 2, esc(name), esc(value))).collect();
        zip.add_text("docProps/custom.xml", &format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">{list}</Properties>"#))?;
    }
    let kept = doc.look.x.kept();
    if !kept.is_empty() {
        // What the format has no place for: kept for opening the file here again.
        main.rel("customXml", "../customXml/item2.xml", false);
        zip.add_text("customXml/item2.xml", &format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><look xmlns="urn:myomnidocs:look">{}</look>"#, esc(&kept)))?;
    }
    zip.add_text("word/document.xml", &document)?;
    zip.add_text("word/styles.xml", &lock_styles(crate::tablestyle::into_docx(apply_style_specs(styles_xml(doc), doc), doc), &doc.protection))?;
    zip.add_text("word/settings.xml", &settings_xml(doc, footnotes.is_some(), endnotes.is_some()))?;
    let (numbering, numbering_rels) = w.numbering_xml();
    zip.add_text("word/numbering.xml", &numbering)?;
    if !numbering_rels.rels.is_empty() {
        zip.add_text("word/_rels/numbering.xml.rels", &numbering_rels.xml(&[]))?;
    }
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
    if !doc.sources.is_empty() {
        base.push(("rId7", "customXml", "../customXml/item1.xml"));
        zip.add_text("customXml/item1.xml", &sources_xml(doc))?;
        zip.add_text("customXml/itemProps1.xml", r#"<?xml version="1.0" encoding="UTF-8" standalone="no"?><ds:datastoreItem ds:itemID="{4B3D1C2A-6E5F-4A7B-9C8D-1E2F3A4B5C6D}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"><ds:schemaRefs><ds:schemaRef ds:uri="http://schemas.openxmlformats.org/officeDocument/2006/bibliography"/></ds:schemaRefs></ds:datastoreItem>"#)?;
        zip.add_text("customXml/_rels/item1.xml.rels", r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXmlProps" Target="itemProps1.xml"/></Relationships>"#)?;
    }
    zip.add_text("word/_rels/document.xml.rels", &main.xml(&base))?;
    for (name, bytes) in &w.media {
        zip.add(&format!("word/media/{name}"), bytes, false)?;
    }
    for (name, bytes, _) in &w.files {
        zip.add(name, bytes, false)?;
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
    if w.files.iter().any(|(name, ..)| name.ends_with(".bin")) {
        out.push_str(&format!(r#"<Default Extension="bin" ContentType="{}"/>"#, crate::embedded::content_type("bin")));
    }
    if w.files.iter().any(|(name, ..)| name.ends_with(".xlsx")) {
        out.push_str(&format!(r#"<Default Extension="xlsx" ContentType="{}"/>"#, graphics::CT_XLSX));
    }
    for (name, _, kind) in &w.files {
        if let Some(kind) = kind {
            out.push_str(&format!(r#"<Override PartName="/{name}" ContentType="{kind}"/>"#));
        }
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
    if !w.doc.meta.custom.is_empty() {
        out.push_str(r#"<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/>"#);
    }
    if !w.doc.sources.is_empty() {
        out.push_str(r#"<Override PartName="/customXml/itemProps1.xml" ContentType="application/vnd.openxmlformats-officedocument.customXmlProperties+xml"/>"#);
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
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>{}</dc:title><dc:subject>{}</dc:subject><dc:creator>{}</dc:creator><cp:keywords>{}</cp:keywords><dc:description>{}</dc:description>{}{}{}{}</cp:coreProperties>"#,
        esc(&m.title),
        esc(&m.subject),
        esc(&m.author),
        esc(&m.keywords),
        esc(&m.description),
        if m.language.is_empty() { String::new() } else { format!("<dc:language>{}</dc:language>", esc(&m.language)) },
        date(&m.created),
        modified,
        if m.category.is_empty() { String::new() } else { format!("<cp:category>{}</cp:category>", esc(&m.category)) }
    )
}

fn settings_xml(doc: &Document, footnotes: bool, endnotes: bool) -> String {
    // The separator notes are named only when their part exists: the DOCX layout calls the file damaged otherwise.
    let look = doc.look.x.notes.clone().unwrap_or_default();
    let footnote_pr = if footnotes { format!(r#"<w:footnotePr>{}{}<w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>"#, if look.foot_place == "end" { r#"<w:pos w:val="docEnd"/>"# } else { "" }, note_pr(&look.foot_format, look.foot_start, &look.foot_restart)) } else { String::new() };
    let endnote_pr = if endnotes { format!(r#"<w:endnotePr>{}<w:endnote w:id="-1"/><w:endnote w:id="0"/></w:endnotePr>"#, note_pr(&look.end_format, look.end_start, "")) } else { String::new() };
    // In the order of the DOCX layout's schema (it refuses settings out of order).
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:zoom w:percent="100"/>{}{}{}{}<w:defaultTabStop w:val="720"/>{}{}<w:characterSpacingControl w:val="doNotCompress"/>{footnote_pr}{endnote_pr}<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>{}</w:settings>"#,
        if doc.look.page_color.is_empty() && doc.look.x.picture.is_empty() { "" } else { "<w:displayBackgroundShape/>" },
        if doc.page.x.facing { "<w:mirrorMargins/>" } else { "" },
        if doc.page.x.gutter_top { "<w:gutterAtTop/>" } else { "" },
        protection_xml(&doc.protection),
        if doc.look.hyphenate { "<w:autoHyphenation/>" } else { "" },
        if doc.different_odd_even { "<w:evenAndOddHeaders/>" } else { "" },
        if doc.meta.variables.is_empty() { String::new() } else { format!("<w:docVars>{}</w:docVars>", doc.meta.variables.iter().map(|[n, v]| format!(r#"<w:docVar w:name="{}" w:val="{}"/>"#, esc(n), esc(v).replace('\n', "&#10;").replace('\r', "&#13;"))).collect::<String>()) },
    )
}

/// How notes are numbered, in the settings.
fn note_pr(format: &str, start: u32, restart: &str) -> String {
    let mut out = String::new();
    if !format.is_empty() {
        out.push_str(&format!(r#"<w:numFmt w:val="{}"/>"#, crate::pagex::word_format(format)));
    }
    if start > 1 {
        out.push_str(&format!(r#"<w:numStart w:val="{start}"/>"#));
    }
    if restart == "section" {
        out.push_str(r#"<w:numRestart w:val="eachSect"/>"#);
    } else if restart == "page" {
        out.push_str(r#"<w:numRestart w:val="eachPage"/>"#);
    }
    out
}

/// The colour, colours or picture behind every page.
fn background_xml(w: &mut Writer, main: &mut Part, doc: &Document) -> String {
    let look = &doc.look;
    let color = if look.page_color.is_empty() { "FFFFFF".to_string() } else { util::ooxml_color(&look.page_color) };
    let fill = if !look.x.picture.is_empty() {
        let Some(name) = w.media_name(&look.x.picture) else { return String::new() };
        let id = main.rel("image", &format!("media/{name}"), false);
        format!(r#"<v:fill r:id="{id}" o:title="" recolor="t" type="{}"/>"#, if look.x.picture_fit == "tile" { "tile" } else { "frame" })
    } else if !look.x.page_color2.is_empty() && !look.page_color.is_empty() {
        format!(r##"<v:fill color2="#{}" type="gradient"/>"##, util::ooxml_color(&look.x.page_color2))
    } else if look.page_color.is_empty() {
        return String::new();
    } else {
        return format!(r#"<w:background w:color="{color}"/>"#);
    };
    format!(r##"<w:background w:color="{color}"><v:background id="_x0000_s1025" o:bwmode="white" fillcolor="#{color}">{fill}</v:background></w:background>"##)
}

/// Editing restrictions: tracked changes on, and the protection with its password hash.
fn protection_xml(p: &Protection) -> String {
    if p.is_off() {
        return String::new();
    }
    let track = if p.mode == "trackedChanges" { "<w:trackRevisions/>" } else { "" };
    let hash = if p.hash.is_empty() { String::new() } else { format!(r#" w:algorithmName="SHA-512" w:hashValue="{}" w:saltValue="{}" w:spinCount="{}""#, esc(&p.hash), esc(&p.salt), p.spin) };
    let edit = if p.mode.is_empty() { String::new() } else { format!(r#" w:edit="{}""#, esc(&p.mode)) };
    let formatting = if p.formatting { r#" w:formatting="1""# } else { "" };
    format!(r#"{track}<w:documentProtection{edit}{formatting} w:enforcement="1"{hash}/>"#)
}

/// Formatting limited to some styles: every other style of the styles part is locked.
fn lock_styles(xml: String, p: &Protection) -> String {
    if !p.formatting {
        return xml;
    }
    let allowed: Vec<String> = p.styles.iter().map(|s| if s == "p" { "Normal".into() } else { style_id(s).map(String::from).unwrap_or_else(|| s.strip_prefix("u-").unwrap_or(s).to_string()) }).collect();
    let mut out = String::with_capacity(xml.len() + 1024);
    let mut rest = xml.as_str();
    while let Some(at) = rest.find("<w:style ") {
        out.push_str(&rest[..at]);
        let end = rest[at..].find("</w:style>").map(|e| at + e + 10).unwrap_or(rest.len());
        let style = &rest[at..end];
        let id = style.split("w:styleId=\"").nth(1).and_then(|s| s.split('"').next()).unwrap_or("");
        let kind = style.split("w:type=\"").nth(1).and_then(|s| s.split('"').next()).unwrap_or("");
        if matches!(kind, "paragraph" | "character") && !allowed.iter().any(|a| a == id) && !style.contains("<w:locked") {
            let spot = ["<w:rsid", "<w:pPr>", "<w:rPr>", "<w:tblPr>", "</w:style>"].iter().filter_map(|t| style.find(t)).min().unwrap_or(style.len());
            out.push_str(&style[..spot]);
            out.push_str("<w:locked/>");
            out.push_str(&style[spot..]);
        } else {
            out.push_str(style);
        }
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

pub(crate) fn styles_xml(doc: &Document) -> String {
    let font = if doc.look.font.is_empty() { "Malgun Gothic" } else { doc.look.font.as_str() };
    let size = if doc.look.font_size > 0.0 { (doc.look.font_size * 2.0).round() as i32 } else { 22 };
    let heading = |level: u8, size: i32, color: &str, extra: &str| {
        format!(
            r#"<w:style w:type="paragraph" w:styleId="Heading{level}"><w:name w:val="heading {level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="{}" w:after="80"/><w:outlineLvl w:val="{}"/></w:pPr><w:rPr>{extra}<w:color w:val="{color}"/><w:sz w:val="{size}"/><w:szCs w:val="{size}"/></w:rPr></w:style>"#,
            if level <= 2 { 360 } else { 160 },
            level - 1
        )
    };
    // Lines 1.15 apart, as in the editor, the OpenDocument file and the web page.
    let mut out = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="{f}" w:eastAsia="{f}" w:hAnsi="{f}" w:cs="{f}"/><w:sz w:val="{size}"/><w:szCs w:val="{size}"/><w:lang w:val="en-US" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>"#,
        f = esc(font)
    );
    out.push_str(r#"<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>"#);
    out.push_str(r#"<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>"#);
    out.push_str(r#"<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>"#);
    out.push_str(r#"<w:style w:type="numbering" w:default="1" w:styleId="NoList"><w:name w:val="No List"/><w:semiHidden/></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="80" w:line="240" w:lineRule="auto"/><w:contextualSpacing/></w:pPr><w:rPr><w:spacing w:val="-10"/><w:kern w:val="28"/><w:sz w:val="56"/><w:szCs w:val="56"/></w:rPr></w:style>"#);
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:color w:val="595959"/><w:spacing w:val="15"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>"#);
    out.push_str(&heading(1, 40, "1F3864", "<w:b/><w:bCs/>"));
    out.push_str(&heading(2, 32, "2F5496", "<w:b/><w:bCs/>"));
    out.push_str(&heading(3, 28, "1F3864", "<w:b/><w:bCs/>"));
    out.push_str(&heading(4, 24, "2F5496", "<w:b/><w:bCs/><w:i/><w:iCs/>"));
    out.push_str(&heading(5, 22, "2F5496", "<w:b/><w:bCs/>"));
    out.push_str(&heading(6, 22, "595959", "<w:b/><w:bCs/>"));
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
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="Bibliography"><w:name w:val="Bibliography"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:ind w:left="720" w:hanging="720"/></w:pPr></w:style>"#);
    for level in 1..=2 {
        out.push_str(&format!(r#"<w:style w:type="paragraph" w:styleId="Index{level}"><w:name w:val="index {level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="0"/><w:ind w:left="{}" w:hanging="220"/></w:pPr></w:style>"#, level * 220));
    }
    out.push_str(r#"<w:style w:type="paragraph" w:styleId="TableofFigures"><w:name w:val="table of figures"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9016"/></w:tabs><w:spacing w:after="0"/></w:pPr></w:style>"#);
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

fn section_xml(page: &PageSetup, doc: &Document, references: &str, first: bool, last: bool) -> String {
    let x = &page.x;
    let twips = util::mm_to_twips;
    let orient = if page.landscape() { r#" w:orient="landscape""# } else { "" };
    let mut out = String::from("<w:sectPr>");
    out.push_str(references);
    // How the section starts: on the same page as the one before (continuous) or a new one.
    if page.continuous {
        out.push_str(r#"<w:type w:val="continuous"/>"#);
    } else if matches!(x.starts_on.as_str(), "even" | "odd") {
        out.push_str(&format!(r#"<w:type w:val="{}Page"/>"#, x.starts_on));
    } else if !last {
        out.push_str(r#"<w:type w:val="nextPage"/>"#);
    }
    out.push_str(&format!(r#"<w:pgSz w:w="{}" w:h="{}"{orient}/>"#, twips(page.width), twips(page.height)));
    out.push_str(&format!(
        r#"<w:pgMar w:top="{}" w:right="{}" w:bottom="{}" w:left="{}" w:header="{}" w:footer="{}" w:gutter="{}"/>"#,
        twips(page.margin_top),
        twips(page.margin_right),
        twips(page.margin_bottom),
        twips(page.margin_left),
        twips(page.header_distance),
        twips(page.footer_distance),
        twips(x.gutter)
    ));
    out.push_str(&crate::pagex::borders_lines_numbers(page, &doc.look.page_border, doc.look.line_numbers, first));
    out.push_str(&crate::pagex::cols_xml(page));
    if matches!(x.valign.as_str(), "center" | "bottom") {
        out.push_str(&format!(r#"<w:vAlign w:val="{}"/>"#, x.valign));
    }
    if (first && doc.different_first) || (!first && x.title_page) {
        out.push_str("<w:titlePg/>");
    }
    if page.vertical {
        out.push_str(r#"<w:textDirection w:val="tbRl"/>"#);
    }
    match crate::pagestyle::boxes(&doc.page) {
        // Manuscript paper: one letter a box (the space is what a box has over a letter of the Normal size).
        Some(b) => {
            let normal = if doc.look.font_size > 0.0 { doc.look.font_size } else { 11.0 };
            out.push_str(&format!(r#"<w:docGrid w:type="snapToChars" w:linePitch="{}" w:charSpace="{}"/></w:sectPr>"#, util::pt_to_twips(b.pitch), ((b.along - normal) * 4096.0).round()));
        }
        None => out.push_str(r#"<w:docGrid w:linePitch="360"/></w:sectPr>"#),
    }
    out
}

fn watermark(text: &str, look: &crate::pagex::Watermark) -> String {
    // (Its letters fill the box: the size asked for is the box's height, the width follows the text.)
    let wide: f32 = text.chars().map(|c| if c.is_ascii() { 0.6 } else { 1.0 }).sum();
    let (w, h) = if look.size > 0.0 { ((look.size * wide.max(1.0)).round(), look.size) } else { (468.0, 117.0) };
    let turn = (look.angle.round() as i32).rem_euclid(360);
    let opacity = (look.strength.clamp(1, 100) as f32 * 655.36).round();
    let color = util::ooxml_color(&look.color);
    format!(
        r##"<w:p><w:pPr><w:pStyle w:val="Header"/></w:pPr><w:r><w:pict><v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e"><v:path textpathok="t" o:connecttype="custom"/><v:textpath on="t" fitshape="t"/></v:shapetype><v:shape id="MyOmniDocsWatermark" o:spid="_x0000_s2049" type="#_x0000_t136" style="position:absolute;margin-left:0;margin-top:0;width:{w}pt;height:{h}pt;rotation:{turn};z-index:-251657216;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin" o:allowincell="f" fillcolor="#{color}" stroked="f"><v:fill opacity="{opacity}f"/><v:textpath style="font-family:&quot;Malgun Gothic&quot;;font-size:1pt" string="{}"/></v:shape></w:pict></w:r></w:p>"##,
        esc(text)
    )
}

impl Writer<'_> {
    fn blocks(&mut self, out: &mut String, part: &mut Part, blocks: &[Block]) {
        let bare = object::unframed(blocks);
        let blocks = bare.as_deref().unwrap_or(blocks);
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
                Block::ColumnBreak => {
                    counter.next(None);
                    previous_list = false;
                    out.push_str(r#"<w:p><w:r><w:br w:type="column"/></w:r></w:p>"#);
                }
                Block::SectionBreak { page } => {
                    counter.next(None);
                    previous_list = false;
                    let references = self.references.get(self.section).cloned().unwrap_or_default();
                    out.push_str(&format!("<w:p><w:pPr>{}</w:pPr></w:p>", section_xml(page, self.doc, &references, self.section == 0, false)));
                    self.section += 1;
                }
                // (The linked file's own text is not in the file: master::links_only.)
                Block::SubDoc(sub) => {
                    counter.next(None);
                    previous_list = false;
                    let id = part.rel("subDocument", &crate::master::href_to_uri(&sub.href), true);
                    out.push_str(&format!(r#"<w:p><w:subDoc r:id="{id}"/></w:p>"#));
                }
                Block::SubDocEnd => {}
                Block::Rule => {
                    counter.next(None);
                    previous_list = false;
                    out.push_str(r#"<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr></w:pPr></w:p>"#);
                }
                Block::Toc { levels, label, x } => {
                    counter.next(None);
                    previous_list = false;
                    self.toc(out, *levels, label, x);
                }
            }
        }
    }

    fn toc(&mut self, out: &mut String, levels: u8, label: &str, x: &crate::tocx::TocX) {
        let entries = if label.is_empty() { crate::tocx::entries(self.doc, levels, x) } else { super::toc_entries(self.doc, levels, label) };
        if label == super::INDEX {
            self.index_field(out, &entries, r#"INDEX \e "	" \c "1""#, "Index");
            return;
        }
        if label == crate::citation::BIBLIOGRAPHY {
            self.index_field(out, &entries, "BIBLIOGRAPHY", "Bibliography");
            return;
        }
        if label == super::AUTHORITIES {
            self.index_field(out, &entries, r#"TOA \h \c "1" \p"#, "TableofAuthorities");
            return;
        }
        // A table of figures is a TOC field over the captions of one label, outside a content control.
        let figures = !label.is_empty();
        if !figures {
            out.push_str(r#"<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent>"#);
        }
        let instr = if figures { format!(r#"TOC \h \z \c "{}""#, label.replace('"', "")) } else { x.instr(levels) };
        if entries.is_empty() {
            out.push_str(&format!(r#"<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> {} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t> </w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>"#, esc(&instr)));
        }
        let count = entries.len();
        for (index, (level, text, id)) in entries.into_iter().enumerate() {
            let style = if figures { "TableofFigures".to_string() } else { format!("TOC{level}") };
            out.push_str(&format!(r#"<w:p><w:pPr><w:pStyle w:val="{style}"/></w:pPr>"#));
            if index == 0 {
                out.push_str(&format!(r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> {} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>"#, esc(&instr)));
            }
            if x.no_links {
                out.push_str(&format!(r#"<w:r><w:t xml:space="preserve">{}</w:t></w:r>"#, esc(&text)));
            } else {
                out.push_str(&format!(r#"<w:hyperlink w:anchor="{}" w:history="1"><w:r><w:t xml:space="preserve">{}</w:t></w:r></w:hyperlink>"#, esc(&bookmark_name(&id)), esc(&text)));
            }
            if index + 1 == count {
                out.push_str(r#"<w:r><w:fldChar w:fldCharType="end"/></w:r>"#);
            }
            out.push_str("</w:p>");
        }
        if !figures {
            out.push_str("</w:sdtContent></w:sdt>");
        }
    }

    /// The index: an INDEX field (Word builds it again with its page numbers) holding the entries.
    fn index_field(&mut self, out: &mut String, entries: &[(u8, String, String)], instr: &str, style: &str) {
        let begin = format!(r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> {} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>"#, esc(instr));
        let end = r#"<w:r><w:fldChar w:fldCharType="end"/></w:r>"#;
        if entries.is_empty() {
            out.push_str(&format!("<w:p>{begin}<w:r><w:t> </w:t></w:r>{end}</w:p>"));
            return;
        }
        for (index, (level, text, _)) in entries.iter().enumerate() {
            let style = if style == "Index" { format!("Index{level}") } else { style.to_string() };
            out.push_str(&format!(r#"<w:p><w:pPr><w:pStyle w:val="{style}"/></w:pPr>"#));
            if index == 0 {
                out.push_str(&begin);
            }
            out.push_str(&format!(r#"<w:r><w:t xml:space="preserve">{}</w:t></w:r>"#, esc(text)));
            if index + 1 == entries.len() {
                out.push_str(end);
            }
            out.push_str("</w:p>");
        }
    }

    fn paragraph(&mut self, out: &mut String, part: &mut Part, p: &Paragraph, num_id: usize) {
        // A drop cap is written as the DOCX layout writes it: the letter in a framed paragraph of its own, then the rest.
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
        } else if let Some(own) = p.style.strip_prefix("u-") {
            ppr.push_str(&format!(r#"<w:pStyle w:val="{}"/>"#, esc(own)));
        } else if p.list.is_some() {
            ppr.push_str(r#"<w:pStyle w:val="ListParagraph"/>"#);
        }
        if p.keep_with_next {
            ppr.push_str("<w:keepNext/>");
        } else if p.x.loose {
            ppr.push_str(r#"<w:keepNext w:val="0"/>"#);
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
            let side = |name: &str| crate::fmtx::border_xml(name, &p.border, 4);
            ppr.push_str(&format!("<w:pBdr>{}{}{}{}</w:pBdr>", side("top"), side("left"), side("bottom"), side("right")));
        }
        if !p.shading.is_empty() {
            ppr.push_str(&format!(r#"<w:shd w:val="clear" w:color="auto" w:fill="{}"/>"#, util::ooxml_color(&p.shading)));
        }
        if !p.tabs.is_empty() {
            ppr.push_str("<w:tabs>");
            for tab in &p.tabs {
                let kind = match tab.kind.as_str() {
                    "center" | "right" | "decimal" => tab.kind.as_str(),
                    _ => "left",
                };
                let leader = match tab.leader.as_str() {
                    "dot" | "hyphen" | "underscore" => format!(r#" w:leader="{}""#, tab.leader),
                    _ => String::new(),
                };
                ppr.push_str(&format!(r#"<w:tab w:val="{kind}"{leader} w:pos="{}"/>"#, util::pt_to_twips(tab.pos)));
            }
            ppr.push_str("</w:tabs>");
        }
        if p.rtl {
            ppr.push_str("<w:bidi/>");
        }
        let exact = crate::pagestyle::exact_line(&self.doc.page).filter(|_| p.space_before == Some(0.0) && p.line_height.is_none());
        if p.space_before.is_some() || p.space_after.is_some() || p.line_height.is_some() || p.x.line().is_some() {
            let mut spacing = String::from("<w:spacing");
            if let Some(v) = p.space_before {
                spacing.push_str(&format!(r#" w:before="{}""#, util::pt_to_twips(v)));
            }
            if let Some(v) = p.space_after {
                spacing.push_str(&format!(r#" w:after="{}""#, util::pt_to_twips(v)));
            }
            if let Some((exact, pt)) = p.x.line() {
                spacing.push_str(&format!(r#" w:line="{}" w:lineRule="{}""#, util::pt_to_twips(pt), if exact { "exact" } else { "atLeast" }));
            } else if let Some(v) = p.line_height {
                spacing.push_str(&format!(r#" w:line="{}" w:lineRule="auto""#, (v * 240.0).round() as i64));
            }
            if let Some(v) = exact {
                spacing.push_str(&format!(r#" w:line="{}" w:lineRule="exact""#, util::pt_to_twips(v)));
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
                "distribute" | "divide" => "distribute",
                _ => "left",
            };
            ppr.push_str(&format!(r#"<w:jc w:val="{jc}"/>"#));
        }
        if !p.x.is_empty() {
            ppr.push_str(&p.x.ppr());
            ppr = in_order(&ppr, PPR_ORDER);
        }
        if p.x.has_mark() {
            let font = if p.x.mark_font.is_empty() { String::new() } else { format!(r#"<w:rFonts w:ascii="{0}" w:hAnsi="{0}" w:eastAsia="{0}"/>"#, esc(&p.x.mark_font)) };
            let size = if p.x.mark_size > 0.0 { format!(r#"<w:sz w:val="{0}"/><w:szCs w:val="{0}"/>"#, (p.x.mark_size * 2.0).round().max(1.0)) } else { String::new() };
            ppr.push_str(&format!("<w:rPr>{font}{size}</w:rPr>"));
        }
        if let Some(was) = &p.x.was {
            // A tracked change of the paragraph's look: the properties before it, last.
            let mut old = String::new();
            if let Some(id) = style_id(&was.style) {
                old.push_str(&format!(r#"<w:pStyle w:val="{id}"/>"#));
            } else if let Some(own) = was.style.strip_prefix("u-") {
                old.push_str(&format!(r#"<w:pStyle w:val="{}"/>"#, esc(own)));
            }
            if was.space_before.is_some() || was.space_after.is_some() || was.line_height.is_some() {
                let before = was.space_before.map(|v| format!(r#" w:before="{}""#, util::pt_to_twips(v))).unwrap_or_default();
                let after = was.space_after.map(|v| format!(r#" w:after="{}""#, util::pt_to_twips(v))).unwrap_or_default();
                let line = was.line_height.map(|v| format!(r#" w:line="{}" w:lineRule="auto""#, (v * 240.0).round() as i64)).unwrap_or_default();
                old.push_str(&format!("<w:spacing{before}{after}{line}/>"));
            }
            if was.indent_left != 0.0 || was.indent_right != 0.0 || was.indent_first != 0.0 {
                let first = if was.indent_first >= 0.0 { format!(r#" w:firstLine="{}""#, util::pt_to_twips(was.indent_first)) } else { format!(r#" w:hanging="{}""#, util::pt_to_twips(-was.indent_first)) };
                old.push_str(&format!(r#"<w:ind w:left="{}" w:right="{}"{first}/>"#, util::pt_to_twips(was.indent_left), util::pt_to_twips(was.indent_right)));
            }
            if !was.align.is_empty() {
                let jc = match was.align.as_str() {
                    "center" => "center",
                    "right" => "right",
                    "justify" => "both",
                    "distribute" | "divide" => "distribute",
                    _ => "left",
                };
                old.push_str(&format!(r#"<w:jc w:val="{jc}"/>"#));
            }
            ppr.push_str(&format!(r#"<w:pPrChange w:id="{}" w:author="{}" w:date="{}"><w:pPr>{old}</w:pPr></w:pPrChange>"#, self.next_change(), esc(&was.author), esc(&date_or_now(&was.date))));
        }
        if !ppr.is_empty() {
            out.push_str(&format!("<w:pPr>{ppr}</w:pPr>"));
        }
        let bookmark = if p.heading_level().is_some() || !p.bookmark.is_empty() { Some(bookmark_name(&super::heading_id(p, index))) } else { None };
        let own_mark = self.bookmark_id;
        if let Some(name) = &bookmark {
            out.push_str(&format!(r#"<w:bookmarkStart w:id="{own_mark}" w:name="{}"/>"#, esc(name)));
            self.bookmark_id += 1;
        }
        if let Some(checked) = p.list.as_ref().and_then(|l| l.checked) {
            out.push_str(&format!(r#"<w:r><w:t xml:space="preserve">{} </w:t></w:r>"#, if checked { "☑" } else { "☐" }));
        }
        self.inlines(out, part, &p.inlines);
        if bookmark.is_some() {
            out.push_str(&format!(r#"<w:bookmarkEnd w:id="{own_mark}"/>"#));
        }
        out.push_str("</w:p>");
    }

    /// Where a bookmark begins or ends (marks.rs). One that never ends, or never began, is left out.
    fn bookmark_mark(&mut self, out: &mut String, field: &str) {
        if let Some(name) = crate::marks::begins(field) {
            let end = format!("bme:{name}");
            let ends = self.doc.paragraphs().iter().any(|p| p.inlines.iter().any(|i| matches!(i, Inline::Field { field } if *field == end)));
            if ends && !self.bookmarks.iter().any(|b| b.1 == name) {
                out.push_str(&format!(r#"<w:bookmarkStart w:id="{}" w:name="{}"/>"#, self.bookmark_id, esc(&bookmark_name(name))));
                self.bookmarks.push((self.bookmark_id, name.to_string()));
                self.bookmark_id += 1;
            }
        } else if let Some(k) = crate::marks::ends(field).and_then(|name| self.bookmarks.iter().position(|b| b.1 == name)) {
            let (id, _) = self.bookmarks.remove(k);
            out.push_str(&format!(r#"<w:bookmarkEnd w:id="{id}"/>"#));
        }
    }

    fn close_comment(&mut self, out: &mut String) {
        if let Some(id) = self.open_comment.take() {
            if let Some(n) = self.comment_ids.get(&id) {
                out.push_str(&crate::commentx::docx_range_end(*n));
            }
        }
    }

    fn inlines(&mut self, out: &mut String, part: &mut Part, list: &[Inline]) {
        let joined = object::grouped(list);
        let list = joined.as_deref().unwrap_or(list);
        let mut open: Option<&Control> = None;
        for (index, inline) in list.iter().enumerate() {
            let control = super::html::control_at(list, index);
            if control != open {
                if let Some(o) = open {
                    out.push_str(if o.legacy { wordml::FORM_END } else { wordml::CONTROL_END });
                }
                if let Some(c) = control {
                    let value: String = list[index..].iter().map_while(|i| if let Inline::Text(t) = i { t.marks.control.as_deref().filter(|o| *o == c).map(|_| t.text.as_str()) } else { None }).collect();
                    out.push_str(&if c.legacy { wordml::form_field_start(c, &value) } else { wordml::control_start(c, &value) });
                    if !c.prompt.is_empty() && c.kind != "checkbox" && !self.prompts.contains(&c.prompt) {
                        self.prompts.push(c.prompt.clone());
                    }
                }
                open = control;
            }
            let comment = match inline {
                Inline::Text(run) => run.marks.comment.clone(),
                _ => String::new(),
            };
            if self.open_comment.as_deref().unwrap_or("") != comment {
                self.close_comment(out);
                if !comment.is_empty() {
                    if let Some(n) = self.comment_ids.get(&comment) {
                        out.push_str(&crate::commentx::docx_range_start(*n));
                        self.open_comment = Some(comment.clone());
                    }
                }
            }
            match inline {
                // An older form field's check box is drawn by its field; an empty text field shows five spaces.
                Inline::Text(_) if control.is_some_and(|c| c.legacy && c.kind == "checkbox") => {}
                Inline::Text(run) if control.is_some_and(|c| c.legacy && c.empty) => {
                    let blank = TextRun { text: "\u{2002}".repeat(5), marks: Marks { control: None, ..run.marks.clone() } };
                    if !list[..index].iter().rev().take_while(|i| matches!(i, Inline::Text(t) if t.marks.control.as_deref() == control)).any(|_| true) {
                        self.run(out, part, &blank);
                    }
                }
                Inline::Text(run) => self.run(out, part, run),
                Inline::Image(image) => {
                    let xml = self.embedded(part, image).unwrap_or_else(|| self.image(part, image));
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
                        other if other.starts_with("cite:") => {
                            // A citation: a CITATION field showing its text (Word can update it).
                            if let Some((tag, pages)) = crate::citation::cite_field(other) {
                                let pages = if pages.is_empty() { String::new() } else { format!(r#" \p "{}""#, pages.replace('"', "")) };
                                let text = super::field_text(self.doc, other);
                                out.push_str(&format!(r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> CITATION {}{} \l 1033 </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t xml:space="preserve">{}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>"#, esc(tag), esc(&pages), esc(&text)));
                            }
                            continue;
                        }
                        other if crate::marks::is_mark(other) => {
                            self.bookmark_mark(out, other);
                            continue;
                        }
                        other if crate::model::editable_range(other).is_some() || other.starts_with("perme:") => {
                            // An editable range of a protected document.
                            if let Some((id, who)) = crate::model::editable_range(other) {
                                let who = if who == "everyone" { r#"w:edGrp="everyone""#.to_string() } else { format!(r#"w:ed="{}""#, esc(who)) };
                                out.push_str(&format!(r#"<w:permStart w:id="{}" {who}/>"#, esc(id)));
                            } else {
                                out.push_str(&format!(r#"<w:permEnd w:id="{}"/>"#, esc(&other[6..])));
                            }
                            continue;
                        }
                        other if crate::fieldcode::is_code(other) => {
                            if let Some((instr, result)) = crate::fieldcode::split(other) {
                                out.push_str(&code_field_xml(instr, result));
                            }
                            continue;
                        }
                        other if other.starts_with("var:") => {
                            let text = super::field_text(self.doc, other);
                            out.push_str(&format!(r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> DOCVARIABLE  "{}" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t xml:space="preserve">{}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>"#, esc(&other[4..]), esc(&text)));
                            continue;
                        }
                        other if other.starts_with("xe:") => {
                            // An index entry: an XE field, no text of its own.
                            if let Some((main, sub)) = super::index_entry(other) {
                                let entry = if sub.is_empty() { main } else { format!("{main}:{sub}") };
                                out.push_str(&format!(r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> XE "{}" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>"#, esc(&entry.replace('"', ""))));
                            }
                            continue;
                        }
                        other if crate::merge::is_merge_field(other) => {
                            out.push_str(&merge_field_xml(other));
                            continue;
                        }
                        // A table formula, with the number format it shows its result in.
                        other if other.starts_with("calc:") => {
                            if let Some((shown, format, formula)) = super::calc_parts(other) {
                                let format = if format.is_empty() { String::new() } else { format!(r##" \# "{}""##, format.replace('"', "'")) };
                                out.push_str(&format!(r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> {}{} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t xml:space="preserve">{}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>"#, esc(formula), esc(&format), esc(shown)));
                            }
                            continue;
                        }
                        // What a page hides and where its numbers start: a private field, shown by no one else.
                        other if other.starts_with("hide:") || other.starts_with("newnum:") => {
                            out.push_str(&format!(r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PRIVATE myomnidocs:{} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>"#, esc(other)));
                            continue;
                        }
                        other if other.starts_with("ta:") => {
                            // A citation of the table of authorities: a TA field, no text of its own.
                            if let Some((category, citation)) = super::authority_entry(other) {
                                out.push_str(&format!(r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TA \l "{}" \c {} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>"#, esc(&citation.replace('"', "")), category));
                            }
                            continue;
                        }
                        other => match super::seq_label(other) {
                            Some(label) => {
                                // A caption number: Word counts it again when fields are updated.
                                out.push_str(&format!(r#"<w:fldSimple w:instr=" SEQ {} \* ARABIC "><w:r><w:t>{}</w:t></w:r></w:fldSimple>"#, esc(label), esc(&super::seq_number(other))));
                                continue;
                            }
                            None => continue,
                        },
                    };
                    out.push_str(&format!(r#"<w:fldSimple w:instr=" {} "><w:r><w:t>{}</w:t></w:r></w:fldSimple>"#, esc(instr), esc(&super::field_text(self.doc, field))));
                }
                Inline::Equation { tex, place } => {
                    // A real DOCX equation; the exact TeX rides along in a comment for reading back.
                    use base64::Engine;
                    let keep = base64::engine::general_purpose::STANDARD.encode(tex.as_bytes());
                    // (And its script, letter size and colour, when it has them.)
                    let more = place.fx.as_ref().map(|f| base64::engine::general_purpose::STANDARD.encode(serde_json::to_string(f).unwrap_or_default())).map(|d| format!("<!--myomnidocs-eq:{d}-->")).unwrap_or_default();
                    let math = format!(r#"<m:oMath><!--myomnidocs-tex:{keep}-->{more}{}</m:oMath>"#, crate::math::to_omml(tex));
                    match place.wrap.as_str() {
                        // On its own lines: the DOCX layout's display equation, aligned as it is.
                        "topBottom" => {
                            let jc = match place.align.as_str() {
                                "left" => "left",
                                "right" => "right",
                                _ => "center",
                            };
                            // The DOCX layout shows an equation as a display equation only alone on its line: line breaks
                            // set it off from the text before and after it (MyOmniDocs drops them when reading).
                            let before = if index > 0 { DISPLAY_BREAK } else { "" };
                            let after = if index + 1 < list.len() { DISPLAY_BREAK } else { "" };
                            out.push_str(&format!(r#"{before}<m:oMathPara><m:oMathParaPr><m:jc m:val="{jc}"/></m:oMathParaPr>{math}</m:oMathPara>{after}"#));
                        }
                        // An equation is text in the DOCX layout: to float it goes into a text box of its own.
                        "square" | "behind" | "front" => {
                            let xml = self.equation_box(tex, place, &math);
                            out.push_str(&format!("<w:r>{xml}</w:r>"));
                        }
                        _ => out.push_str(&math),
                    }
                }
                Inline::Shape(shape) => {
                    let xml = if crate::drawx::is_drawn(shape) { self.drawn(part, shape) } else { self.shape(part, shape) };
                    out.push_str(&format!("<w:r>{xml}</w:r>"));
                }
            }
        }
        if let Some(o) = open {
            out.push_str(if o.legacy { wordml::FORM_END } else { wordml::CONTROL_END });
        }
        // (A range over several paragraphs: commentx.rs joins its pieces.)
        self.close_comment(out);
    }

    /// The run properties of marks (without the tracked change of their look).
    fn rpr_of(&self, m: &Marks) -> String {
        let mut rpr = String::new();
        if !m.link.is_empty() {
            rpr.push_str(r#"<w:rStyle w:val="Hyperlink"/>"#);
        } else if let Some(own) = m.x.style.strip_prefix("u-") {
            rpr.push_str(&format!(r#"<w:rStyle w:val="{}"/>"#, esc(own)));
        }
        if !m.x.asian_font.is_empty() {
            let latin = if m.font.is_empty() { String::new() } else { format!(r#" w:ascii="{f}" w:hAnsi="{f}" w:cs="{f}""#, f = esc(&m.font)) };
            rpr.push_str(&format!(r#"<w:rFonts{latin} w:eastAsia="{}"/>"#, esc(&m.x.asian_font)));
        } else if !m.font.is_empty() {
            rpr.push_str(&format!(r#"<w:rFonts w:ascii="{f}" w:hAnsi="{f}" w:eastAsia="{f}" w:cs="{f}"/>"#, f = esc(&m.font)));
        } else if m.code {
            rpr.push_str(r#"<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="D2Coding" w:cs="Consolas"/>"#);
        }
        if m.bold {
            rpr.push_str("<w:b/><w:bCs/>");
        } else if m.x.no_bold {
            rpr.push_str(r#"<w:b w:val="0"/><w:bCs w:val="0"/>"#);
        }
        if m.italic {
            rpr.push_str("<w:i/><w:iCs/>");
        } else if m.x.no_italic {
            rpr.push_str(r#"<w:i w:val="0"/><w:iCs w:val="0"/>"#);
        }
        if m.caps {
            rpr.push_str("<w:caps/>");
        }
        if m.small_caps {
            rpr.push_str("<w:smallCaps/>");
        }
        if m.x.double_strike {
            rpr.push_str("<w:dstrike/>");
        } else if m.strike {
            rpr.push_str("<w:strike/>");
        }
        if !m.color.is_empty() {
            rpr.push_str(&format!(r#"<w:color w:val="{}"/>"#, util::ooxml_color(&m.color)));
        } else if m.control.as_ref().is_some_and(|c| c.empty) {
            rpr.push_str(r#"<w:color w:val="808080"/>"#);
        }
        // (On manuscript paper the page's grid spaces the letters.)
        if m.spacing != 0.0 && self.doc.page.manuscript.is_none() {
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
            let color = if m.x.line_color.is_empty() { String::new() } else { format!(r#" w:color="{}""#, util::ooxml_color(&m.x.line_color)) };
            rpr.push_str(&format!(r#"<w:u w:val="{val}"{color}/>"#));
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
        rpr.push_str(&wordml::effect_rpr(&m.effect));
        let relief = wordml::relief_rpr(&m.effect);
        if !relief.is_empty() {
            rpr.push_str(relief);
            rpr = in_order(&rpr, RPR_ORDER);
        }
        if !m.x.is_empty() {
            rpr.push_str(&m.x.rpr());
            rpr.push_str(&m.x.rpr_w14());
            rpr = in_order(&rpr, RPR_ORDER);
        }
        rpr
    }

    fn run(&mut self, out: &mut String, part: &mut Part, run: &TextRun) {
        let m = &run.marks;
        let mut rpr = self.rpr_of(m);
        if let Some(was) = &m.x.was {
            // A tracked change of the look: the properties before it, last in the run's.
            let old = self.rpr_of(&was.marks);
            rpr.push_str(&format!(r#"<w:rPrChange w:id="{}" w:author="{}" w:date="{}"><w:rPr>{old}</w:rPr></w:rPrChange>"#, self.next_change(), esc(&was.author), esc(&date_or_now(&was.date))));
        }
        let deleted = m.del.is_some();
        let mut xml = String::new();
        // Keep tabs and line breaks in the text as DOCX elements.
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
        if (!m.enclose.is_empty() || m.stack) && !deleted {
            r = wordml::enclosed(m, &run.text, &rpr);
        }
        if !m.ruby.is_empty() && !deleted {
            let size = if m.size > 0.0 { m.size } else if self.doc.look.font_size > 0.0 { self.doc.look.font_size } else { 11.0 };
            r = wordml::ruby(m, &r, &rpr, size);
        }
        for (change, tag, moved) in [(&m.del, "del", "moveFrom"), (&m.ins, "ins", "moveTo")] {
            let Some(change) = change else { continue };
            let (author, date) = (esc(&change.author), esc(&date_or_now(&change.date)));
            if change.moved.is_empty() {
                r = format!(r#"<w:{tag} w:id="{}" w:author="{author}" w:date="{date}">{r}</w:{tag}>"#, self.next_change());
            } else {
                // A move: the text between the range marks of its name.
                let (range, id) = (self.next_change(), self.next_change());
                r = format!(r#"<w:{moved}RangeStart w:id="{range}" w:name="{}" w:author="{author}" w:date="{date}"/><w:{moved} w:id="{id}" w:author="{author}" w:date="{date}">{r}</w:{moved}><w:{moved}RangeEnd w:id="{range}"/>"#, esc(&change.moved));
            }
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

    /// A picture; a chart, diagram or drawing kept with it goes in as the object itself, the
    /// picture as the fallback for programs that cannot show the object.
    fn image(&mut self, part: &mut Part, image: &Image) -> String {
        let Some((requires, object)) = self.graphic(part, image) else { return self.picture(part, image) };
        let picture = if image.src.is_empty() { String::new() } else { self.picture(part, image) };
        if picture.is_empty() {
            return object;
        }
        format!(r#"<mc:AlternateContent><mc:Choice Requires="{requires}">{object}</mc:Choice><mc:Fallback>{picture}</mc:Fallback></mc:AlternateContent>"#)
    }

    /// The chart (with its data as an embedded workbook), diagram (its five parts) or drawing (a
    /// group of shapes) of a picture, and the namespace prefix a program needs to show it.
    fn graphic(&mut self, part: &mut Part, image: &Image) -> Option<(&'static str, String)> {
        let g = image.graphic.as_ref()?;
        let (w, h) = image_extent(image);
        const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
        let (requires, graphic, name) = match g.kind.as_str() {
            "drawing" => ("wpg", graphics::drawing_docx(&g.data, w, h), if graphics::is_ink(&g.data) { "Ink" } else { "Drawing" }),
            "wordart" => ("wps", wordml::art_docx(&g.data, w, h), "Decorative text"),
            "chart" => {
                let hooks = graphics::hooks()?;
                let mut xml = (hooks.chart_xml)(&g.data)?;
                self.charts += 1;
                let n = self.charts;
                if let Some(book) = (hooks.chart_workbook)(&g.data) {
                    if let Some(at) = xml.rfind("<c:extLst>").or_else(|| xml.rfind("</c:chartSpace>")) {
                        xml.insert_str(at, r#"<c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData>"#);
                        self.files.push((format!("word/embeddings/chart{n}-data.xlsx"), book, None));
                        let rels = format!(
                            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{}" Target="../embeddings/chart{n}-data.xlsx"/></Relationships>"#,
                            graphics::REL_PACKAGE
                        );
                        self.files.push((format!("word/charts/_rels/chart{n}.xml.rels"), rels.into_bytes(), None));
                    }
                }
                self.files.push((format!("word/charts/chart{n}.xml"), xml.into_bytes(), Some(graphics::CT_CHART)));
                let id = part.rel(graphics::REL_CHART, &format!("charts/chart{n}.xml"), false);
                ("c", format!(r#"<a:graphic xmlns:a="{A}"><a:graphicData uri="{0}"><c:chart xmlns:c="{0}" r:id="{id}"/></a:graphicData></a:graphic>"#, graphics::URI_CHART), "Chart")
            }
            "diagram" => {
                let hooks = graphics::hooks()?;
                let n = self.diagrams + 1;
                let parts = (hooks.diagram_parts)(&g.data, w as f64 / 12700.0, h as f64 / 12700.0, "\u{1}drawing-rel", n * 16)?;
                self.diagrams = n;
                let names = ["data", "layout", "quickStyle", "colors", "drawing"];
                let kinds = [graphics::REL_DGM_DATA, graphics::REL_DGM_LAYOUT, graphics::REL_DGM_STYLE, graphics::REL_DGM_COLORS, graphics::REL_DGM_DRAWING];
                let ids: Vec<String> = (0..5).map(|i| part.rel(kinds[i], &format!("diagrams/{}{n}.xml", names[i]), false)).collect();
                for (i, xml) in parts.into_iter().enumerate() {
                    let xml = if i == 0 { xml.replace("\u{1}drawing-rel", &ids[4]) } else { xml };
                    self.files.push((format!("word/diagrams/{}{n}.xml", names[i]), xml.into_bytes(), Some(graphics::CT_DGM[i])));
                }
                (
                    "dgm",
                    format!(r#"<a:graphic xmlns:a="{A}"><a:graphicData uri="{0}"><dgm:relIds xmlns:dgm="{0}" r:dm="{1}" r:lo="{2}" r:qs="{3}" r:cs="{4}"/></a:graphicData></a:graphic>"#, graphics::URI_DIAGRAM, ids[0], ids[1], ids[2], ids[3]),
                    "Diagram",
                )
            }
            _ => return None,
        };
        let id = self.drawing_id;
        self.drawing_id += 1;
        let doc_pr = format!(r#"<wp:docPr id="{id}" name="{name} {id}" descr="{}"/><wp:cNvGraphicFramePr/>"#, alt_xml(&image.alt));
        let (wrap, align) = image.placement();
        let place = Place::new(wrap, align, image.x, image.y, image.dist);
        Some((requires, placed_drawing(id, w, h, &doc_pr, &graphic, &place, &image.fx)))
    }

    /// An embedded file as an object of its program, with the picture that stands for it.
    fn embedded(&mut self, part: &mut Part, image: &Image) -> Option<String> {
        let e = crate::embedded::of(image)?;
        let (_, look, ext) = crate::officeart::plain_picture(&image.src)
            .or_else(|| crate::officeart::calls(image).map(|(kind, b)| (String::new(), b, kind)))
            .or_else(|| crate::officeart::plain_picture(&crate::embedded::icon()))?;
        let preview = self.media_name(&util::data_url(&look, &format!("picture.{ext}")))?;
        let preview = part.rel("image", &format!("media/{preview}"), false);
        self.embedded += 1;
        let n = self.embedded;
        // (Office files stand in the package as they are, anything else as a storage.)
        let (name, bytes, kind, rel) = match e.plain() {
            Some((ext, data)) => (format!("file{n}.{ext}"), data.to_vec(), Some(crate::embedded::content_type(&ext)), "package"),
            None => (format!("oleObject{n}.bin"), e.storage.clone(), None, "oleObject"),
        };
        self.files.push((format!("word/embeddings/{name}"), bytes, kind));
        let id = part.rel(rel, &format!("embeddings/{name}"), false);
        let (w, h) = image_extent(image);
        let (w, h) = (w as f32 / 12700.0, h as f32 / 12700.0);
        let shape = format!("_x0000_i{}", 1024 + n);
        let kind = if n == 1 { r##"<v:shapetype id="_x0000_t75" coordsize="21600,21600" o:spt="75" o:preferrelative="t" path="m,l,21600r21600,l21600,xe" filled="f" stroked="f"><v:stroke joinstyle="miter"/><v:path o:extrusionok="f" gradientshapeok="t" o:connecttype="rect"/><o:lock v:ext="edit" aspectratio="t"/></v:shapetype>"## } else { "" };
        let (place, wrapping) = vml_place(image, n);
        Some(format!(
            r##"<w:object w:dxaOrig="{}" w:dyaOrig="{}">{kind}<v:shape id="{shape}" type="#_x0000_t75" alt="{}" style="{place}width:{}pt;height:{}pt" o:ole=""><v:imagedata r:id="{preview}" o:title="{}"/>{wrapping}</v:shape><o:OLEObject Type="Embed" ProgID="{}" ShapeID="{shape}" DrawAspect="{}" ObjectID="_{}" r:id="{id}"/></w:object>"##,
            util::pt_to_twips(w),
            util::pt_to_twips(h),
            alt_xml(&image.alt),
            util::round2(w),
            util::round2(h),
            esc(e.name()),
            esc(&e.prog),
            if e.as_icon { "Icon" } else { "Content" },
            1_700_000_000 + n
        ))
    }

    fn picture(&mut self, part: &mut Part, image: &Image) -> String {
        let Some(name) = self.media_name(&image.src) else {
            // Linked (not embedded) picture: an external relationship.
            if image.src.is_empty() {
                return String::new();
            }
            let id = part.rel("image", &image.src, true);
            return self.drawing(part, &format!(r#"<a:blip r:link="{id}"/>"#), image, "");
        };
        let id = part.rel("image", &format!("media/{name}"), false);
        let blip = format!(r#"<a:blip r:embed="{id}">{}</a:blip>"#, image.fx.blip_effects());
        // The picture as it was before a colour was taken out of it stays in the file.
        let original = self.media_name(&image.fx.original).map(|name| part.rel("image", &format!("media/{name}"), false)).unwrap_or_default();
        self.drawing(part, &blip, image, &original)
    }

    fn drawing(&mut self, part: &mut Part, blip: &str, image: &Image, original: &str) -> String {
        let own = self.own(part, &image.fx, original, &object::aside(&image.align, (image.x, image.y), &image.fx));
        let (w, h) = image_extent(image);
        let id = self.drawing_id;
        self.drawing_id += 1;
        let graphic = format!(
            r#"<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">{}</a:graphicData></a:graphic>"#,
            pic_xml(id, blip, image, (0, 0), "")
        );
        let doc_pr = format!(
            r#"<wp:docPr id="{id}" name="Picture {id}" descr="{}">{}</wp:docPr><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>"#,
            alt_xml(&image.alt),
            own
        );
        // Hidden (the selection pane): kept, not shown.
        let doc_pr = if image.fx.hidden { doc_pr.replacen("<wp:docPr ", r#"<wp:docPr hidden="1" "#, 1) } else { doc_pr };
        let (wrap, align) = image.placement();
        let place = Place::new(wrap, align, image.x, image.y, image.dist);
        placed_drawing(id, w, h, &doc_pr, &graphic, &place, &image.fx)
    }

    /// A floating equation: a text box with no fill and no line that holds only the equation (MyOmniDocs
    /// reads such a box back as the equation, placed as the box is).
    fn equation_box(&mut self, tex: &str, place: &Place, math: &str) -> String {
        let id = self.drawing_id;
        self.drawing_id += 1;
        // The box's size until the DOCX layout fits it to the equation (spAutoFit): about one line, as wide as the TeX.
        let tall = tex.contains("\\frac") || tex.contains("\\begin") || tex.contains("\\sum") || tex.contains("\\int");
        let w = util::pt_to_emu((tex.chars().count() as f32 * 6.0).clamp(24.0, 420.0));
        let h = util::pt_to_emu(if tall { 40.0 } else { 22.0 });
        let doc_pr = format!(r#"<wp:docPr id="{id}" name="Equation {id}"/><wp:cNvGraphicFramePr/>"#);
        let graphic = format!(
            r#"<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{w}" cy="{h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></wps:spPr><wps:txbx><w:txbxContent><w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr>{math}</w:p></w:txbxContent></wps:txbx><wps:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:spAutoFit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic>"#
        );
        placed_drawing(id, w, h, &doc_pr, &graphic, place, &Default::default())
    }

    fn shape(&mut self, part: &mut Part, shape: &Shape) -> String {
        let own = self.own(part, &shape.fx, "", "");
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
        // The text as MyOmniDocs (and the OpenDocument file) has it: single lines, no space around them
        // (the DOCX layout's 1.15 lines put a second line out of a small shape).
        let link = if shape.kind == "textbox" { self.box_links.get(&shape.name).cloned() } else { None };
        let own_text = link.as_ref().map(|l| l.2.clone()).unwrap_or_else(|| shape.text.clone());
        let text: String = own_text.split('\n').map(|line| format!(r#"<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#, esc(line))).collect();
        // A shape whose preset keeps its text in a narrow middle (diamond, triangle, star, ...) goes
        // as its own outline with a text area the shape's full width: Word clips the text to the
        // preset's area ("iamon"), where the OpenDocument reader lets a word run past it.
        let drawn = drawn_outline(&shape.kind, h);
        let name = drawn.as_ref().map_or("Shape", |d| d.0);
        let geometry = drawn.map_or_else(|| format!(r#"<a:prstGeom prst="{prst}"><a:avLst/></a:prstGeom>"#), |d| d.1);
        let doc_pr = if link.is_some() { format!(r#"<wp:docPr id="{id}" name="{}">{}</wp:docPr><wp:cNvGraphicFramePr/>"#, esc(&shape.name), own) } else { format!(r#"<wp:docPr id="{id}" name="{name} {id}">{}</wp:docPr><wp:cNvGraphicFramePr/>"#, own) };
        let doc_pr = if shape.fx.hidden { doc_pr.replacen("<wp:docPr ", r#"<wp:docPr hidden="1" "#, 1) } else { doc_pr };
        let content = match &link {
            Some((chain, 0, _)) => format!(r#"<wps:txbx id="{chain}"><w:txbxContent>{text}</w:txbxContent></wps:txbx>"#),
            Some((chain, seq, _)) => format!(r#"<wps:linkedTxbx id="{chain}" seq="{seq}"/>"#),
            None => format!(r#"<wps:txbx><w:txbxContent>{text}</w:txbxContent></wps:txbx>"#),
        };
        // A text box is a rectangle marked as one (as the DOCX layout marks its own).
        let txbox = if shape.kind == "textbox" { r#" txBox="1""# } else { "" };
        // The DOCX layout's own margins (7.2pt a side) leave a word no room in a small shape: the DOCX layout breaks it and
        // pushes lines out. A text box has a frame's 3pt padding; a drawn shape none, its words whole.
        // (Not wrap="none": Word shrinks an in-line shape to such text.)
        let body = if shape.kind == "textbox" { r#"<wps:bodyPr lIns="38100" tIns="38100" rIns="38100" bIns="38100" anchor="ctr"><a:noAutofit/></wps:bodyPr>"# } else { r#"<wps:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:noAutofit/></wps:bodyPr>"# };
        let graphic = format!(
            r#"<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr{txbox}/><wps:spPr><a:xfrm{turn}><a:off x="0" y="0"/><a:ext cx="{w}" cy="{h}"/></a:xfrm>{geometry}{fill}{line}{shadow}</wps:spPr>{content}{body}</wps:wsp></a:graphicData></a:graphic>"#,
            turn = shape.fx.xfrm(),
            shadow = shape.fx.effects_xml()
        );
        // An older shape with only a left / right float: square on that side.
        let place = if shape.place.is_inline() && (shape.float == "left" || shape.float == "right") { Place::new("square", &shape.float, 0.0, 0.0, 6.0) } else { shape.place.clone() };
        placed_drawing(id, w, h, &doc_pr, &graphic, &place, &shape.fx)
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
        // A style of the gallery is a real table style of the file (tablestyle.rs), its parts switched on and off.
        let look = crate::tablestyle::get(&t.style);
        let (style, borders, look) = match &look {
            Some(s) => (format!(r#"<w:tblStyle w:val="{}"/>"#, crate::tablestyle::docx_id(&t.style)), crate::tablestyle::docx_borders(&t.borders, &s.line), crate::tablestyle::docx_look(&crate::tablestyle::look_of(t, s))),
            None => (style.to_string(), borders, r#"<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>"#.to_string()),
        };
        let jc = match t.align.as_str() {
            "center" => r#"<w:jc w:val="center"/>"#,
            "right" => r#"<w:jc w:val="right"/>"#,
            _ => "",
        };
        let caption = if t.caption.is_empty() { String::new() } else { format!(r#"<w:tblCaption w:val="{}"/>"#, esc(&t.caption)) };
        let floating = if t.wrap == "square" {
            let d = util::pt_to_twips(t.dist.max(0.0));
            let side = if t.align == "right" { "right" } else { "left" };
            let (left, right) = if side == "right" { (d, 0) } else { (0, d) };
            format!(r#"<w:tblpPr w:leftFromText="{left}" w:rightFromText="{right}" w:topFromText="0" w:bottomFromText="{d}" w:vertAnchor="text" w:horzAnchor="margin" w:tblpXSpec="{side}" w:tblpY="1"/><w:tblOverlap w:val="never"/>"#)
        } else {
            String::new()
        };
        let jc = if floating.is_empty() { jc } else { "" };
        let (inset, cell_mar) = t.x.tblpr();
        let alt = if t.x.alt.is_empty() { String::new() } else { format!(r#"<w:tblDescription w:val="{}"/>"#, esc(&t.x.alt)) };
        out.push_str(&format!(r#"<w:tbl><w:tblPr>{style}{floating}<w:tblW w:w="0" w:type="auto"/>{jc}{inset}{borders}<w:tblLayout w:type="fixed"/>{cell_mar}{look}{caption}{alt}</w:tblPr><w:tblGrid>"#));
        for w in &widths {
            out.push_str(&format!(r#"<w:gridCol w:w="{}"/>"#, util::pt_to_twips(*w)));
        }
        out.push_str("</w:tblGrid>");
        // Columns covered by a cell from a row above: (rows left, colspan, shading).
        let mut covered: Vec<Option<(u32, u32, String, Vec<String>)>> = vec![None; columns];
        for (row_index, row) in t.rows.iter().enumerate() {
            out.push_str("<w:tr>");
            let header = (row_index as u32) < t.header_rows;
            if header || row.height > 0.0 || t.x.keep_rows {
                out.push_str("<w:trPr>");
                if t.x.keep_rows {
                    out.push_str("<w:cantSplit/>");
                }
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
                if let Some((left, span, shading, borders)) = covered[column].clone() {
                    let width: f32 = widths[column..(column + span as usize).min(columns)].iter().sum();
                    out.push_str(&format!(r#"<w:tc><w:tcPr><w:tcW w:w="{}" w:type="dxa"/>{}<w:vMerge/>{}{}</w:tcPr><w:p/></w:tc>"#, util::pt_to_twips(width), grid_span(span), cell_borders(&borders), shading));
                    covered[column] = if left > 1 { Some((left - 1, span, shading, borders)) } else { None };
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
                    covered[column] = Some((cell.rowspan - 1, span, cell.x.shd(&cell.shading), cell.borders.clone()));
                }
                let diagonals = cell.x.diagonals();
                let sides = cell_borders(&cell.borders);
                tcpr.push_str(&match (diagonals.is_empty(), sides.strip_suffix("</w:tcBorders>")) {
                    (true, _) => sides,
                    (false, Some(open)) => format!("{open}{diagonals}</w:tcBorders>"),
                    (false, None) => format!("<w:tcBorders>{diagonals}</w:tcBorders>"),
                });
                tcpr.push_str(&cell.x.shd(&cell.shading));
                tcpr.push_str(&cell.x.tcpr());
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

    fn notes_xml(&mut self, kind: &str, notes: &[Note]) -> Option<String> {
        if notes.is_empty() {
            return None;
        }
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
            self.files.push((format!("word/_rels/{kind}s.xml.rels"), part.xml(&[]).into_bytes(), None));
        }
        Some(out)
    }

    /// The numberings, and the relationships of the pictures their bullets have.
    fn numbering_xml(&mut self) -> (String, Part) {
        let mut part = Part::default();
        let mut out = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering {NS}>"#);
        let mut pictures: Vec<String> = Vec::new();
        for (_, format) in self.numbering.iter().flat_map(|d| &d.levels) {
            if crate::pagex::bullet_picture(format).is_some() && !pictures.contains(format) {
                pictures.push(format.clone());
            }
        }
        for (k, format) in pictures.iter().enumerate() {
            let Some(name) = crate::pagex::bullet_picture(format).and_then(|src| self.media_name(src)) else { continue };
            let id = part.rel("image", &format!("media/{name}"), false);
            out.push_str(&format!(r#"<w:numPicBullet w:numPicBulletId="{k}"><w:pict><v:shape id="_x0000_i{}" style="width:10pt;height:10pt" o:bullet="t"><v:imagedata r:id="{id}" o:title=""/></v:shape></w:pict></w:numPicBullet>"#, 1025 + k));
        }
        for (index, def) in self.numbering.iter().enumerate() {
            out.push_str(&format!(r#"<w:abstractNum w:abstractNumId="{index}"><w:multiLevelType w:val="hybridMultilevel"/>"#));
            for level in 0..9usize {
                let (ordered, format) = def.levels.get(level).filter(|(_, f)| !f.is_empty()).cloned().unwrap_or_else(|| {
                    let ordered = def.levels.first().map(|(o, _)| *o).unwrap_or(false);
                    let format = if ordered { ["decimal", "lower-alpha", "lower-roman"][level % 3] } else { ["disc", "circle", "square"][level % 3] };
                    (ordered, format.to_string())
                });
                let (base, own) = crate::pagex::list_parts(&format);
                let picture = pictures.iter().position(|p| *p == format).map(|k| format!(r#"<w:lvlPicBulletId w:val="{k}"/>"#)).unwrap_or_default();
                let (num_fmt, text) = if !picture.is_empty() {
                    ("bullet", "\u{F0B7}".to_string())
                } else if ordered {
                    let text = match own {
                        Some(own) => own.to_string(),
                        None if base.starts_with("circled") => format!("%{}", level + 1),
                        None => format!("%{}.", level + 1),
                    };
                    (crate::pagex::word_format(base), text)
                } else if let Some(own) = own {
                    ("bullet", own.to_string())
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
                    r#"<w:lvl w:ilvl="{level}"><w:start w:val="{start}"/><w:numFmt w:val="{num_fmt}"/><w:lvlText w:val="{}"/>{picture}<w:lvlJc w:val="left"/><w:pPr><w:ind w:left="{}" w:hanging="360"/></w:pPr>{}</w:lvl>"#,
                    esc(&text),
                    720 * (level + 1),
                    if picture.is_empty() { "" } else { r#"<w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" w:hint="default"/></w:rPr>"# }
                ));
            }
            out.push_str("</w:abstractNum>");
        }
        // The headings' numbers (the heading styles name them).
        let outline = &self.doc.look.x.outline;
        if !outline.is_empty() {
            out.push_str(&crate::pagex::outline_xml(outline, self.numbering.len()));
        }
        for index in 0..self.numbering.len() + usize::from(!outline.is_empty()) {
            let id = if index == self.numbering.len() { OUTLINE_NUM } else { index + 1 };
            out.push_str(&format!(r#"<w:num w:numId="{id}"><w:abstractNumId w:val="{index}"/></w:num>"#));
        }
        out.push_str("</w:numbering>");
        (out, part)
    }
}

/// The numbering the heading styles name.
const OUTLINE_NUM: usize = 9000;

/// A merge field as a word processor keeps it: MERGEFIELD, MERGEREC, NEXT, or IF with a MERGEFIELD inside.
/// A kept field (fieldcode.rs): begin, its instruction (fields nested in it as fields of their own),
/// separate, the result it shows, end.
fn code_field_xml(instr: &str, result: &str) -> String {
    let run = |inner: &str| format!("<w:r>{inner}</w:r>");
    let mut out = run(r#"<w:fldChar w:fldCharType="begin"/>"#);
    let mut text = String::new();
    let flush = |out: &mut String, text: &mut String| {
        if !text.is_empty() {
            out.push_str(&run(&format!(r#"<w:instrText xml:space="preserve">{}</w:instrText>"#, esc(text))));
            text.clear();
        }
    };
    text.push(' ');
    for c in instr.chars() {
        match c {
            '\u{2}' => {
                flush(&mut out, &mut text);
                out.push_str(&run(r#"<w:fldChar w:fldCharType="begin"/>"#));
                text.push(' ');
            }
            '\u{3}' => {
                text.push(' ');
                flush(&mut out, &mut text);
                out.push_str(&run(r#"<w:fldChar w:fldCharType="end"/>"#));
            }
            c => text.push(c),
        }
    }
    text.push(' ');
    flush(&mut out, &mut text);
    out.push_str(&run(r#"<w:fldChar w:fldCharType="separate"/>"#));
    if !result.is_empty() {
        out.push_str(&run(&format!(r#"<w:t xml:space="preserve">{}</w:t>"#, esc(result))));
    }
    out.push_str(&run(r#"<w:fldChar w:fldCharType="end"/>"#));
    out
}

fn merge_field_xml(field: &str) -> String {
    let quote = |name: &str| if name.contains(' ') { format!("\"{}\"", name.replace('"', "")) } else { name.to_string() };
    let complex = |instr: &str, result: &str| {
        format!(
            r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> {} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t xml:space="preserve">{}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>"#,
            esc(instr),
            esc(result)
        )
    };
    if let Some(name) = field.strip_prefix("merge:") {
        return complex(&format!(r#"MERGEFIELD {} \* MERGEFORMAT"#, quote(name)), &format!("«{name}»"));
    }
    if field == "mergerec" {
        return complex("MERGEREC", "«#»");
    }
    if field == "mergenext" {
        return r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> NEXT </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>"#.to_string();
    }
    let Some(f) = crate::merge::IfField::parse(field) else { return String::new() };
    let (op, value) = f.word_parts();
    let q = |s: &str| format!("\"{}\"", s.replace('"', "'"));
    format!(
        r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> IF </w:instrText></w:r>{}<w:r><w:instrText xml:space="preserve"> {} {} {} {} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t xml:space="preserve">{}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>"#,
        complex(&format!(r#"MERGEFIELD {}"#, quote(&f.field)), &format!("«{}»", f.field)),
        esc(op.as_str()),
        esc(&q(&value)),
        esc(&q(&f.then)),
        esc(&q(&f.otherwise)),
        esc(&f.then)
    )
}

/// A cell's own borders.
fn cell_borders(borders: &[String]) -> String {
    use crate::cellborders::{parts, BOTTOM, LEFT, RIGHT, TOP};
    let mut out = String::new();
    for (name, side) in [("top", TOP), ("left", LEFT), ("bottom", BOTTOM), ("right", RIGHT)] {
        let Some(border) = borders.get(side).filter(|b| !b.is_empty()) else { continue };
        out.push_str(&match parts(border) {
            None => format!(r#"<w:{name} w:val="nil"/>"#),
            Some((width, style, color)) => format!(
                r#"<w:{name} w:val="{}" w:sz="{}" w:space="0" w:color="{}"/>"#,
                match style { "dashed" => "dashed", "dotted" => "dotted", "double" => "double", _ => "single" },
                ((width * 8.0).round() as u32).clamp(2, 96),
                util::ooxml_color(&color)
            ),
        });
    }
    if out.is_empty() { out } else { format!("<w:tcBorders>{out}</w:tcBorders>") }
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

// ───────────────────────── the user's style changes in styles.xml

/// The order of a paragraph's properties in the DOCX layout's schema.
const PPR_ORDER: &[&str] = &[
    "pStyle", "keepNext", "keepLines", "pageBreakBefore", "framePr", "widowControl", "numPr", "suppressLineNumbers", "pBdr", "shd", "tabs", "suppressAutoHyphens", "kinsoku", "wordWrap",
    "overflowPunct", "topLinePunct", "autoSpaceDE", "autoSpaceDN", "bidi", "adjustRightInd", "snapToGrid", "spacing", "ind", "contextualSpacing", "mirrorIndents", "suppressOverlap", "jc",
    "textDirection", "textAlignment", "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr", "sectPr", "pPrChange",
];
/// The order of a run's properties in the DOCX layout's schema.
const RPR_ORDER: &[&str] = &[
    "rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "smallCaps", "strike", "dstrike", "outline", "shadow", "emboss", "imprint", "noProof", "snapToGrid", "vanish", "webHidden", "color",
    "spacing", "w", "kern", "position", "sz", "szCs", "highlight", "u", "effect", "bdr", "shd", "fitText", "vertAlign", "rtl", "cs", "em", "lang", "eastAsianLayout", "specVanish", "oMath",
];
/// What comes after the properties in a style.
const AFTER_PROPS: &[&str] = &["tblPr", "trPr", "tcPr", "tblStylePr"];

/// Properties put in the order of the schema (those it does not name stay last, as they came).
fn in_order(props: &str, order: &[&str]) -> String {
    let wrapped = format!("<r {NS}>{props}</r>");
    let Ok(parsed) = util::parse_xml(&wrapped) else { return props.to_string() };
    let rank = |n: util::Node| {
        if n.tag_name().namespace().is_some_and(|ns| ns.ends_with("2010/wordml")) { order.len() } else { order.iter().position(|o| *o == n.tag_name().name()).unwrap_or(order.len()) }
    };
    let mut list: Vec<(usize, &str)> = parsed.root_element().children().filter(|n| n.is_element()).map(|n| (rank(n), &wrapped[n.range()])).collect();
    list.sort_by_key(|(rank, _)| *rank);
    list.into_iter().map(|(_, x)| x).collect()
}

/// Puts the user's changes (Modify style) into the built-in style definitions, the user's own styles
/// after them, and the headings' numbers.
pub(crate) fn apply_style_specs(mut xml: String, doc: &Document) -> String {
    for spec in doc.styles.iter().filter(|s| s.is_own()) {
        let char = spec.kind == "char";
        let word = |id: &str| StyleSpec::word_id(id).map(String::from).or_else(|| id.strip_prefix("u-").map(String::from));
        let base = if char { None } else { word(&spec.base).or_else(|| Some("Normal".into())) };
        let next = if char { None } else { word(&spec.next) };
        let element = format!(
            r#"<w:style w:type="{}" w:customStyle="1" w:styleId="{}"><w:name w:val="{}"/>{}{}<w:qFormat/></w:style>"#,
            if char { "character" } else { "paragraph" },
            esc(spec.id.trim_start_matches("u-")),
            esc(&spec.name),
            base.map(|b| format!(r#"<w:basedOn w:val="{}"/>"#, esc(&b))).unwrap_or_default(),
            next.map(|n| format!(r#"<w:next w:val="{}"/>"#, esc(&n))).unwrap_or_default()
        );
        if let (Some(merged), Some(at)) = (merge_style(&element, spec), xml.rfind("</w:styles>")) {
            xml.insert_str(at, &merged);
        }
    }
    for k in 0..doc.look.x.outline.len().min(6) {
        let marker = format!(r#" w:styleId="Heading{}""#, k + 1);
        if let Some(at) = xml.find(&marker).and_then(|s| xml[s..].find("<w:spacing").map(|e| s + e)) {
            xml.insert_str(at, &format!(r#"<w:numPr><w:ilvl w:val="{k}"/><w:numId w:val="{OUTLINE_NUM}"/></w:numPr>"#));
        }
    }
    for spec in doc.styles.iter().filter(|s| !s.is_empty()) {
        let Some(word) = StyleSpec::word_id(&spec.id) else { continue };
        let marker = format!(r#" w:styleId="{word}""#);
        let Some(at) = xml.find(&marker) else { continue };
        let Some(start) = xml[..at].rfind("<w:style ") else { continue };
        let Some(end) = xml[at..].find("</w:style>").map(|e| at + e + "</w:style>".len()) else { continue };
        if let Some(merged) = merge_style(&xml[start..end], spec) {
            xml.replace_range(start..end, &merged);
        }
    }
    xml
}

/// One style element with the changes merged into its pPr and rPr (in schema order).
fn merge_style(element: &str, spec: &StyleSpec) -> Option<String> {
    const OPEN: &str = r#"<r xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">"#;
    let wrapped = format!("{OPEN}{element}</r>");
    let parsed = util::parse_xml(&wrapped).ok()?;
    let style = parsed.root_element().children().find(|n| n.is_element())?;
    let raw = |n: util::Node| wrapped[n.range()].to_string();
    let start_tag = &element[..element.find('>')? + 1];
    let mut before = String::new();
    let mut after = String::new();
    let mut ppr: Vec<(String, String)> = Vec::new();
    let mut rpr: Vec<(String, String)> = Vec::new();
    for node in style.children().filter(|n| n.is_element()) {
        let name = node.tag_name().name();
        match name {
            "pPr" => ppr = node.children().filter(|n| n.is_element()).map(|n| (n.tag_name().name().to_string(), raw(n))).collect(),
            "rPr" => rpr = node.children().filter(|n| n.is_element()).map(|n| (n.tag_name().name().to_string(), raw(n))).collect(),
            _ if AFTER_PROPS.contains(&name) => after.push_str(&raw(node)),
            _ => before.push_str(&raw(node)),
        }
    }
    // Paragraph: alignment and spacing (the attributes not changed stay).
    if !spec.align.is_empty() {
        ppr.retain(|(n, _)| n != "jc");
        let jc = if spec.align == "justify" { "both" } else { spec.align.as_str() };
        ppr.push(("jc".into(), format!(r#"<w:jc w:val="{jc}"/>"#)));
    }
    if spec.space_before.is_some() || spec.space_after.is_some() || spec.line_height.is_some() {
        let old = style.descendants().find(|n| n.tag_name().name() == "spacing" && n.parent().is_some_and(|p| p.tag_name().name() == "pPr"));
        let keep = |name: &str| old.and_then(|n| util::attr(n, name)).map(String::from);
        let mut attrs = Vec::new();
        if let Some(v) = spec.space_before.map(|v| util::pt_to_twips(v).to_string()).or_else(|| keep("before")) {
            attrs.push(format!(r#"w:before="{v}""#));
        }
        if let Some(v) = spec.space_after.map(|v| util::pt_to_twips(v).to_string()).or_else(|| keep("after")) {
            attrs.push(format!(r#"w:after="{v}""#));
        }
        match spec.line_height {
            Some(v) => attrs.push(format!(r#"w:line="{}" w:lineRule="auto""#, (v * 240.0).round() as i32)),
            None => {
                if let Some(line) = keep("line") {
                    attrs.push(format!(r#"w:line="{line}" w:lineRule="{}""#, keep("lineRule").unwrap_or_else(|| "auto".into())));
                }
            }
        }
        ppr.retain(|(n, _)| n != "spacing");
        ppr.push(("spacing".into(), format!("<w:spacing {}/>", attrs.join(" "))));
    }
    if spec.indent_left.is_some() || spec.indent_first.is_some() {
        let first = spec.indent_first.unwrap_or(0.0);
        ppr.retain(|(n, _)| n != "ind");
        ppr.push(("ind".into(), format!(r#"<w:ind w:left="{}" w:{}="{}"/>"#, util::pt_to_twips(spec.indent_left.unwrap_or(0.0)), if first < 0.0 { "hanging" } else { "firstLine" }, util::pt_to_twips(first.abs()))));
    }
    let char = spec.kind == "char";
    if !spec.shading.is_empty() {
        let shading = ("shd".to_string(), shd(&spec.shading));
        if char { rpr.push(shading) } else { ppr.push(shading) }
    }
    if !spec.border.is_empty() {
        if char {
            rpr.push(("bdr".into(), crate::fmtx::border_xml("bdr", &spec.border, 0)));
        } else {
            let side = |name: &str| crate::fmtx::border_xml(name, &spec.border, 4);
            ppr.push(("pBdr".into(), format!("<w:pBdr>{}{}{}{}</w:pBdr>", side("top"), side("left"), side("bottom"), side("right"))));
        }
    }
    // Text: font, size, colour, bold, italic, underline.
    let mut replace = |names: &[&str], new: Vec<(&str, String)>| {
        rpr.retain(|(n, _)| !names.contains(&n.as_str()));
        rpr.extend(new.into_iter().map(|(n, x)| (n.to_string(), x)));
    };
    if !spec.font.is_empty() {
        let f = esc(&spec.font);
        replace(&["rFonts"], vec![("rFonts", format!(r#"<w:rFonts w:ascii="{f}" w:eastAsia="{f}" w:hAnsi="{f}" w:cs="{f}"/>"#))]);
    }
    if let Some(on) = spec.bold {
        replace(&["b", "bCs"], vec![("b", if on { "<w:b/>".into() } else { r#"<w:b w:val="0"/>"#.into() }), ("bCs", if on { "<w:bCs/>".into() } else { r#"<w:bCs w:val="0"/>"#.into() })]);
    }
    if let Some(on) = spec.italic {
        replace(&["i", "iCs"], vec![("i", if on { "<w:i/>".into() } else { r#"<w:i w:val="0"/>"#.into() }), ("iCs", if on { "<w:iCs/>".into() } else { r#"<w:iCs w:val="0"/>"#.into() })]);
    }
    if !spec.color.is_empty() {
        replace(&["color"], vec![("color", format!(r#"<w:color w:val="{}"/>"#, util::ooxml_color(&spec.color)))]);
    }
    if spec.size > 0.0 {
        let half = (spec.size * 2.0).round() as i32;
        replace(&["sz", "szCs"], vec![("sz", format!(r#"<w:sz w:val="{half}"/>"#)), ("szCs", format!(r#"<w:szCs w:val="{half}"/>"#))]);
    }
    if let Some(on) = spec.underline {
        replace(&["u"], vec![("u", format!(r#"<w:u w:val="{}"/>"#, if on { "single" } else { "none" }))]);
    }
    let rank = |order: &[&str], name: &str| order.iter().position(|n| *n == name).unwrap_or(order.len());
    ppr.sort_by_key(|(n, _)| rank(PPR_ORDER, n));
    rpr.sort_by_key(|(n, _)| rank(RPR_ORDER, n));
    let join = |tag: &str, list: &[(String, String)]| if list.is_empty() { String::new() } else { format!("<w:{tag}>{}</w:{tag}>", list.iter().map(|(_, x)| x.as_str()).collect::<String>()) };
    Some(format!("{start_tag}{before}{}{}{after}</w:style>", join("pPr", &ppr), join("rPr", &rpr)))
}

// ───────────────────────── the sources (the DOCX layout's bibliography part)

/// The DOCX layout's source types for ours.
const SOURCE_TYPES: [(&str, &str); 5] = [("book", "Book"), ("article", "JournalArticle"), ("website", "InternetSite"), ("report", "Report"), ("other", "Misc")];

pub(crate) fn source_type(kind: &str) -> &'static str {
    SOURCE_TYPES.iter().find(|(own, _)| *own == kind).map_or("Misc", |(_, word)| *word)
}

pub(crate) fn source_kind(word: &str) -> &'static str {
    SOURCE_TYPES.iter().find(|(_, w)| *w == word).map_or(match word {
        "ArticleInAPeriodical" => "article",
        "DocumentFromInternetSite" => "website",
        "BookSection" => "book",
        _ => "other",
    }, |(own, _)| *own)
}

/// customXml/item1.xml: the document's sources in the DOCX layout's bibliography schema.
fn sources_xml(doc: &Document) -> String {
    let style = match crate::citation::style_of(doc) {
        "mla" => r#"SelectedStyle="\MLASeventhEditionOfficeOnline.xsl" StyleName="MLA" Version="7""#,
        "chicago" => r#"SelectedStyle="\CHICAGO.XSL" StyleName="Chicago" Version="16""#,
        "ieee" => r#"SelectedStyle="\IEEE2006OfficeOnline.xsl" StyleName="IEEE" Version="2006""#,
        _ => r#"SelectedStyle="\APASixthEditionOfficeOnline.xsl" StyleName="APA" Version="6""#,
    };
    let mut out = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><b:Sources {style} xmlns:b="http://schemas.openxmlformats.org/officeDocument/2006/bibliography" xmlns="http://schemas.openxmlformats.org/officeDocument/2006/bibliography">"#);
    for (i, s) in doc.sources.iter().enumerate() {
        out.push_str(&format!("<b:Source><b:Tag>{}</b:Tag><b:SourceType>{}</b:SourceType><b:Guid>{{6F1D{:04X}-0000-4000-8000-00000000{:04X}}}</b:Guid>", esc(&s.tag), source_type(&s.kind), i + 1, i + 1));
        let people = crate::citation::authors(s);
        if !people.is_empty() {
            out.push_str("<b:Author><b:Author><b:NameList>");
            for (last, first) in people {
                out.push_str(&format!("<b:Person><b:Last>{}</b:Last><b:First>{}</b:First></b:Person>", esc(&last), esc(&first)));
            }
            out.push_str("</b:NameList></b:Author></b:Author>");
        }
        let journal_tag = if s.kind == "website" { "InternetSiteTitle" } else { "JournalName" };
        for (tag, value) in [("Title", &s.title), ("Year", &s.year), ("Publisher", &s.publisher), ("City", &s.city), (journal_tag, &s.journal), ("Volume", &s.volume), ("Issue", &s.issue), ("Pages", &s.pages), ("URL", &s.url)] {
            if !value.is_empty() {
                out.push_str(&format!("<b:{tag}>{}</b:{tag}>", esc(value)));
            }
        }
        out.push_str("</b:Source>");
    }
    out.push_str("</b:Sources>");
    out
}

/// The shapes written as their own outline: (the DOCX layout's name for it, which import/docx.rs reads back,
/// and the a:custGeom). Outline and text area are the OpenDocument ones (export/odf_shapes.rs, on a
/// 21600 grid): Word clips a shape's text to its preset's area, narrow in these shapes ("diam"),
/// and draws its own heart and cloud unlike the ODF suite.
fn drawn_outline(kind: &str, h: i64) -> Option<(&'static str, String)> {
    // The other outlined shapes: MyOmniDocs's own outline, named by its kind, the text over all of it.
    if let Some((name, _, _)) = crate::shapes::PRESETS.iter().find(|(k, _, _)| *k == kind) {
        return Some((name, custom_geometry(crate::shapes::outline(kind)?, 0, h)));
    }
    let (name, preset, path) = match kind {
        // (Their OpenDocument outlines are formulas: here with the presets' own values.)
        "triangle" => ("Triangle", "isosceles-triangle", Some("M 10800 0 L 21600 21600 0 21600 Z N")),
        "hexagon" => ("Hexagon", "hexagon", Some("M 5400 0 L 16200 0 21600 10800 16200 21600 5400 21600 0 10800 Z N")),
        "diamond" => ("Diamond", "diamond", None),
        "star" => ("Star", "star5", None),
        "heart" => ("Heart", "heart", None),
        "cloud" => ("Cloud", "cloud", None),
        _ => return None,
    };
    let geometry = super::odf_shapes::geometry(preset)?;
    let value = |key: &str| geometry.split(&format!(r#"{key}=""#)).nth(1).and_then(|rest| rest.split('"').next());
    let path = path.or_else(|| value("draw:enhanced-path"))?;
    let area: Vec<i64> = value("draw:text-areas")?.split_whitespace().filter_map(|n| n.parse().ok()).collect();
    let (t, b) = (h * area.get(1)? / 21600, h * area.get(3)? / 21600);
    Some((name, custom_geometry(path, t, b)))
}

/// An outline (M, L, C, Z, N on a 21600 grid) as a:custGeom, its text between `t` and `b` (EMU).
fn custom_geometry(path: &str, t: i64, b: i64) -> String {
    // M x y / L (x y)+ / C (x1 y1 x2 y2 x y)+ / Z / N, as DrawingML path commands.
    let mut out = String::new();
    let mut command = "";
    let mut numbers: Vec<&str> = Vec::new();
    for token in path.split_whitespace().chain(["N"]) {
        if !token.chars().all(|c| c.is_ascii_alphabetic()) {
            numbers.push(token);
            continue;
        }
        let points: Vec<String> = numbers.chunks(2).filter(|p| p.len() == 2).map(|p| format!(r#"<a:pt x="{}" y="{}"/>"#, p[0], p[1])).collect();
        match command {
            "M" => points.iter().take(1).for_each(|p| out.push_str(&format!("<a:moveTo>{p}</a:moveTo>"))),
            "L" => points.iter().for_each(|p| out.push_str(&format!("<a:lnTo>{p}</a:lnTo>"))),
            "C" => points.chunks(3).filter(|c| c.len() == 3).for_each(|c| out.push_str(&format!("<a:cubicBezTo>{}</a:cubicBezTo>", c.concat()))),
            _ => {}
        }
        numbers.clear();
        if token == "Z" {
            out.push_str("<a:close/>");
        }
        command = token;
    }
    format!(r#"<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="l" t="{t}" r="r" b="{b}"/><a:pathLst><a:path w="21600" h="21600">{out}</a:path></a:pathLst></a:custGeom>"#)
}

/// A drawing (picture, shape, text box) in line, or anchored: square or top-and-bottom ones sit by
/// their alignment in the column; behind and in front of the text by their offset. The paragraph is
/// the vertical reference.
/// A description in an attribute (a line break there has to be said).
fn alt_xml(text: &str) -> String {
    esc(text).replace('\n', "&#10;")
}

/// `<pic:pic>`; `own`: our extension of its name's properties (a picture in a group).
fn pic_xml(id: u32, blip: &str, image: &Image, (x, y): (i64, i64), own: &str) -> String {
    let (w, h) = image_extent(image);
    format!(
        r#"<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="{id}" name="Picture {id}" descr="{alt}">{own}</pic:cNvPr><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill>{blip}{crop}<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm{turn}><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm>{form}{line}</pic:spPr></pic:pic>"#,
        alt = alt_xml(&image.alt),
        crop = image.fx.src_rect(),
        turn = image.fx.xfrm(),
        form = image.fx.geometry((util::emu_to_pt(w as f64), util::emu_to_pt(h as f64))),
        line = image.fx.line_and_shadow()
    )
}

fn placed_drawing(id: u32, w: i64, h: i64, doc_pr: &str, graphic: &str, place: &Place, fx: &crate::objx::ImageX) -> String {
    if place.is_inline() {
        return format!(r#"<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{w}" cy="{h}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>{doc_pr}{graphic}</wp:inline></w:drawing>"#);
    }
    let wrap = place.wrap.as_str();
    let dist = util::pt_to_emu(place.dist.max(0.0));
    let obj = fx.obj.as_deref();
    let side = |i: usize| obj.filter(|o| o.margins.len() == 4).map_or(dist, |o| util::pt_to_emu(o.margins[i].max(0.0) as f32));
    let (top, right, bottom, left) = (side(0), side(1), side(2), side(3));
    let at = |i: usize| obj.filter(|o| o.at.len() == 2).map_or(0.0, |o| o.at[i] as f32);
    let position_h = match wrap {
        "behind" | "front" => format!(r#"<wp:positionH relativeFrom="column"><wp:posOffset>{}</wp:posOffset></wp:positionH>"#, util::pt_to_emu(place.x)),
        _ if at(0) != 0.0 && place.align != "right" && place.align != "center" => format!(r#"<wp:positionH relativeFrom="column"><wp:posOffset>{}</wp:posOffset></wp:positionH>"#, util::pt_to_emu(at(0))),
        _ => format!(r#"<wp:positionH relativeFrom="column"><wp:align>{}</wp:align></wp:positionH>"#, if place.align.is_empty() { "left" } else { place.align.as_str() }),
    };
    let position_v = format!(r#"<wp:positionV relativeFrom="paragraph"><wp:posOffset>{}</wp:posOffset></wp:positionV>"#, util::pt_to_emu(if matches!(wrap, "behind" | "front") { place.y } else { place.y + at(1) }));
    let (position_h, position_v) = match fx.positions() {
        Some(by_page) => by_page,
        _ => (position_h, position_v),
    };
    let wrapping = match wrap {
        "square" => {
            let text = match obj.map_or("", |o| o.side.as_str()) {
                "left" => "left",
                "right" => "right",
                "largest" => "largest",
                _ => "bothSides",
            };
            match obj.map_or("", |o| o.contour.as_str()) {
                kind @ ("tight" | "through") => {
                    let tag = if kind == "tight" { "wrapTight" } else { "wrapThrough" };
                    format!(r#"<wp:{tag} wrapText="{text}"><wp:wrapPolygon edited="0"><wp:start x="0" y="0"/><wp:lineTo x="0" y="21600"/><wp:lineTo x="21600" y="21600"/><wp:lineTo x="21600" y="0"/><wp:lineTo x="0" y="0"/></wp:wrapPolygon></wp:{tag}>"#)
                }
                _ => format!(r#"<wp:wrapSquare wrapText="{text}"/>"#),
            }
        }
        "topBottom" => "<wp:wrapTopAndBottom/>".into(),
        _ => "<wp:wrapNone/>".into(),
    };
    format!(
        r#"<w:drawing><wp:anchor distT="{top}" distB="{bottom}" distL="{left}" distR="{right}" simplePos="0" relativeHeight="{}" behindDoc="{}" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>{position_h}{position_v}<wp:extent cx="{w}" cy="{h}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>{wrapping}{doc_pr}{graphic}</wp:anchor></w:drawing>"#,
        251658240 + i64::from(id) + i64::from(fx.order.clamp(-9999, 9999)) * 1024,
        if wrap == "behind" { 1 } else { 0 }
    )
}

/// The line break that sets a display equation off from the text around it in its paragraph.
const DISPLAY_BREAK: &str = r#"<w:r><w:br/></w:r>"#;
