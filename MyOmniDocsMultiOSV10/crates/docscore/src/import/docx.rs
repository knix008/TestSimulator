//! Documents (.docx, .docm, .dotx): WordprocessingML.

#[path = "docx_object.rs"]
mod object;

use super::{merge_runs, push_text, style_from_name};
use crate::model::*;
use crate::util::{self, attr, child, child_val, children, descendant, on_off, Node, ZipIn};
use std::collections::HashMap;

#[derive(Default, Clone)]
struct StyleDef {
    name: String,
    based_on: Option<String>,
    kind: String,
    marks: Marks,
    has_marks: bool,
    align: Option<String>,
    num: Option<(String, u8)>,
    outline: Option<u8>,
    space_before: Option<f32>,
    space_after: Option<f32>,
    line_height: Option<f32>,
}

#[derive(Default, Clone)]
struct Level {
    format: String,
    text: String,
    start: u32,
}

struct Ctx {
    zip: ZipIn,
    /// The controls' prompts by name (the glossary part) and the controls read so far.
    prompts: Vec<(String, String)>,
    controls: Vec<String>,
    /// An older form field being read: its control, the entry a drop-down shows, where it started.
    form: Option<(Control, String, usize)>,
    styles: HashMap<String, StyleDef>,
    /// numId → (ilvl → level)
    numbering: HashMap<String, HashMap<u8, Level>>,
    /// Relationships of the part being read.
    rels: HashMap<String, String>,
    images: HashMap<String, String>,
    /// Open comment ranges.
    comments: Vec<String>,
    /// The threads the comments make (the extended part), and the comments whose text was met.
    threads: crate::commentx::DocxThreads,
    ranged: Vec<String>,
    /// Complex field state: (instruction, showing result)
    field: Vec<(String, bool)>,
    default_style: String,
    /// Inside a TOC field that runs over several paragraphs: fields still open.
    toc_depth: i32,
    /// A drop cap just read (the DOCX layout keeps it in a framed paragraph of its own): its letter and lines,
    /// for the paragraph that follows.
    drop_cap: Option<(Vec<Inline>, u8)>,
    /// The styles of the document's own (the DOCX layout's id → the one kept here) and what they look like.
    own_styles: HashMap<String, StyleSpec>,
    /// The numbering of the headings.
    outline: Option<String>,
    /// The watermark found in a header.
    watermark: Option<(String, crate::pagex::Watermark)>,
    /// The languages of text that says nothing of its own.
    languages: (String, String),
    /// The open bookmarks (id, name), and those that begin before the paragraph that comes.
    bookmarks: Vec<(String, String)>,
    marks_before: Vec<Inline>,
}

/// A comment's range begins or ends.
fn comment_range(ctx: &mut Ctx, node: Node) {
    let id = attr(node, "id").unwrap_or("").to_string();
    if node.tag_name().name() == "commentRangeStart" {
        ctx.ranged.push(id.clone());
        ctx.comments.push(id);
    } else {
        ctx.comments.retain(|c| *c != id);
    }
}

/// The empty field where an editable range of a protected document begins or ends.
fn permission(node: Node) -> Option<Inline> {
    let id = attr(node, "id")?;
    let field = if node.tag_name().name() == "permStart" {
        let who = attr(node, "ed").filter(|e| !e.is_empty()).or_else(|| attr(node, "edGrp")).unwrap_or("everyone");
        format!("perm:{id}:{who}")
    } else {
        format!("perme:{id}")
    };
    Some(Inline::Field { field })
}

/// The empty field where a bookmark begins or ends (marks.rs).
fn bookmark(ctx: &mut Ctx, node: Node) -> Option<Inline> {
    let id = attr(node, "id").unwrap_or("");
    let field = if node.tag_name().name() == "bookmarkStart" {
        let name = attr(node, "name").filter(|n| !n.is_empty() && (!n.starts_with('_') || n.starts_with("_Ref")))?;
        ctx.bookmarks.push((id.to_string(), name.to_string()));
        format!("bm:{name}")
    } else {
        let at = ctx.bookmarks.iter().position(|b| b.0 == id)?;
        format!("bme:{}", ctx.bookmarks.remove(at).1)
    };
    Some(Inline::Field { field })
}

/// The field characters and instructions of a paragraph, in order.
enum FieldEvent {
    Begin,
    Instr(String),
    End,
}

fn field_events(p: Node) -> Vec<FieldEvent> {
    let mut out = Vec::new();
    for node in p.descendants().filter(|n| n.is_element()) {
        match node.tag_name().name() {
            "fldChar" => match attr(node, "fldCharType") {
                Some("begin") => out.push(FieldEvent::Begin),
                Some("end") => out.push(FieldEvent::End),
                _ => {}
            },
            "instrText" => out.push(FieldEvent::Instr(node.text().unwrap_or("").to_string())),
            _ => {}
        }
    }
    out
}

/// A paragraph that starts a table of contents field: (levels, fields left open at its end).
fn toc_field_start(p: Node) -> Option<(u8, i32, String, crate::tocx::TocX)> {
    let events = field_events(p);
    let begin = events.iter().position(|e| matches!(e, FieldEvent::Begin))?;
    let instr: String = events[begin + 1..].iter().take_while(|e| matches!(e, FieldEvent::Instr(_))).map(|e| if let FieldEvent::Instr(t) = e { t.as_str() } else { "" }).collect();
    let instr = instr.trim();
    let upper = instr.to_ascii_uppercase();
    if upper.starts_with("INDEX") || upper.starts_with("BIBLIOGRAPHY") || upper.starts_with("TOA") {
        let label = if upper.starts_with("INDEX") { crate::export::INDEX } else if upper.starts_with("TOA") { crate::export::AUTHORITIES } else { crate::citation::BIBLIOGRAPHY };
        let depth = events[begin..].iter().map(|e| match e {
            FieldEvent::Begin => 1,
            FieldEvent::End => -1,
            _ => 0,
        }).sum::<i32>();
        return Some((2, depth, label.to_string(), Default::default()));
    }
    if !upper.starts_with("TOC") {
        return None;
    }
    let levels = instr
        .split("\\o")
        .nth(1)
        .and_then(|rest| rest.split('"').nth(1))
        .and_then(|range| range.split('-').nth(1))
        .and_then(|n| n.trim().parse::<u8>().ok())
        .unwrap_or(3)
        .clamp(1, 9);
    // \c "Figure": a table of figures.
    let label = instr.split("\\c").nth(1).and_then(|rest| rest.split('"').nth(1)).unwrap_or("").trim().to_string();
    let depth = events[begin..].iter().map(|e| match e {
        FieldEvent::Begin => 1,
        FieldEvent::End => -1,
        _ => 0,
    }).sum::<i32>();
    // The options of a table of contents (a table of figures keeps none).
    let (x, levels) = if label.is_empty() { crate::tocx::TocX::from_instr(instr) } else { (Default::default(), levels) };
    Some((levels, depth, label, x))
}

pub fn read(bytes: &[u8]) -> util::Result<Document> {
    let mut zip = ZipIn::open(bytes)?;
    let main = main_part(&mut zip);
    let base = main.rsplit_once('/').map(|(b, _)| b.to_string()).unwrap_or_default();
    let rels_path = format!("{base}/_rels/{}.rels", main.rsplit('/').next().unwrap_or("document.xml"));
    let rels = util::relationships(&mut zip, &rels_path, &base);
    let mut doc = Document::new();

    let mut ctx = Ctx {
        zip,
        prompts: Vec::new(),
        controls: Vec::new(),
        form: None,
        styles: HashMap::new(),
        numbering: HashMap::new(),
        rels: rels.clone(),
        images: HashMap::new(),
        comments: Vec::new(),
        threads: Default::default(),
        ranged: Vec::new(),
        field: Vec::new(),
        default_style: String::new(),
        toc_depth: 0,
        drop_cap: None,
        own_styles: HashMap::new(),
        outline: None,
        watermark: None,
        languages: Default::default(),
        bookmarks: Vec::new(),
        marks_before: Vec::new(),
    };
    if let Some(xml) = ctx.zip.text(&format!("{base}/glossary/document.xml")) {
        ctx.prompts = crate::wordml::read_glossary(&xml);
    }
    let parts = rel_type_targets(&mut ctx.zip, &rels_path, &base);
    let part = |name: &str| parts.iter().find(|(kind, _)| kind == name).map(|(_, path)| path.clone());
    if let (Some(comments), Some(extended)) = (part("comments"), part("commentsExtended")) {
        if let (Some(comments), Some(extended)) = (ctx.zip.text(&comments), ctx.zip.text(&extended)) {
            ctx.threads = crate::commentx::DocxThreads::read(&comments, &extended);
        }
    }
    // The theme first: styles and runs name its fonts and colours.
    let theme = part("theme").and_then(|p| ctx.zip.text(&p)).and_then(|x| crate::theme::DocTheme::parse(&x));
    crate::theme::set_reading(theme.clone());
    doc.look.x.theme = theme.filter(|t| *t != crate::theme::DocTheme::standard());
    read_styles(&mut ctx, &mut doc, &format!("{base}/styles.xml"));
    read_sources(&mut ctx, &mut doc);
    // Settings the document keeps: automatic hyphenation.
    let (mut shows_background, mut facing, mut gutter_top) = (false, false, false);
    let mut notes = crate::pagex::NoteLook::default();
    if let Some(xml) = ctx.zip.text(&format!("{base}/settings.xml")) {
        if let Ok(xml) = util::parse_xml(&xml) {
            let on = |name: &str| descendant(xml.root(), name).is_some_and(|n| attr(n, "val").is_none_or(|v| v != "0" && v != "false"));
            doc.look.hyphenate = on("autoHyphenation");
            doc.different_odd_even = on("evenAndOddHeaders");
            shows_background = on("displayBackgroundShape");
            facing = on("mirrorMargins");
            gutter_top = on("gutterAtTop");
            read_note_looks(xml.root_element(), &mut notes);
            if let Some(list) = descendant(xml.root(), "docVars") {
                doc.meta.variables = children(list, "docVar").filter_map(|v| Some([attr(v, "name")?.to_string(), attr(v, "val").unwrap_or("").to_string()])).collect();
            }
            // Editing restrictions (enforced ones only).
            if let Some(n) = descendant(xml.root(), "documentProtection").filter(|n| attr(*n, "enforcement").is_some_and(|v| v == "1" || v == "true" || v == "on")) {
                let mode = attr(n, "edit").unwrap_or("readOnly");
                let formatting = attr(n, "formatting").is_some_and(|v| v == "1" || v == "true" || v == "on");
                let mode = if attr(n, "edit").is_none() && formatting { "" } else { mode };
                if matches!(mode, "readOnly" | "comments" | "trackedChanges" | "forms") || formatting {
                    doc.protection = Protection {
                        mode: mode.into(),
                        hash: attr(n, "hashValue").or_else(|| attr(n, "hash")).unwrap_or("").into(),
                        salt: attr(n, "saltValue").or_else(|| attr(n, "salt")).unwrap_or("").into(),
                        spin: attr(n, "spinCount").or_else(|| attr(n, "cryptSpinCount")).and_then(|v| v.parse().ok()).unwrap_or(0),
                        formatting,
                        styles: Vec::new(),
                    };
                }
            }
        }
    }
    read_numbering(&mut ctx, &format!("{base}/numbering.xml"));
    read_outline(&mut ctx, &mut doc);
    read_core(&mut ctx.zip, &mut doc);
    // Formatting limited to some styles: those the styles part does not lock.
    if doc.protection.formatting {
        let text = ctx.zip.text(&format!("{base}/styles.xml")).unwrap_or_default();
        if let Ok(xml) = util::parse_xml(&text) {
            for s in xml.descendants().filter(|n| n.tag_name().name() == "style" && matches!(attr(*n, "type"), Some("paragraph" | "character"))) {
                if child(s, "locked").is_some_and(|l| attr(l, "val").is_none_or(|v| v != "0" && v != "false")) {
                    continue;
                }
                let id = attr(s, "styleId").unwrap_or("");
                let name = child_val(s, "name").unwrap_or("");
                let body = attr(s, "default").is_some_and(|v| v == "1" || v == "true") && attr(s, "type") == Some("paragraph");
                let ours = if body { Some("p".to_string()) } else { super::style_from_name(name).or_else(|| super::style_from_name(id)).map(String::from).or_else(|| ctx.own_styles.get(id).map(|o| o.id.clone())) };
                if let Some(ours) = ours.filter(|o| !doc.protection.styles.contains(o)) {
                    doc.protection.styles.push(ours);
                }
            }
        }
    }

    let text = ctx.zip.text(&main).ok_or("the document part is missing")?;
    let xml = util::parse_xml(&text)?;
    let body = descendant(xml.root(), "body").ok_or("the document has no body")?;
    doc.blocks = read_blocks(&mut ctx, body);
    if let Some(sect) = child(body, "sectPr") {
        doc.page = page_setup(&mut ctx, sect);
    }
    settle_sections(&mut ctx, &mut doc);
    for block in &mut doc.blocks {
        if let Block::SectionBreak { page } = block {
            page.x.facing = facing;
            page.x.gutter_top = gutter_top;
        }
    }
    doc.page.x.facing = facing;
    doc.page.x.gutter_top = gutter_top;
    if let Some((text, look)) = ctx.watermark.take() {
        doc.look.watermark = text;
        doc.look.x.watermark = (look != crate::pagex::Watermark::default()).then_some(look);
    }
    if notes != Default::default() {
        doc.look.x.notes = Some(notes);
    }
    // The colour, colours or picture behind the pages (the DOCX layout shows them only where the settings say so).
    if let Some(back) = child(xml.root_element(), "background").filter(|_| shows_background) {
        doc.look.page_color = util::normalize_color(attr(back, "color").unwrap_or(""));
        if let Some(fill) = descendant(back, "fill") {
            if let Some(src) = attr(fill, "id").and_then(|id| image_src(&mut ctx, id)) {
                doc.look.x.picture = src;
                doc.look.x.picture_fit = if attr(fill, "type") == Some("tile") { "tile".into() } else { String::new() };
                if doc.look.page_color == "#ffffff" {
                    doc.look.page_color.clear();
                }
            } else if attr(fill, "type").is_some_and(|t| t.starts_with("gradient")) {
                doc.look.x.page_color2 = util::normalize_color(attr(fill, "color2").unwrap_or("").split(' ').next().unwrap_or(""));
            }
        }
    }
    // What the format has no place for, kept by MyOmniDocs (LookX::kept).
    for k in 1..9 {
        let Some(text) = ctx.zip.text(&format!("customXml/item{k}.xml")) else { continue };
        if text.contains("urn:myomnidocs:look") {
            if let Some(json) = util::parse_xml(&text).ok().and_then(|x| x.root_element().text().map(String::from)) {
                doc.look.x.take_kept(&json);
            }
        }
    }
    // Notes and comments by relationship type (their part names vary).
    let rel_types = rel_type_targets(&mut ctx.zip, &rels_path, &base);
    for (kind, path) in rel_types {
        match kind.as_str() {
            "footnotes" => doc.footnotes = read_notes(&mut ctx, &path, "footnote"),
            "endnotes" => doc.endnotes = read_notes(&mut ctx, &path, "endnote"),
            "comments" => {
                let list = read_comments(&mut ctx, &path);
                doc.comments = ctx.threads.fold(list);
            }
            _ => {}
        }
    }
    doc.link_text_boxes();
    crate::ownstyles::for_each_story(&mut doc, &mut crate::objkeep::reframe);
    let sheet = ctx.zip.text(&format!("{base}/styles.xml")).unwrap_or_default();
    crate::tablestyle::after_docx(&mut doc, &sheet);
    Ok(doc)
}

/// How notes are numbered (the settings).
fn read_note_looks(settings: Node, look: &mut crate::pagex::NoteLook) {
    let read = |name: &str| {
        let pr = child(settings, name)?;
        Some((
            child_val(pr, "numFmt").map(crate::pagex::own_format).unwrap_or("").to_string(),
            child_val(pr, "numStart").and_then(|v| v.parse().ok()).filter(|n| *n > 1).unwrap_or(0),
            match child_val(pr, "numRestart") { Some("eachSect") => "section", Some("eachPage") => "page", _ => "" }.to_string(),
            if matches!(child_val(pr, "pos"), Some("sectEnd" | "docEnd")) { "end".to_string() } else { String::new() },
        ))
    };
    if let Some((format, start, restart, place)) = read("footnotePr") {
        look.foot_format = if format == "decimal" { String::new() } else { format };
        look.foot_start = start;
        look.foot_restart = restart;
        look.foot_place = place;
    }
    if let Some((format, start, ..)) = read("endnotePr") {
        look.end_format = if format == "lower-roman" { String::new() } else { format };
        look.end_start = start;
    }
}

/// The numbers of the headings: the numbering the heading styles name, or whose levels name them.
fn read_outline(ctx: &mut Ctx, doc: &mut Document) {
    let named = ctx.styles.iter().filter(|(_, s)| matches!(style_from_name(&s.name), Some("h1" | "h2"))).filter_map(|(_, s)| Some((style_from_name(&s.name)?, s.num.clone()?.0))).min();
    let Some((_, id)) = named else { return };
    let Some(levels) = ctx.numbering.get(&id) else { return };
    let mut list: Vec<crate::pagex::NumLevel> = (0..6u8)
        .map(|k| {
            let l = levels.get(&k).cloned().unwrap_or_default();
            let none = l.format == "none" || l.format == "bullet";
            crate::pagex::NumLevel { format: crate::pagex::own_format(&l.format).into(), text: if none { String::new() } else { l.text }, start: if l.start > 1 { l.start } else { 0 } }
        })
        .collect();
    while list.last().is_some_and(|l| l.text.is_empty()) {
        list.pop();
    }
    if !list.is_empty() {
        doc.look.x.outline = list;
        ctx.outline = Some(id);
    }
}

/// The sections' headers and footers: the first section's are the document's; a section that has the
/// same as the one before it has none of its own. Borders and line numbers alike in all: the document's.
fn settle_sections(ctx: &mut Ctx, doc: &mut Document) {
    let Document { blocks, page, .. } = doc;
    let mut pages: Vec<&mut PageSetup> = blocks.iter_mut().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).chain(std::iter::once(page)).collect();
    // Files MyOmniDocs wrote before sections had their own: the document's stood at the last section only.
    let older = ctx.zip.text("docProps/app.xml").is_some_and(|t| t.contains("<Application>MyOmniDocs<") && !t.contains("<AppVersion>"));
    if older && pages.len() > 1 && pages[..pages.len() - 1].iter().all(|p| p.x.own.is_none()) {
        let last = pages.len() - 1;
        pages[0].x.own = pages[last].x.own.take();
        pages[0].x.title_page = std::mem::take(&mut pages[last].x.title_page);
    }
    crate::pagex::settle(doc);
}

/// A watermark (a word as a picture, centred in a header).
fn read_watermark(p: Node) -> Option<(String, crate::pagex::Watermark)> {
    let path = p.descendants().find(|n| n.tag_name().name() == "textpath" && attr(*n, "string").is_some())?;
    let shape = path.parent()?;
    let style: HashMap<&str, &str> = attr(shape, "style").unwrap_or("").split(';').filter_map(|s| s.split_once(':')).map(|(k, v)| (k.trim(), v.trim())).collect();
    let turn: f32 = style.get("rotation").and_then(|v| v.trim_end_matches("fd").parse::<f32>().ok().map(|n| if v.ends_with("fd") { n / 65536.0 } else { n })).unwrap_or(0.0);
    let strength = child(shape, "fill").and_then(|f| attr(f, "opacity")).and_then(|v| match v.strip_suffix('f') {
        Some(n) => n.parse::<f32>().ok().map(|n| n / 655.36),
        None => v.parse::<f32>().ok().map(|n| n * 100.0),
    });
    let height = style.get("height").and_then(|v| util::parse_length(v)).unwrap_or(0.0);
    let color = attr(shape, "fillcolor").map(|c| util::normalize_color(c.split(' ').next().unwrap_or(""))).filter(|c| !c.is_empty());
    let usual = crate::pagex::Watermark::default();
    let angle = if turn > 180.0 { turn - 360.0 } else { turn };
    Some((
        attr(path, "string")?.to_string(),
        crate::pagex::Watermark {
            color: color.unwrap_or(usual.color),
            // (The size MyOmniDocs and the DOCX layout give one that sets none.)
            size: if (height - 117.0).abs() < 0.5 { 0.0 } else { util::round2(height) },
            // (the DOCX layout's own turn is 315°: shown as the usual one here.)
            angle: if (angle + 45.0).abs() < 0.5 { usual.angle } else { angle },
            strength: strength.map_or(usual.strength, |s| s.round() as u32),
        },
    ))
}

fn main_part(zip: &mut ZipIn) -> String {
    let rels = zip.text("_rels/.rels").unwrap_or_default();
    if let Ok(xml) = util::parse_xml(&rels) {
        for rel in xml.descendants().filter(|n| n.tag_name().name() == "Relationship") {
            if attr(rel, "Type").is_some_and(|t| t.ends_with("/officeDocument")) {
                if let Some(target) = attr(rel, "Target") {
                    return util::resolve_path("", target);
                }
            }
        }
    }
    "word/document.xml".into()
}

/// (short type, path) of every relationship of a part.
fn rel_type_targets(zip: &mut ZipIn, rels_path: &str, base: &str) -> Vec<(String, String)> {
    let Some(text) = zip.text(rels_path) else { return Vec::new() };
    let Ok(xml) = util::parse_xml(&text) else { return Vec::new() };
    xml.descendants()
        .filter(|n| n.tag_name().name() == "Relationship")
        .filter_map(|rel| {
            let kind = attr(rel, "Type")?.rsplit('/').next()?.to_string();
            Some((kind, util::resolve_path(base, attr(rel, "Target")?)))
        })
        .collect()
}

fn read_core(zip: &mut ZipIn, doc: &mut Document) {
    if let Some(text) = zip.text("docProps/app.xml") {
        if let Ok(xml) = util::parse_xml(&text) {
            let value = |name: &str| child(xml.root_element(), name).and_then(|n| n.text()).unwrap_or("").trim().to_string();
            doc.meta.company = value("Company");
            doc.meta.manager = value("Manager");
        }
    }
    if let Some(text) = zip.text("docProps/custom.xml") {
        if let Ok(xml) = util::parse_xml(&text) {
            doc.meta.custom = children(xml.root_element(), "property").filter_map(|p| Some([attr(p, "name")?.to_string(), p.children().find(|n| n.is_element())?.text().unwrap_or("").to_string()])).collect();
        }
    }
    let Some(text) = zip.text("docProps/core.xml") else { return };
    let Ok(xml) = util::parse_xml(&text) else { return };
    for node in xml.descendants().filter(|n| n.is_element()) {
        let value = node.text().unwrap_or("").trim().to_string();
        match node.tag_name().name() {
            "title" => doc.meta.title = value,
            "subject" => doc.meta.subject = value,
            "creator" => doc.meta.author = value,
            "keywords" => doc.meta.keywords = value,
            "description" => doc.meta.description = value,
            "created" => doc.meta.created = value,
            "modified" => doc.meta.modified = value,
            "language" => doc.meta.language = value,
            "category" => doc.meta.category = value,
            _ => {}
        }
    }
}

// ───────────────────────── styles and numbering

fn read_styles(ctx: &mut Ctx, doc: &mut Document, path: &str) {
    let Some(text) = ctx.zip.text(path) else { return };
    doc.styles = changed_styles(&text);
    let Ok(xml) = util::parse_xml(&text) else { return };
    if let Some(defaults) = descendant(xml.root(), "rPrDefault") {
        if let Some(rpr) = descendant(defaults, "rPr") {
            let marks = run_marks(rpr, &Marks::default());
            if let Some(lang) = child(rpr, "lang") {
                ctx.languages = (attr(lang, "val").unwrap_or("").into(), attr(lang, "eastAsia").unwrap_or("").into());
            }
            doc.look.font = marks.font;
            if marks.size > 0.0 {
                doc.look.font_size = marks.size;
            }
        }
    }
    for style in xml.descendants().filter(|n| n.tag_name().name() == "style") {
        let Some(id) = attr(style, "styleId") else { continue };
        let mut def = StyleDef {
            name: child_val(style, "name").unwrap_or(id).to_string(),
            based_on: child_val(style, "basedOn").map(String::from),
            kind: attr(style, "type").unwrap_or("paragraph").to_string(),
            ..Default::default()
        };
        if let Some(rpr) = child(style, "rPr") {
            def.marks = run_marks(rpr, &Marks::default());
            def.has_marks = true;
        }
        if let Some(ppr) = child(style, "pPr") {
            def.align = child_val(ppr, "jc").map(align_of);
            def.outline = child_val(ppr, "outlineLvl").and_then(|v| v.parse().ok());
            if let Some(num) = child(ppr, "numPr") {
                if let Some(num_id) = child_val(num, "numId") {
                    def.num = Some((num_id.to_string(), child_val(num, "ilvl").and_then(|v| v.parse().ok()).unwrap_or(0)));
                }
            }
            if let Some(spacing) = child(ppr, "spacing") {
                def.space_before = attr(spacing, "before").and_then(|v| v.parse::<f32>().ok()).map(util::twips_to_pt);
                def.space_after = attr(spacing, "after").and_then(|v| v.parse::<f32>().ok()).map(util::twips_to_pt);
                def.line_height = line_height(spacing);
            }
        }
        if attr(style, "default").is_some_and(|v| v == "1" || v == "true") && def.kind == "paragraph" {
            ctx.default_style = id.to_string();
        }
        ctx.styles.insert(id.to_string(), def);
    }
    // The styles of the document's own.
    for style in xml.descendants().filter(|n| n.tag_name().name() == "style" && attr(*n, "customStyle").is_some_and(|v| v == "1" || v == "true")) {
        let Some(id) = attr(style, "styleId") else { continue };
        if let Some(spec) = own_style(ctx, id, style) {
            ctx.own_styles.insert(id.to_string(), spec.clone());
            doc.styles.push(spec);
        }
    }
}

/// A style of the document's own as it looks with all it builds on (None: a built-in one under its own
/// name, a heading, a table style).
fn own_style(ctx: &Ctx, id: &str, node: Node) -> Option<StyleSpec> {
    let style = resolved_style(ctx, id);
    let char = match style.kind.as_str() {
        "character" => true,
        "paragraph" => false,
        _ => return None,
    };
    if style_from_name(&style.name).or_else(|| style_from_name(id)).is_some() || (!char && style.outline.is_some_and(|l| l < 6)) || style.num.is_some() {
        return None;
    }
    let own_id = |id: &str| StyleSpec::WORD_IDS.iter().find(|(_, w)| *w == id).map(|(o, _)| o.to_string()).unwrap_or_else(|| format!("u-{}", class_name(id)));
    let m = &style.marks;
    let mut spec = StyleSpec {
        id: format!("u-{}", class_name(id)),
        name: style.name.clone(),
        base: child_val(node, "basedOn").map(own_id).unwrap_or_default(),
        next: child_val(node, "next").map(own_id).unwrap_or_default(),
        kind: if char { "char".into() } else { String::new() },
        font: m.font.clone(),
        size: m.size,
        color: m.color.clone(),
        bold: if m.x.no_bold { Some(false) } else { m.bold.then_some(true) },
        italic: if m.x.no_italic { Some(false) } else { m.italic.then_some(true) },
        underline: (!m.underline.is_empty()).then_some(true),
        align: style.align.clone().filter(|a| a != "left").unwrap_or_default(),
        space_before: style.space_before,
        space_after: style.space_after,
        line_height: style.line_height,
        ..Default::default()
    };
    if char {
        spec.shading = m.highlight.clone();
        spec.border = m.x.border.clone();
    }
    if let Some(ppr) = child(node, "pPr") {
        if let Some(ind) = child(ppr, "ind") {
            let tw = |names: &[&str]| names.iter().find_map(|n| attr(ind, n)).and_then(|v| v.parse::<f32>().ok()).map(util::twips_to_pt);
            spec.indent_left = tw(&["left", "start"]).filter(|v| *v != 0.0);
            spec.indent_first = Some(tw(&["firstLine"]).unwrap_or(0.0) - tw(&["hanging"]).unwrap_or(0.0)).filter(|v| *v != 0.0);
        }
        spec.shading = child(ppr, "shd").map(|s| util::normalize_color(attr(s, "fill").unwrap_or(""))).unwrap_or_default();
        spec.border = child(ppr, "pBdr").and_then(|b| child(b, "top")).map(crate::fmtx::border_of).unwrap_or_default();
    }
    Some(spec)
}

/// A style's id as it can stand in a class name.
fn class_name(id: &str) -> String {
    id.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect()
}

/// What a style gives its text beyond what StyleSpec holds.
fn beyond(m: &Marks) -> Marks {
    Marks { font: String::new(), size: 0.0, color: String::new(), bold: false, italic: false, underline: String::new(), highlight: String::new(), ..m.clone() }
}

/// Whether the text takes something away that its style gives (bold off in a bold style): the style
/// then goes on the text itself, which can say so.
fn takes_away(node: Node) -> bool {
    node.descendants().filter(|n| n.tag_name().name() == "rPr").any(|r| on_off(r, "b") == Some(false) || on_off(r, "i") == Some(false) || child_val(r, "u") == Some("none"))
}

fn read_numbering(ctx: &mut Ctx, path: &str) {
    let Some(text) = ctx.zip.text(path) else { return };
    let Ok(xml) = util::parse_xml(&text) else { return };
    // The pictures of bullets.
    let (base, file) = path.rsplit_once('/').unwrap_or(("", path));
    let rels = util::relationships(&mut ctx.zip, &format!("{base}/_rels/{file}.rels"), base);
    let mut pictures: HashMap<String, String> = HashMap::new();
    for p in xml.descendants().filter(|n| n.tag_name().name() == "numPicBullet") {
        let id = p.descendants().find_map(|n| match n.tag_name().name() { "imagedata" => attr(n, "id"), "blip" => attr(n, "embed"), _ => None });
        let Some((number, target)) = attr(p, "numPicBulletId").zip(id.and_then(|id| rels.get(id)).cloned()) else { continue };
        let found = ctx.zip.bytes(&target).map(|b| (b, target.to_ascii_lowercase()));
        pictures.insert(number.to_string(), super::hwp_object::bullet(found.as_ref()));
    }
    let mut abstracts: HashMap<String, HashMap<u8, Level>> = HashMap::new();
    for abs in xml.descendants().filter(|n| n.tag_name().name() == "abstractNum") {
        let Some(id) = attr(abs, "abstractNumId") else { continue };
        let mut levels = HashMap::new();
        for lvl in children(abs, "lvl") {
            let ilvl: u8 = attr(lvl, "ilvl").and_then(|v| v.parse().ok()).unwrap_or(0);
            levels.insert(
                ilvl,
                Level {
                    format: child_val(lvl, "numFmt").unwrap_or("decimal").to_string(),
                    text: child_val(lvl, "lvlPicBulletId").and_then(|id| pictures.get(id)).filter(|p| p.starts_with("bullet:")).map(String::from).unwrap_or_else(|| child_val(lvl, "lvlText").unwrap_or("").to_string()),
                    start: child_val(lvl, "start").and_then(|v| v.parse().ok()).unwrap_or(1),
                },
            );
        }
        abstracts.insert(id.to_string(), levels);
    }
    for num in xml.descendants().filter(|n| n.tag_name().name() == "num") {
        let (Some(id), Some(abs)) = (attr(num, "numId"), child_val(num, "abstractNumId")) else { continue };
        let mut levels = abstracts.get(abs).cloned().unwrap_or_default();
        for over in children(num, "lvlOverride") {
            let ilvl: u8 = attr(over, "ilvl").and_then(|v| v.parse().ok()).unwrap_or(0);
            if let Some(start) = child(over, "startOverride").and_then(|n| attr(n, "val")).and_then(|v| v.parse().ok()) {
                levels.entry(ilvl).or_default().start = start;
            }
        }
        ctx.numbering.insert(id.to_string(), levels);
    }
}

/// The style with its ancestors merged (nearest wins).
fn resolved_style(ctx: &Ctx, id: &str) -> StyleDef {
    let mut chain = Vec::new();
    let mut current = Some(id.to_string());
    while let Some(id) = current {
        if chain.len() > 12 {
            break;
        }
        let Some(def) = ctx.styles.get(&id) else { break };
        chain.push(def.clone());
        current = def.based_on.clone();
    }
    let mut out = chain.first().cloned().unwrap_or_default();
    for parent in chain.iter().skip(1) {
        if out.align.is_none() {
            out.align = parent.align.clone();
        }
        if out.num.is_none() {
            out.num = parent.num.clone();
        }
        if out.outline.is_none() {
            out.outline = parent.outline;
        }
        if out.space_before.is_none() {
            out.space_before = parent.space_before;
        }
        if out.space_after.is_none() {
            out.space_after = parent.space_after;
        }
        if out.line_height.is_none() {
            out.line_height = parent.line_height;
        }
        if parent.has_marks {
            out.marks = overlay(&parent.marks, &out.marks);
            out.has_marks = true;
        }
    }
    out
}

/// `top` over `base`: set fields of top win.
fn overlay(base: &Marks, top: &Marks) -> Marks {
    let mut m = base.clone();
    m.bold = top.bold || (m.bold && !top.x.no_bold);
    m.italic = top.italic || (m.italic && !top.x.no_italic);
    m.strike |= top.strike;
    m.sup |= top.sup;
    m.sub |= top.sub;
    m.small_caps |= top.small_caps;
    m.caps |= top.caps;
    m.code |= top.code;
    for (dst, src) in [(&mut m.underline, &top.underline), (&mut m.color, &top.color), (&mut m.highlight, &top.highlight), (&mut m.font, &top.font)] {
        if !src.is_empty() {
            *dst = src.clone();
        }
    }
    if top.size > 0.0 {
        m.size = top.size;
    }
    if top.spacing != 0.0 {
        m.spacing = top.spacing;
    }
    m.x.overlay(&top.x);
    m.x.no_bold &= !m.bold;
    m.x.no_italic &= !m.italic;
    m
}

fn align_of(value: &str) -> String {
    match value {
        "center" => "center",
        "right" | "end" => "right",
        "distribute" | "thaiDistribute" => "distribute",
        "both" | "lowKashida" | "mediumKashida" | "highKashida" => "justify",
        _ => "left",
    }
    .into()
}

fn line_height(spacing: Node) -> Option<f32> {
    let line: f32 = attr(spacing, "line")?.parse().ok()?;
    match attr(spacing, "lineRule").unwrap_or("auto") {
        "auto" => Some(util::round2(line / 240.0)),
        // Exact / at least: as a multiple of a 12 pt line.
        _ => Some(util::round2(util::twips_to_pt(line) / 13.8).max(0.5)),
    }
}

/// Whether a level counts, and its format here: with the text round the number or the bullet of its own
/// where it has one (pagex::list_parts).
pub(crate) fn number_format(format: &str, text: &str, level: u8) -> (bool, String) {
    let ordered = format != "bullet" && format != "none";
    if ordered {
        let own = crate::pagex::own_format(format);
        let n = level + 1;
        let usual = text.is_empty() || text == format!("%{n}.") || (own.starts_with("circled") && text == format!("%{n}"));
        return (true, if usual { own.to_string() } else { format!("{own}:{text}") });
    }
    if crate::pagex::bullet_picture(text).is_some() {
        return (false, text.to_string());
    }
    let f = match format {
        "bullet" => match text.trim() {
            "o" | "◦" | "○" => "circle",
            "§" | "▪" | "■" | "\u{F0A7}" => "square",
            "–" | "-" | "—" => "dash",
            "Ø" | "➢" | "►" | "→" | "\u{F0D8}" => "arrow",
            "ü" | "✓" | "✔" | "\u{F0FC}" => "check",
            "•" | "●" | "·" | "\u{F0B7}" | "\u{F06C}" | "" => "disc",
            // Any other sign is a bullet of the document's own (a symbol font's as the letter it shows).
            other => {
                let sign: String = other.chars().take(2).filter_map(|c| if (0xE000..0xF900).contains(&(c as u32)) { symbol_char(c as u32) } else { Some(c) }).collect();
                return (false, format!("bullet:{sign}"));
            }
        },
        _ => "disc",
    };
    (ordered, f.into())
}

// ───────────────────────── parts

fn read_part(ctx: &mut Ctx, path: &str) -> Vec<Block> {
    let Some(text) = ctx.zip.text(path) else { return Vec::new() };
    let Ok(xml) = util::parse_xml(&text) else { return Vec::new() };
    let base = path.rsplit_once('/').map(|(b, _)| b).unwrap_or("");
    let file = path.rsplit('/').next().unwrap_or("");
    let saved = std::mem::replace(&mut ctx.rels, util::relationships(&mut ctx.zip, &format!("{base}/_rels/{file}.rels"), base));
    let blocks = read_blocks(ctx, xml.root_element());
    ctx.rels = saved;
    blocks
}

fn read_notes(ctx: &mut Ctx, path: &str, tag: &str) -> Vec<Note> {
    let Some(text) = ctx.zip.text(path) else { return Vec::new() };
    let Ok(xml) = util::parse_xml(&text) else { return Vec::new() };
    let base = path.rsplit_once('/').map(|(b, _)| b).unwrap_or("");
    let file = path.rsplit('/').next().unwrap_or("");
    let saved = std::mem::replace(&mut ctx.rels, util::relationships(&mut ctx.zip, &format!("{base}/_rels/{file}.rels"), base));
    let mut notes = Vec::new();
    for note in xml.root_element().children().filter(|n| n.tag_name().name() == tag) {
        if matches!(attr(note, "type"), Some("separator" | "continuationSeparator" | "continuationNotice")) {
            continue;
        }
        let Some(id) = attr(note, "id") else { continue };
        let mut blocks = read_blocks(ctx, note);
        // Drop the reference mark the DOCX layout repeats at the start of the note.
        if let Some(Block::Paragraph(p)) = blocks.first_mut() {
            p.inlines.retain(|i| !matches!(i, Inline::Note { .. }));
            if let Some(Inline::Text(run)) = p.inlines.first_mut() {
                let trimmed = run.text.trim_start().to_string();
                run.text = trimmed;
            }
        }
        notes.push(Note { id: id.to_string(), blocks });
    }
    ctx.rels = saved;
    notes
}

fn read_comments(ctx: &mut Ctx, path: &str) -> Vec<Comment> {
    let Some(text) = ctx.zip.text(path) else { return Vec::new() };
    let Ok(xml) = util::parse_xml(&text) else { return Vec::new() };
    xml.root_element()
        .children()
        .filter(|n| n.tag_name().name() == "comment")
        .map(|c| {
            let blocks = read_blocks(ctx, c);
            let text = blocks
                .iter()
                .filter_map(|b| if let Block::Paragraph(p) = b { Some(p.plain()) } else { None })
                .collect::<Vec<_>>()
                .join("\n");
            Comment {
                id: attr(c, "id").unwrap_or("").to_string(),
                author: attr(c, "author").unwrap_or("").to_string(),
                date: attr(c, "date").unwrap_or("").to_string(),
                text,
                ..Default::default()
            }
        })
        .collect()
}

/// A section's setup, with the headers and footers it names.
fn page_setup(ctx: &mut Ctx, sect: Node) -> PageSetup {
    let mut page = plain_setup(sect);
    crate::pagex::read_section(&mut page, sect);
    page.x.title_page = on_off(sect, "titlePg").unwrap_or(false);
    let mut own = crate::pagex::SectionParts::default();
    for (name, kind, which) in crate::pagex::PARTS {
        let reference = sect.children().filter(|n| n.tag_name().name() == format!("{kind}Reference")).find(|r| attr(*r, "type").unwrap_or("default") == which);
        let Some(path) = reference.and_then(|r| attr(r, "id")).and_then(|id| ctx.rels.get(id)).cloned() else { continue };
        let blocks = read_part(ctx, &path);
        if let Some(slot) = own.slot(name) {
            *slot = Some(blocks);
        }
    }
    page.x.own = (!own.is_empty()).then(|| Box::new(own));
    page
}

fn plain_setup(sect: Node) -> PageSetup {
    let mut page = PageSetup::a4();
    let tw = |node: Option<Node>, name: &str| node.and_then(|n| attr(n, name)).and_then(|v| v.parse::<f32>().ok()).map(|v| crate::rtfx::mm_of(v.round() as i32));
    let size = child(sect, "pgSz");
    if let (Some(w), Some(h)) = (tw(size, "w"), tw(size, "h")) {
        page.width = util::round2(w);
        page.height = util::round2(h);
    }
    let margin = child(sect, "pgMar");
    for (field, name) in [
        (&mut page.margin_top, "top"),
        (&mut page.margin_bottom, "bottom"),
        (&mut page.margin_left, "left"),
        (&mut page.margin_right, "right"),
        (&mut page.header_distance, "header"),
        (&mut page.footer_distance, "footer"),
    ] {
        if let Some(value) = tw(margin, name) {
            *field = util::round2(value.abs());
        }
    }
    if let Some(cols) = child(sect, "cols") {
        page.columns = attr(cols, "num").and_then(|v| v.parse().ok()).unwrap_or(1).max(1);
        if let Some(space) = tw(Some(cols), "space") {
            page.column_gap = util::round2(space);
        }
        page.column_line = attr(cols, "sep").is_some_and(|v| v == "1" || v == "true" || v == "on");
    }
    if let Some(start) = child(sect, "pgNumType").and_then(|n| attr(n, "start")).and_then(|v| v.parse().ok()) {
        page.start_number = start;
    }
    page.continuous = child_val(sect, "type") == Some("continuous");
    page.vertical = matches!(child_val(sect, "textDirection"), Some("tbRl" | "tbRlV" | "rl" | "rlV"));
    page
}

// ───────────────────────── body

fn read_blocks(ctx: &mut Ctx, parent: Node) -> Vec<Block> {
    let mut blocks = Vec::new();
    for node in parent.children().filter(|n| n.is_element()) {
        match node.tag_name().name() {
            "p" => {
                // A table of contents written as a bare field (no content control): Word
                // keeps the entries as paragraphs; here it becomes one TOC block again.
                if ctx.toc_depth > 0 {
                    let after = ctx.toc_depth + field_events(node).iter().map(|e| match e {
                        FieldEvent::Begin => 1,
                        FieldEvent::End => -1,
                        _ => 0,
                    }).sum::<i32>();
                    if after > 0 {
                        ctx.toc_depth = after;
                        continue;
                    }
                    // The field ends here; what follows its end (the DOCX layout puts the next page
                    // break and heading there) is read, the entry before it is not.
                    ctx.field = vec![("\u{1}TOC".to_string(), true); ctx.toc_depth as usize];
                    ctx.toc_depth = 0;
                    let before = blocks.len();
                    read_paragraph(ctx, node, &mut blocks);
                    ctx.field.clear();
                    if blocks.len() == before + 1 && matches!(&blocks[before], Block::Paragraph(p) if p.inlines.is_empty()) {
                        blocks.pop();
                    }
                    continue;
                }
                if let Some((levels, depth, label, x)) = toc_field_start(node) {
                    blocks.push(Block::Toc { levels, label, x });
                    ctx.toc_depth = depth.max(0);
                    continue;
                }
                // The links of a master document (their text is in their own files).
                for link in node.descendants().filter(|n| n.tag_name().name() == "subDoc") {
                    if let Some(target) = attr(link, "id").and_then(|id| ctx.rels.get(id)) {
                        blocks.push(Block::SubDoc(SubDoc::new(&crate::master::uri_to_href(target))));
                        blocks.push(Block::SubDocEnd);
                    }
                }
                // A watermark's paragraph: the mark is the document's, the paragraph only holds it.
                if descendant(node, "textpath").is_some() {
                    if let Some(found) = read_watermark(node) {
                        ctx.watermark = Some(found);
                        if !node.descendants().any(|n| n.tag_name().name() == "t") {
                            continue;
                        }
                    }
                }
                if child(node, "subDoc").is_some() && !node.children().any(|n| n.tag_name().name() == "r") {
                    continue;
                }
                read_paragraph(ctx, node, &mut blocks)
            }
            "tbl" => blocks.push(Block::Table(read_table(ctx, node))),
            "commentRangeStart" | "commentRangeEnd" => comment_range(ctx, node),
            "permStart" => ctx.marks_before.extend(permission(node)),
            "permEnd" => match blocks.last_mut() {
                Some(Block::Paragraph(p)) => p.inlines.extend(permission(node)),
                _ => ctx.marks_before.extend(permission(node)),
            },
            "bookmarkStart" => {
                if let Some(mark) = bookmark(ctx, node) {
                    ctx.marks_before.push(mark);
                }
            }
            "bookmarkEnd" => {
                if let Some(mark) = bookmark(ctx, node) {
                    match blocks.last_mut() {
                        Some(Block::Paragraph(p)) => {
                            p.inlines.push(mark);
                            crate::marks::settle(p);
                        }
                        _ => ctx.marks_before.push(mark),
                    }
                }
            }
            "sdt" => {
                let gallery = descendant(node, "docPartGallery").and_then(|n| attr(n, "val")).unwrap_or("");
                if gallery.contains("Table of Contents") {
                    blocks.push(Block::Toc { levels: 3, label: String::new(), x: Default::default() });
                } else if let Some(content) = child(node, "sdtContent") {
                    let from = blocks.len();
                    blocks.extend(read_blocks(ctx, content));
                    if let Some(c) = child(node, "sdtPr").and_then(|pr| crate::wordml::read_control(pr, &ctx.prompts)) {
                        control_blocks(ctx, &c, &mut blocks[from..]);
                    }
                }
            }
            "customXml" | "smartTag" | "ins" | "moveTo" => blocks.extend(read_blocks(ctx, node)),
            "AlternateContent" => {
                if let Some(choice) = child(node, "Choice").or_else(|| child(node, "Fallback")) {
                    blocks.extend(read_blocks(ctx, choice));
                }
            }
            _ => {}
        }
    }
    blocks
}

/// A content control round whole paragraphs: each paragraph with text gets one of its own.
fn control_blocks(ctx: &mut Ctx, c: &Control, blocks: &mut [Block]) {
    for block in blocks {
        if let Block::Paragraph(p) = block {
            if !p.inlines.is_empty() || c.empty {
                crate::wordml::apply_control(c.clone(), &mut p.inlines, 0, &mut ctx.controls, &Marks::default());
            }
        }
    }
}

fn read_paragraph(ctx: &mut Ctx, p: Node, out: &mut Vec<Block>) {
    let mut para = Paragraph { style: "p".into(), ..Default::default() };
    let mut base_marks = Marks::default();
    let ppr = child(p, "pPr");
    let style_id = ppr.and_then(|n| child_val(n, "pStyle")).map(String::from).unwrap_or_else(|| ctx.default_style.clone());
    let style = resolved_style(ctx, &style_id);
    let mut num = style.num.clone();
    if let Some(mapped) = style_from_name(&style.name).or_else(|| style_from_name(&style_id)) {
        para.style = mapped.into();
    } else if let Some(level) = style.outline.filter(|l| *l < 6) {
        para.style = format!("h{}", level + 1);
    } else if let Some(own) = ctx.own_styles.get(&style_id).filter(|_| !takes_away(p)) {
        // A style of the document's own.
        para.style = own.id.clone();
        base_marks = beyond(&style.marks);
    } else if style.has_marks {
        // Another style: its look goes on the text.
        base_marks = style.marks.clone();
    }
    let own = para.style.starts_with("u-");
    if let Some(align) = &style.align {
        if align != "left" && !own {
            para.align = align.clone();
        }
    }
    if !own && !para.style.starts_with('h') && para.style != "title" && para.style != "subtitle" {
        para.space_before = style.space_before;
        para.space_after = style.space_after;
        para.line_height = style.line_height;
    }
    let mut mid_section = None;
    if let Some(ppr) = ppr {
        if let Some(jc) = child_val(ppr, "jc") {
            let a = align_of(jc);
            para.align = if a == "left" && !(own && style.align.as_ref().is_some_and(|s| s != "left")) { String::new() } else { a };
        }
        if let Some(ind) = child(ppr, "ind") {
            let tw = |names: &[&str]| names.iter().find_map(|n| attr(ind, n)).and_then(|v| v.parse::<f32>().ok()).map(util::twips_to_pt);
            para.indent_left = tw(&["left", "start"]).unwrap_or(0.0);
            para.indent_right = tw(&["right", "end"]).unwrap_or(0.0);
            para.indent_first = tw(&["firstLine"]).unwrap_or(0.0) - tw(&["hanging"]).unwrap_or(0.0);
        }
        if let Some(spacing) = child(ppr, "spacing") {
            if let Some(v) = attr(spacing, "before").and_then(|v| v.parse::<f32>().ok()) {
                para.space_before = Some(util::twips_to_pt(v));
            }
            if let Some(v) = attr(spacing, "after").and_then(|v| v.parse::<f32>().ok()) {
                para.space_after = Some(util::twips_to_pt(v));
            }
            if matches!(attr(spacing, "lineRule"), Some("exact" | "atLeast")) {
                para.line_height = None;
            } else if let Some(v) = line_height(spacing) {
                para.line_height = Some(v);
            }
        }
        if let Some(n) = child(ppr, "numPr") {
            let id = child_val(n, "numId").map(String::from);
            let level = child_val(n, "ilvl").and_then(|v| v.parse().ok()).unwrap_or(0);
            num = match id {
                Some(id) if id != "0" => Some((id, level)),
                Some(_) => None,
                None => num.map(|(id, _)| (id, level)),
            };
        }
        if let Some(tabs) = child(ppr, "tabs") {
            para.tabs = tabs
                .children()
                .filter(|n| n.is_element() && n.tag_name().name() == "tab")
                .filter_map(|n| {
                    let kind = match attr(n, "val")? {
                        "clear" => return None,
                        "center" => "center",
                        "right" | "end" => "right",
                        "decimal" => "decimal",
                        _ => "left",
                    };
                    let leader = match attr(n, "leader").unwrap_or("") {
                        "dot" | "middleDot" => "dot",
                        "hyphen" => "hyphen",
                        "underscore" | "heavy" => "underscore",
                        _ => "",
                    };
                    let pos = attr(n, "pos")?.parse::<f32>().ok()? / 20.0;
                    (pos >= 0.0).then(|| TabStop { pos, kind: kind.into(), leader: leader.into() })
                })
                .collect();
            para.tabs.sort_by(|a, b| a.pos.total_cmp(&b.pos));
        }
        if let Some(shd) = child(ppr, "shd") {
            para.shading = util::normalize_color(attr(shd, "fill").unwrap_or(""));
        }
        para.x.read_ppr(ppr);
        if para.style.starts_with('h') {
            para.x.outline = 0;
        }
        if let Some(bdr) = child(ppr, "pBdr") {
            crate::fmtx::read_paragraph_borders(&mut para, bdr);
        }
        para.page_break_before = on_off(ppr, "pageBreakBefore").unwrap_or(false);
        para.keep_with_next = on_off(ppr, "keepNext").unwrap_or(false);
        para.x.loose = on_off(ppr, "keepNext") == Some(false) && para.heading_level().is_some();
        para.keep_lines = on_off(ppr, "keepLines").unwrap_or(false);
        para.rtl = on_off(ppr, "bidi").unwrap_or(false);
        if let Some(rpr) = child(ppr, "rPr") {
            // The paragraph mark's own formatting: that of a line without text.
            if !p.descendants().any(|n| n.tag_name().name() == "t" && n.text().is_some_and(|t| !t.trim().is_empty())) {
                para.x.mark_size = util::round2(child_val(rpr, "sz").and_then(|v| v.parse::<f32>().ok()).unwrap_or(0.0) / 2.0);
                para.x.mark_font = child(rpr, "rFonts").and_then(|f| attr(f, "eastAsia").or_else(|| attr(f, "ascii"))).unwrap_or("").to_string();
            }
        }
        if let Some(sect) = child(ppr, "sectPr") {
            mid_section = Some(page_setup(ctx, sect));
        }
        // A tracked change of the paragraph's look: the look it had before.
        if let Some(change) = child(ppr, "pPrChange") {
            let old = child(change, "pPr");
            let old_id = old.and_then(|n| child_val(n, "pStyle")).map(String::from).unwrap_or_else(|| ctx.default_style.clone());
            let old_style = resolved_style(ctx, &old_id);
            let style = style_from_name(&old_style.name).or_else(|| style_from_name(&old_id)).map(String::from).or_else(|| old_style.outline.filter(|l| *l < 6).map(|l| format!("h{}", l + 1))).or_else(|| ctx.own_styles.get(&old_id).map(|s| s.id.clone())).unwrap_or_else(|| "p".into());
            let mut was = crate::fmtx::ParaWas { author: attr(change, "author").unwrap_or("").into(), date: attr(change, "date").unwrap_or("").into(), style, ..Default::default() };
            if let Some(old) = old {
                was.align = child_val(old, "jc").map(align_of).filter(|a| a != "left").unwrap_or_default();
                if let Some(ind) = child(old, "ind") {
                    let tw = |names: &[&str]| names.iter().find_map(|n| attr(ind, n)).and_then(|v| v.parse::<f32>().ok()).map(util::twips_to_pt);
                    was.indent_left = tw(&["left", "start"]).unwrap_or(0.0);
                    was.indent_right = tw(&["right", "end"]).unwrap_or(0.0);
                    was.indent_first = tw(&["firstLine"]).unwrap_or(0.0) - tw(&["hanging"]).unwrap_or(0.0);
                }
                if let Some(spacing) = child(old, "spacing") {
                    was.space_before = attr(spacing, "before").and_then(|v| v.parse::<f32>().ok()).map(util::twips_to_pt);
                    was.space_after = attr(spacing, "after").and_then(|v| v.parse::<f32>().ok()).map(util::twips_to_pt);
                    was.line_height = line_height(spacing);
                }
            }
            para.x.was = Some(Box::new(was));
        }
    }
    // (The headings' own numbers are the document's: look.x.outline.)
    if let Some((id, level)) = num.filter(|(id, _)| !(para.style.starts_with('h') && ctx.outline.as_ref() == Some(id))) {
        if let Some(levels) = ctx.numbering.get(&id) {
            let lvl = levels.get(&level).cloned().unwrap_or_default();
            if lvl.format != "none" {
                let (ordered, format) = number_format(&lvl.format, &lvl.text, level);
                para.list = Some(ListInfo { ordered, level, format, start: lvl.start.max(1), checked: None });
                // The list's own indent is drawn by the list.
                para.indent_left = 0.0;
                para.indent_first = 0.0;
            }
        }
    }
    // (A bookmark that begins between two paragraphs is in the next one.)
    let mut inlines: Vec<Inline> = std::mem::take(&mut ctx.marks_before);
    let mut pieces: Vec<(Paragraph, Block)> = Vec::new();
    read_inlines(ctx, p, &base_marks, &mut inlines, &mut |inlines: &mut Vec<Inline>| {
        // A page (or column) break inside the paragraph: the text so far is one paragraph, then the break.
        let column = matches!(inlines.last(), Some(Inline::Field { field }) if field == COLUMN_BREAK);
        if column {
            inlines.pop();
        }
        let mut first = para.clone();
        first.inlines = merge_runs(without_display_breaks(std::mem::take(inlines)));
        pieces.push((first, if column { Block::ColumnBreak } else { Block::PageBreak }));
    });
    let mut last = para;
    last.inlines = merge_runs(without_display_breaks(inlines));
    crate::marks::settle(&mut last);
    let had_break = !pieces.is_empty();
    for (piece, page_break) in pieces {
        if !piece.inlines.is_empty() {
            out.push(Block::Paragraph(piece));
        }
        out.push(page_break);
    }
    // A drop cap's framed paragraph: kept for the next paragraph, which it starts.
    let drop_lines = ppr.and_then(|n| child(n, "framePr")).filter(|f| matches!(attr(*f, "dropCap"), Some("drop" | "margin"))).map(|f| attr(f, "lines").and_then(|v| v.parse::<u8>().ok()).unwrap_or(3));
    if let Some(lines) = drop_lines {
        if last.inlines.is_empty() {
            return;
        }
        last.keep_with_next = false;
        ctx.drop_cap = Some((std::mem::take(&mut last.inlines), lines.clamp(2, 10)));
        return;
    }
    if let Some((letter, lines)) = ctx.drop_cap.take() {
        super::put_drop_cap(&mut last, letter, lines);
    }
    // A task list item: the box character written at its start.
    super::take_task_box(&mut last);
    let empty = last.inlines.is_empty();
    if empty && (!last.border.is_empty() || last.x.has_borders()) && last.style == "p" && last.list.is_none() && mid_section.is_none() {
        // An empty paragraph with only a border: a horizontal line.
        out.push(Block::Rule);
    } else if !(empty && (had_break || mid_section.is_some())) {
        out.push(Block::Paragraph(last));
    }
    if let Some(page) = mid_section {
        out.push(Block::SectionBreak { page });
    }
}

fn read_inlines(ctx: &mut Ctx, parent: Node, marks: &Marks, out: &mut Vec<Inline>, page_break: &mut dyn FnMut(&mut Vec<Inline>)) {
    for node in parent.children().filter(|n| n.is_element()) {
        match node.tag_name().name() {
            "r" => read_run(ctx, node, marks, out, page_break),
            "bookmarkStart" | "bookmarkEnd" => out.extend(bookmark(ctx, node)),
            "permStart" | "permEnd" => out.extend(permission(node)),
            "hyperlink" => {
                let mut m = marks.clone();
                m.link = match (attr(node, "id"), attr(node, "anchor")) {
                    (Some(id), _) => ctx.rels.get(id).cloned().unwrap_or_default(),
                    (None, Some(anchor)) => format!("#{anchor}"),
                    _ => String::new(),
                };
                read_inlines(ctx, node, &m, out, page_break);
            }
            "ins" | "del" | "moveFrom" | "moveTo" => {
                let mut m = marks.clone();
                let mut change = Change { author: attr(node, "author").unwrap_or("").into(), date: attr(node, "date").unwrap_or("").into(), ..Default::default() };
                if node.tag_name().name().starts_with("move") {
                    // A move: both halves carry the same name, the one its range start gives (else the time pairs them).
                    let start = format!("{}RangeStart", node.tag_name().name());
                    let named = std::iter::successors(node.prev_sibling_element(), |n| n.prev_sibling_element()).find(|n| n.tag_name().name() == start).and_then(|n| attr(n, "name"));
                    change.moved = named.map_or_else(|| format!("move{}", change.date.chars().filter(|c| c.is_ascii_digit()).collect::<String>()), str::to_string);
                }
                if matches!(node.tag_name().name(), "ins" | "moveTo") {
                    m.ins = Some(change);
                } else {
                    m.del = Some(change);
                }
                read_inlines(ctx, node, &m, out, page_break);
            }
            "smartTag" | "customXml" | "dir" | "bdo" => read_inlines(ctx, node, marks, out, page_break),
            "sdt" => {
                if let Some(content) = child(node, "sdtContent") {
                    let from = crate::wordml::open(out);
                    read_inlines(ctx, content, marks, out, page_break);
                    if let Some(c) = child(node, "sdtPr").and_then(|pr| crate::wordml::read_control(pr, &ctx.prompts)) {
                        crate::wordml::apply_control(c, out, from, &mut ctx.controls, marks);
                    } else {
                        crate::wordml::close(out, from);
                    }
                }
            }
            "fldSimple" => {
                let instr = attr(node, "instr").unwrap_or("").trim().to_string();
                if let Some(field) = field_kind(&instr) {
                    let result: String = node.descendants().filter(|n| n.tag_name().name() == "t").filter_map(|n| n.text()).collect();
                    let field = if crate::fieldcode::is_code(&field) { crate::fieldcode::with_result(&field, &result) } else { field };
                    out.push(Inline::Field { field });
                } else {
                    let mut m = marks.clone();
                    if let Some(link) = hyperlink_field(&instr) {
                        m.link = link;
                    }
                    read_inlines(ctx, node, &m, out, page_break);
                }
            }
            "commentRangeStart" | "commentRangeEnd" => comment_range(ctx, node),
            "oMath" | "oMathPara" => {
                // Written by MyOmniDocs: the TeX kept in a comment; from the DOCX layout: rebuilt from the OMML.
                let kept = node.descendants().find(|n| n.is_comment() && n.text().is_some_and(|t| t.starts_with("myomnidocs-tex:"))).and_then(|n| {
                    use base64::Engine;
                    let data = n.text()?.trim_start_matches("myomnidocs-tex:");
                    base64::engine::general_purpose::STANDARD.decode(data.trim()).ok().and_then(|b| String::from_utf8(b).ok())
                });
                let tex = kept.unwrap_or_else(|| {
                    let math = if node.tag_name().name() == "oMathPara" { node.descendants().find(|n| n.tag_name().name() == "oMath").unwrap_or(node) } else { node };
                    crate::math::omml_to_tex(math)
                });
                if !tex.is_empty() {
                    // A display equation (m:oMathPara) stands on its own lines, aligned as the DOCX layout has it.
                    let more = node.descendants().find_map(|n| n.text().filter(|_| n.is_comment())?.strip_prefix("myomnidocs-eq:")).and_then(|d| {
                        use base64::Engine;
                        serde_json::from_slice(&base64::engine::general_purpose::STANDARD.decode(d.trim()).ok()?).ok()
                    });
                    let mut place = if node.tag_name().name() == "oMathPara" {
                        let jc = descendant(node, "oMathParaPr").and_then(|pr| child(pr, "jc")).and_then(|j| attr(j, "val")).unwrap_or("center");
                        Place::new("topBottom", match jc { "left" => "left", "right" => "right", _ => "center" }, 0.0, 0.0, 6.0) // The DOCX layout has no distance: the editor's default
                    } else {
                        Place::default()
                    };
                    place.fx = more;
                    out.push(Inline::Equation { tex, place });
                }
            }
            _ => {}
        }
    }
}

/// The words of a field instruction: quoted texts as one word, nested fields (\u{2}…\u{3}) as one.
fn field_words(instr: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut chars = instr.chars().peekable();
    while let Some(&c) = chars.peek() {
        if c.is_whitespace() {
            chars.next();
            continue;
        }
        let mut word = String::new();
        if c == '"' || c == '\u{201c}' {
            chars.next();
            for c in chars.by_ref() {
                if c == '"' || c == '\u{201d}' {
                    break;
                }
                word.push(c);
            }
        } else if c == '\u{2}' {
            chars.next();
            word.push('\u{2}');
            for c in chars.by_ref() {
                if c == '\u{3}' {
                    break;
                }
                word.push(c);
            }
        } else {
            while let Some(&c) = chars.peek() {
                if c.is_whitespace() || c == '"' {
                    break;
                }
                word.push(c);
                chars.next();
            }
        }
        out.push(word);
    }
    out
}

/// A merge field's column name: MERGEFIELD Name \* MERGEFORMAT → Name.
fn mergefield_name(instr: &str) -> Option<String> {
    let words = field_words(instr);
    if !words.first()?.eq_ignore_ascii_case("MERGEFIELD") {
        return None;
    }
    let name = words.get(1).filter(|w| !w.starts_with('\\'))?.trim().to_string();
    (!name.is_empty()).then_some(name)
}

/// IF «field» op "value" "then" "else" → the if: field (only when the left side is a merge field).
fn if_field(instr: &str) -> Option<String> {
    let words = field_words(instr);
    if !words.first()?.eq_ignore_ascii_case("IF") {
        return None;
    }
    let field = mergefield_name(words.get(1)?.strip_prefix('\u{2}')?)?;
    let op = words.get(2)?.clone();
    if !matches!(op.as_str(), "=" | "<>" | "<" | ">" | "<=" | ">=") {
        return None;
    }
    let value = words.get(3).cloned().unwrap_or_default();
    let (op, value) = match (op.as_str(), value.as_str()) {
        ("=", "") => ("empty".to_string(), String::new()),
        ("<>", "") => ("notEmpty".to_string(), String::new()),
        ("=", v) if v.len() > 2 && v.starts_with('*') && v.ends_with('*') && !v[1..v.len() - 1].contains(['*', '?']) => ("contains".to_string(), v[1..v.len() - 1].to_string()),
        _ => (op, value),
    };
    let f = crate::merge::IfField { field, op, value, then: words.get(4).cloned().unwrap_or_default(), otherwise: words.get(5).cloned().unwrap_or_default() };
    Some(f.code())
}

/// Marks a column break among a run's inlines until the paragraph is split there.
const COLUMN_BREAK: &str = "\u{1}column";

pub(crate) fn field_kind(instr: &str) -> Option<String> {
    if let Some(name) = mergefield_name(instr) {
        return Some(format!("merge:{name}"));
    }
    if let Some(field) = if_field(instr) {
        return Some(field);
    }
    // A table formula: =SUM(ABOVE) \# "#,##0".
    if let Some(formula) = instr.trim().strip_prefix('=') {
        let (formula, switches) = formula.split_once('\\').map_or((formula, ""), |(f, s)| (f, s));
        let format = switches.strip_prefix('#').map(|s| s.trim().trim_matches('"').split("\\*").next().unwrap_or("").trim_end_matches(['"', ' ']).replace('|', "")).unwrap_or_default();
        return Some(format!("calc:|{format}|={}", formula.trim()));
    }
    if let Some(own) = instr.trim().strip_prefix("PRIVATE myomnidocs:") {
        return Some(own.trim().to_string());
    }
    let mut words = instr.split_whitespace();
    let word = words.next().unwrap_or("").to_ascii_uppercase();
    if word == "CITATION" {
        // A citation: CITATION Tag \p "12" \l 1033.
        let tag = words.next().filter(|w| !w.starts_with('\\'))?.trim_matches('"');
        let pages = instr.split("\\p").nth(1).map(|rest| rest.trim().trim_start_matches('"').split(['"', '\\']).next().unwrap_or("").trim().to_string()).unwrap_or_default();
        if tag.is_empty() || tag.contains(':') {
            return None;
        }
        return Some(if pages.is_empty() { format!("cite:{tag}") } else { format!("cite:{tag}:{pages}") });
    }
    if word == "XE" {
        // An index entry: XE "Main:Sub".
        let entry = instr.trim()[2..].trim();
        let entry = entry.strip_prefix('"').and_then(|e| e.split('"').next()).unwrap_or_else(|| entry.split_whitespace().next().unwrap_or(""));
        return (!entry.trim().is_empty()).then(|| format!("xe:{}", entry.trim()));
    }
    if word == "TA" {
        // A citation of the table of authorities: TA \l "Long citation" \c 1.
        let long = instr.split("\\l").nth(1).and_then(|rest| rest.split('"').nth(1)).unwrap_or("").trim().to_string();
        let category: usize = instr.split("\\c").nth(1).and_then(|rest| rest.split_whitespace().next()).and_then(|n| n.trim_matches('"').parse().ok()).unwrap_or(3);
        return (!long.is_empty()).then(|| format!("ta:{category}:{long}"));
    }
    if word == "DOCVARIABLE" {
        let name = instr.trim()[11..].trim();
        let name = name.strip_prefix('"').and_then(|e| e.split('"').next()).unwrap_or_else(|| name.split_whitespace().next().unwrap_or("")).trim();
        return (!name.is_empty() && !name.contains(':')).then(|| format!("var:{name}"));
    }
    if word == "SEQ" {
        // A caption number: SEQ Figure \* ARABIC.
        let label = words.next().filter(|w| !w.starts_with('\\'))?.trim_matches('"');
        return (!label.is_empty() && !label.contains(':')).then(|| format!("seq:{label}"));
    }
    // Cross-references, document properties, fill-ins, conditions … and fields with switches of their own.
    if crate::fieldcode::kept(instr) {
        return Some(crate::fieldcode::make(instr, ""));
    }
    Some(match word.as_str() {
        "PAGE" => "page",
        "NUMPAGES" => "pages",
        "DATE" => "date",
        "TIME" => "time",
        "TITLE" => "title",
        "AUTHOR" => "author",
        "FILENAME" => "filename",
        "MERGEREC" => "mergerec",
        "NEXT" => "mergenext",
        _ => return None,
    }
    .to_string())
}

pub(crate) fn hyperlink_field(instr: &str) -> Option<String> {
    let rest = instr.trim().strip_prefix("HYPERLINK")?.trim();
    if let Some(anchor) = rest.strip_prefix("\\l") {
        return Some(format!("#{}", anchor.trim().trim_matches('"')));
    }
    Some(rest.split('"').nth(1).unwrap_or(rest).to_string())
}

fn read_run(ctx: &mut Ctx, r: Node, base: &Marks, out: &mut Vec<Inline>, page_break: &mut dyn FnMut(&mut Vec<Inline>)) {
    let rpr = child(r, "rPr");
    let mut marks = base.clone();
    if let Some(rpr) = rpr {
        if let Some(char_style) = child_val(rpr, "rStyle") {
            let style = resolved_style(ctx, char_style);
            if let Some(own) = ctx.own_styles.get(char_style).filter(|s| s.kind == "char" && !takes_away(r)) {
                let mut more = beyond(&style.marks);
                more.x.border.clear();
                more.x.style = own.id.clone();
                marks = overlay(&marks, &more);
            } else if style.has_marks && !style.name.eq_ignore_ascii_case("hyperlink") {
                marks = overlay(&marks, &style.marks);
            }
        }
        let before = marks.clone();
        marks = run_marks(rpr, &marks);
        // A tracked change of the letters' look: the look they had before.
        if let Some(change) = child(rpr, "rPrChange") {
            let mut old = child(change, "rPr").map(|o| run_marks(o, &before)).unwrap_or_else(|| before.clone());
            old.x.was = None;
            marks.x.was = Some(Box::new(crate::fmtx::FormatWas { author: attr(change, "author").unwrap_or("").into(), date: attr(change, "date").unwrap_or("").into(), marks: old }));
        }
        // A language that is not the document's.
        if let Some(lang) = child(rpr, "lang").filter(|_| marks.x.lang.is_empty()) {
            let other = |name: &str, usual: &str| attr(lang, name).filter(|v| !v.is_empty() && !usual.is_empty() && *v != usual && *v != "en-US" && *v != "ko-KR").map(String::from);
            marks.x.lang = other("eastAsia", &ctx.languages.1).or_else(|| other("val", &ctx.languages.0)).unwrap_or_default();
        }
    }
    if let Some(id) = ctx.comments.last() {
        marks.comment = ctx.threads.root(id);
    }
    // Inside a complex field's instruction part: nothing shows.
    let in_instruction = ctx.field.last().is_some_and(|(_, showing)| !showing);
    for node in r.children().filter(|n| n.is_element()) {
        match node.tag_name().name() {
            // (A comment without a range: on the text before it.)
            "commentReference" => {
                let id = attr(node, "id").unwrap_or("").to_string();
                if !ctx.ranged.contains(&id) && !ctx.threads.parent.contains_key(&id) {
                    crate::commentx::mark_before(out, &id);
                }
            }
            "fldChar" => match attr(node, "fldCharType") {
                Some("begin") => {
                    ctx.field.push((String::new(), false));
                    if let Some(ff) = child(node, "ffData") {
                        ctx.form = Some((crate::wordml::read_form_field(ff), crate::wordml::form_choice(ff), crate::wordml::open(out)));
                    }
                }
                Some("separate") => {
                    // A field inside another's instruction (MERGEFIELD in IF): its result stays hidden.
                    let nested = ctx.field.len() > 1 && ctx.field.iter().rev().skip(1).any(|(_, showing)| !showing);
                    if let Some(top) = ctx.field.last_mut() {
                        top.1 = true;
                        if nested {
                            top.0 = format!("\u{1}{}", top.0);
                        } else if let Some(kind) = field_kind(&top.0) {
                            out.push(Inline::Field { field: kind });
                            // The result text that follows is the DOCX layout's cached value: hide it.
                            top.0 = format!("\u{1}{}", top.0);
                        }
                    }
                }
                Some("end") => {
                    if let Some((instr, showing)) = ctx.field.pop() {
                        // An older form field ends: its text is a content control.
                        if instr.trim().trim_start_matches('\u{1}').trim().starts_with("FORM") {
                            if let Some((c, choice, from)) = ctx.form.take() {
                                let from = from.min(out.len());
                                if !choice.is_empty() {
                                    crate::wordml::close(out, from);
                                    out.truncate(from);
                                    push_text(out, &choice, &marks);
                                }
                                crate::wordml::apply_control(c, out, from, &mut ctx.controls, &marks);
                                continue;
                            }
                        }
                        if let Some((shape, stack, letters)) = crate::wordml::read_enclosed(&instr).filter(|_| ctx.field.is_empty()) {
                            push_text(out, &letters, &Marks { enclose: shape, stack, ..marks.clone() });
                            continue;
                        }
                        if let Some(outer) = ctx.field.last_mut().filter(|(_, showing)| !showing) {
                            // Kept in the outer field's instruction, marked: IF \u{2}MERGEFIELD x\u{3} = …
                            outer.0.push_str(&format!("\u{2}{}\u{3}", instr.trim_start_matches('\u{1}').trim()));
                        } else if !showing {
                            if let Some(kind) = field_kind(&instr) {
                                out.push(Inline::Field { field: kind });
                            }
                        }
                    }
                }
                _ => {}
            },
            // A kept field (fieldcode.rs) keeps the result it shows.
            "t" if !in_instruction && ctx.field.last().is_some_and(|(i, _)| i.starts_with('\u{1}')) && matches!(out.last(), Some(Inline::Field { field }) if crate::fieldcode::is_code(field)) => {
                if let Some(Inline::Field { field }) = out.last_mut() {
                    field.push_str(node.text().unwrap_or(""));
                }
            }
            // A table formula's field keeps the result it shows.
            "t" if !in_instruction && ctx.field.last().is_some_and(|(i, _)| i.starts_with('\u{1}') && i.trim_start_matches('\u{1}').trim_start().starts_with('=')) => {
                if let Some(Inline::Field { field }) = out.last_mut() {
                    if let Some((shown, rest)) = field.strip_prefix("calc:").and_then(|f| f.split_once('|')) {
                        *field = format!("calc:{shown}{}|{rest}", node.text().unwrap_or("").replace('|', ""));
                    }
                }
            }
            "instrText" => {
                if let Some(top) = ctx.field.last_mut() {
                    top.0.push_str(node.text().unwrap_or(""));
                }
            }
            _ if in_instruction => {}
            _ if ctx.field.last().is_some_and(|(instr, _)| instr.starts_with('\u{1}')) => {}
            "t" | "delText" => {
                let mut m = marks.clone();
                if let Some(link) = ctx.field.iter().rev().find_map(|(instr, _)| hyperlink_field(instr)) {
                    m.link = link;
                }
                push_text(out, node.text().unwrap_or(""), &m);
            }
            "tab" | "ptab" => out.push(Inline::Tab),
            "br" | "cr" => match attr(node, "type") {
                Some("page") => page_break(out),
                Some("column") => {
                    out.push(Inline::Field { field: COLUMN_BREAK.into() });
                    page_break(out);
                }
                _ => out.push(Inline::Break),
            },
            "ruby" => {
                let from = crate::wordml::open(out);
                for r in child(node, "rubyBase").into_iter().flat_map(|b| children(b, "r")) {
                    read_run(ctx, r, &marks, out, page_break);
                }
                let above: String = child(node, "rt").into_iter().flat_map(|t| t.descendants()).filter(|n| n.tag_name().name() == "t").filter_map(|n| n.text()).collect();
                let under = child(node, "rubyPr").is_some_and(|p| child_val(p, "dirty") == Some("0"));
                // The whole word as one run.
                crate::wordml::close(out, from);
                let word: String = out.drain(from.min(out.len())..).filter_map(|i| if let Inline::Text(t) = i { Some(t) } else { None }).fold(String::new(), |mut w, t| { marks = t.marks; w.push_str(&t.text); w });
                push_text(out, &word, &Marks { ruby: above, ruby_under: under, ..marks.clone() });
            }
            "noBreakHyphen" => push_text(out, "\u{2011}", &marks),
            "softHyphen" => push_text(out, "\u{ad}", &marks),
            "sym" => {
                if let Some(c) = attr(node, "char").and_then(|v| u32::from_str_radix(v, 16).ok()).and_then(symbol_char) {
                    push_text(out, &c.to_string(), &marks);
                }
            }
            "footnoteReference" | "endnoteReference" => {
                if let Some(id) = attr(node, "id") {
                    out.push(Inline::Note { id: id.into(), endnote: node.tag_name().name() == "endnoteReference" });
                }
            }
            "drawing" => read_drawing(ctx, node, out),
            "pict" | "object" => read_vml(ctx, node, out),
            "AlternateContent" => {
                // Prefer the modern drawing; fall back to VML.
                if let Some(drawing) = child(node, "Choice").and_then(|c| descendant(c, "drawing")) {
                    let before = out.len();
                    read_drawing(ctx, drawing, out);
                    // A chart, diagram or drawing: its picture is the fallback's.
                    let added = out.len() == before + 1;
                    if let (Some(Inline::Image(image)), true) = (out.last_mut(), added) {
                        if image.graphic.is_some() {
                            let fallback = child(node, "Fallback").and_then(|f| descendant(f, "blip")).and_then(|b| attr(b, "embed"));
                            if let Some(src) = fallback.and_then(|id| image_src(ctx, id)) {
                                image.src = src;
                            }
                        }
                    }
                } else if let Some(fallback) = child(node, "Fallback") {
                    read_vml(ctx, fallback, out);
                }
            }
            _ => {}
        }
    }
}

/// Symbol fonts put their glyphs in the private use area (F0xx): map the usual ones.
fn symbol_char(code: u32) -> Option<char> {
    let code = if code >= 0xF000 { code - 0xF000 } else { code };
    Some(match code {
        0xFC => '✓',
        0xFB => '✗',
        0xA7 => '▪',
        0x6C => '●',
        0xA8 => '☐',
        0xFE => '☑',
        0xE0 => '→',
        0xD8 => '➢',
        0x4A => '☺',
        _ => char::from_u32(code)?,
    })
}

pub(crate) fn run_marks(rpr: Node, base: &Marks) -> Marks {
    let mut m = base.clone();
    if let Some(v) = on_off(rpr, "b") {
        (m.bold, m.x.no_bold) = (v, !v);
    }
    if let Some(v) = on_off(rpr, "i") {
        (m.italic, m.x.no_italic) = (v, !v);
    }
    if let Some(v) = on_off(rpr, "strike").filter(|s| *s).or_else(|| on_off(rpr, "dstrike")).or_else(|| on_off(rpr, "strike")) {
        m.strike = v;
    }
    if let Some(v) = on_off(rpr, "smallCaps") {
        m.small_caps = v;
    }
    if let Some(v) = on_off(rpr, "caps") {
        m.caps = v;
    }
    if let Some(u) = child(rpr, "u") {
        m.underline = match attr(u, "val").unwrap_or("single") {
            "none" | "0" => String::new(),
            "double" => "double".into(),
            "dotted" | "dottedHeavy" => "dotted".into(),
            "dash" | "dashedHeavy" | "dashLong" | "dotDash" | "dotDotDash" => "dashed".into(),
            "wave" | "wavyHeavy" | "wavyDouble" => "wavy".into(),
            _ => "single".into(),
        };
    }
    match child_val(rpr, "vertAlign") {
        Some("superscript") => {
            m.sup = true;
            m.sub = false;
        }
        Some("subscript") => {
            m.sub = true;
            m.sup = false;
        }
        Some("baseline") => {
            m.sup = false;
            m.sub = false;
        }
        _ => {}
    }
    if let Some(c) = child(rpr, "color") {
        // A theme colour is the document theme's (with its tint or shade), whatever value stands beside it.
        let themed = attr(c, "themeColor").and_then(|name| crate::theme::reading_color(name, attr(c, "themeTint"), attr(c, "themeShade")));
        if let Some(color) = themed.or_else(|| attr(c, "val").map(util::normalize_color)) {
            m.color = color;
        }
    }
    if let Some(h) = child_val(rpr, "highlight") {
        m.highlight = if h == "none" { String::new() } else { util::highlight_color(h) };
    } else if let Some(fill) = child(rpr, "shd").and_then(|s| attr(s, "fill")) {
        let color = util::normalize_color(fill);
        if !color.is_empty() {
            m.highlight = color;
        }
    }
    if let Some(size) = child_val(rpr, "sz").and_then(|v| v.parse::<f32>().ok()) {
        m.size = size / 2.0;
    }
    if let Some(spacing) = child_val(rpr, "spacing").and_then(|v| v.parse::<f32>().ok()) {
        m.spacing = util::twips_to_pt(spacing);
    }
    if let Some(fonts) = child(rpr, "rFonts") {
        if let Some(font) = attr(fonts, "ascii").or_else(|| attr(fonts, "hAnsi")).or_else(|| attr(fonts, "eastAsia")) {
            m.font = font.to_string();
        } else if let Some(name) = attr(fonts, "asciiTheme").or_else(|| attr(fonts, "hAnsiTheme")).or_else(|| attr(fonts, "eastAsiaTheme")) {
            // The heading or body font of the document's theme.
            let font = crate::theme::reading_font(name);
            if !font.is_empty() {
                m.font = font;
            }
        }
        if ["Courier New", "Consolas", "Courier", "Lucida Console", "Menlo"].contains(&m.font.as_str()) {
            m.code = true;
            m.font.clear();
        }
    }
    m.x.read_rpr(rpr);
    if m.x.asian_font.is_empty() {
        if let Some(name) = child(rpr, "rFonts").filter(|f| attr(*f, "eastAsia").is_none()).and_then(|f| attr(f, "eastAsiaTheme")) {
            m.x.asian_font = crate::theme::reading_font(name);
        }
    }
    if m.x.asian_font == m.font {
        m.x.asian_font.clear();
    }
    if m.underline.is_empty() {
        m.x.line_color.clear();
    }
    let effect = crate::wordml::read_effect(rpr);
    if !effect.is_empty() {
        m.effect = effect;
    }
    m
}

fn image_src(ctx: &mut Ctx, id: &str) -> Option<String> {
    // (By its file: each part of the document numbers its own.)
    let target = ctx.rels.get(id)?.clone();
    if let Some(src) = ctx.images.get(&target) {
        return Some(src.clone());
    }
    let bytes = ctx.zip.bytes(&target)?;
    let src = util::data_url(&bytes, &target.to_ascii_lowercase());
    ctx.images.insert(target, src.clone());
    Some(src)
}

fn read_drawing(ctx: &mut Ctx, drawing: Node, out: &mut Vec<Inline>) {
    let holder = drawing.children().find(|n| n.is_element());
    let Some(holder) = holder else { return };
    let (width, height) = child(holder, "extent")
        .map(|e| {
            let v = |n| attr(e, n).and_then(|v| v.parse::<f64>().ok()).map(util::emu_to_pt).unwrap_or(0.0);
            (util::round2(v("cx")), util::round2(v("cy")))
        })
        .unwrap_or((0.0, 0.0));
    let alt = child(holder, "docPr").and_then(|d| attr(d, "descr").or_else(|| attr(d, "title"))).unwrap_or("").to_string();
    let hidden = child(holder, "docPr").and_then(|d| attr(d, "hidden")).is_some_and(|v| v == "1" || v == "true");
    // Placement: in line, or anchored with its wrapping, alignment, offsets and distance from text.
    let mut placed = Image::default();
    if holder.tag_name().name() == "anchor" {
        let emu = |n: Node, name: &str| attr(n, name).and_then(|v| v.parse::<f64>().ok()).map(|v| util::round2(util::emu_to_pt(v)));
        let kind = holder.children().filter(|n| n.is_element()).map(|n| n.tag_name().name()).find(|name| name.starts_with("wrap")).unwrap_or("wrapNone");
        let wrap = match kind {
            "wrapSquare" | "wrapTight" | "wrapThrough" => "square",
            "wrapTopAndBottom" => "topBottom",
            _ if attr(holder, "behindDoc") == Some("1") => "behind",
            _ => "front",
        };
        let h = descendant(holder, "positionH");
        let align = h.and_then(|p| child(p, "align")).and_then(|a| a.text()).unwrap_or("");
        let align = match align {
            "right" | "outside" => "right",
            "center" => "center",
            "" => "",
            _ => "left",
        };
        placed.x = h.and_then(|p| child(p, "posOffset")).and_then(|o| o.text()).and_then(|v| v.trim().parse::<f64>().ok()).map(|v| util::round2(util::emu_to_pt(v))).unwrap_or(0.0);
        placed.y = descendant(holder, "positionV").and_then(|p| child(p, "posOffset")).and_then(|o| o.text()).and_then(|v| v.trim().parse::<f64>().ok()).map(|v| util::round2(util::emu_to_pt(v))).unwrap_or(0.0);
        placed.dist = emu(holder, "distL").or_else(|| emu(holder, "distT")).unwrap_or(0.0);
        // A square picture placed by an offset: on the side of the column it is nearer to.
        let align = if align.is_empty() && wrap == "square" && placed.x > 200.0 { "right" } else { align };
        placed.set_placement(wrap, if align.is_empty() { "left" } else { align });
        // (What our writer keeps of one that stands by the page.)
        if let Some(at) = crate::objx::own_node(holder).and_then(|o| attr(o, "at")) {
            let mut parts = at.split(' ');
            let mut number = || parts.next().and_then(|v| v.parse().ok()).unwrap_or(0.0);
            (placed.x, placed.y) = (number(), number());
            placed.set_placement(wrap, parts.next().unwrap_or(""));
        }
    }
    // A drawn shape or group our writer made.
    let spot = |placed: &Image| {
        let (wrap, align) = placed.placement();
        Place::new(wrap, align, placed.x, placed.y, placed.dist)
    };
    if crate::objx::own_node(holder).is_some_and(|o| attr(o, "kind").is_some()) {
        if let Some(mut shape) = object::drawn(ctx, holder, (width, height)) {
            shape.place = spot(&placed);
            out.extend(crate::export::hwp_object::parted(shape));
            return;
        }
    }
    // A chart, diagram or drawing (a group of plain lines and outlines): kept as data.
    if let Some(graphic) = read_graphic(ctx, holder) {
        let src = crate::graphics::picture_for(&graphic);
        out.push(Inline::Image(Image { src, width, height, alt, graphic: Some(graphic), ..placed }));
        return;
    }
    // A group of pictures and shapes, or a shape with more than a ready outline and plain text.
    let own_shape = descendant(holder, "graphicData").is_some_and(|d| child(d, "wsp").is_some());
    if descendant(holder, "wgp").is_some() || (own_shape && object::rich(holder)) {
        if let Some(mut shape) = object::drawn(ctx, holder, (width, height)).filter(|g| g.kind != "group" || !g.parts.is_empty()) {
            shape.place = spot(&placed);
            out.extend(crate::export::hwp_object::parted(shape));
            return;
        }
    }
    if let Some(blip) = descendant(holder, "blip") {
        if let Some(src) = attr(blip, "embed").and_then(|id| image_src(ctx, id)) {
            let mut fx = crate::objx::ImageX::read_drawing(holder);
            fx.read_positions(holder);
            if let Some(original) = fx.read_own(holder) {
                fx.original = image_src(ctx, &original).unwrap_or_default();
            }
            object::picture_files(ctx, holder, &mut fx);
            fx.hidden = hidden;
            out.push(Inline::Image(Image { src, width, height, alt, fx, ..placed }));
        }
        return;
    }
    let (wrap, align) = placed.placement();
    let place = Place::new(wrap, align, placed.x, placed.y, placed.dist);
    let box_name = child(holder, "docPr").and_then(|d| attr(d, "name")).unwrap_or("").to_string();
    // A text box that takes on the text of the one before it in its chain (the first holds all of it).
    if let Some(linked) = descendant(holder, "linkedTxbx") {
        out.push(Inline::Shape(Shape {
            kind: "textbox".into(),
            width,
            height,
            stroke: "#404040".into(),
            stroke_width: 1.0,
            place,
            name: box_name,
            next: format!("\u{0}chain:{}:{}", attr(linked, "id").unwrap_or("0"), attr(linked, "seq").and_then(|v| v.parse::<u32>().ok()).unwrap_or(1).max(1)),
            ..Default::default()
        }));
        return;
    }
    let chain = descendant(holder, "txbx").and_then(|t| attr(t, "id")).map(|id| format!("\u{0}chain:{id}:0"));
    // A text box or shape with text (wps:txbx).
    if let Some(content) = descendant(holder, "txbxContent") {
        let blocks = read_blocks(ctx, content);
        // A text box that holds only an equation (MyOmniDocs writes a floating equation so): the equation, placed as the box.
        if let [Block::Paragraph(p)] = blocks.as_slice() {
            let mut only = p.inlines.iter().filter(|i| !matches!(i, Inline::Text(t) if t.text.trim().is_empty()));
            if let (Some(Inline::Equation { tex, place: own }), None) = (only.next(), only.next()) {
                out.push(Inline::Equation { tex: tex.clone(), place: Place { fx: own.fx.clone(), ..place } });
                return;
            }
        }
        let text = blocks
            .iter()
            .filter_map(|b| if let Block::Paragraph(p) = b { Some(p.plain()) } else { None })
            .collect::<Vec<_>>()
            .join("\n");
        // A shape drawn as its own outline (export/docx.rs drawn_outline) is known by its name.
        let named = child(holder, "docPr").and_then(|d| attr(d, "name")).and_then(|n| n.split(' ').next()).map(str::to_lowercase);
        let drawn = named.filter(|n| descendant(holder, "custGeom").is_some() && (["triangle", "hexagon", "diamond", "star", "heart", "cloud"].contains(&n.as_str()) || crate::shapes::PRESETS.iter().any(|(k, _, _)| k == n)));
        let geometry = drawn.as_deref().or_else(|| descendant(holder, "prstGeom").and_then(|g| attr(g, "prst"))).unwrap_or("rect");
        // Its own fill and line (a solidFill further down may be the line's colour).
        let sp_pr = descendant(holder, "spPr");
        let color = |n: Option<Node>| n.and_then(|f| descendant(f, "srgbClr")).and_then(|c| attr(c, "val")).map(util::normalize_color).unwrap_or_default();
        let fill = color(sp_pr.and_then(|s| child(s, "solidFill")));
        let (stroke, stroke_width) = match sp_pr.and_then(|s| child(s, "ln")) {
            Some(ln) if child(ln, "noFill").is_some() => (String::new(), 0.0),
            Some(ln) => {
                let width = attr(ln, "w").and_then(|w| w.parse::<f64>().ok()).map(|w| util::round2(util::emu_to_pt(w))).unwrap_or(0.75);
                let c = color(child(ln, "solidFill"));
                (if c.is_empty() { "#000000".to_string() } else { c }, width)
            }
            // No line given: the DOCX layout's own (dark blue-grey, 1pt).
            None => ("#404040".to_string(), 1.0),
        };
        // The DOCX layout's preset shapes under MyOmniDocs's names (what export/docx.rs writes for each).
        let text_box = descendant(holder, "cNvSpPr").and_then(|n| attr(n, "txBox")).is_some_and(|v| v == "1" || v == "true");
        let kind = match geometry {
            "rect" if text_box => "textbox",
            "roundRect" => "roundrect",
            "rightArrow" => "arrow",
            "star5" => "star",
            "wedgeRoundRectCallout" | "wedgeRectCallout" => "callout",
            other => crate::shapes::kind_of_preset(other).unwrap_or(other),
        };
        out.push(Inline::Shape(Shape {
            kind: kind.to_string(),
            width,
            height,
            fill,
            stroke,
            stroke_width,
            text,
            place,
            fx: {
                let mut fx = crate::objx::ImageX::default();
                if let Some(sp) = sp_pr {
                    fx.read_sp(sp);
                }
                fx.read_positions(holder);
                fx.read_own(holder);
                fx.hidden = hidden;
                fx
            },
            name: if chain.is_some() { box_name } else { String::new() },
            next: chain.unwrap_or_default(),
            ..Default::default()
        }));
    }
}

/// The chart (its part), diagram (its data part) or drawing (a group of shapes) a drawing shows.
fn read_graphic(ctx: &mut Ctx, holder: Node) -> Option<Graphic> {
    use crate::graphics;
    let data = descendant(holder, "graphicData")?;
    let part = |ctx: &mut Ctx, id: Option<&str>| -> Option<String> {
        let target = ctx.rels.get(id?)?.clone();
        ctx.zip.text(&target)
    };
    let r = |n: Node, name: &str| n.attributes().find(|a| a.name() == name && a.namespace().is_some_and(|ns| ns.ends_with("/relationships"))).map(|a| a.value().to_string());
    match attr(data, "uri")? {
        graphics::URI_CHART => {
            let id = child(data, "chart").and_then(|c| r(c, "id"))?;
            let xml = part(ctx, Some(&id))?;
            let data = (graphics::hooks()?.read_chart_xml)(&xml)?;
            Some(Graphic { kind: "chart".into(), data })
        }
        graphics::URI_DIAGRAM => {
            let id = child(data, "relIds").and_then(|c| r(c, "dm"))?;
            let xml = part(ctx, Some(&id))?;
            let data = (graphics::hooks()?.read_diagram)(&xml)?;
            Some(Graphic { kind: "diagram".into(), data })
        }
        crate::wordml::URI_SHAPE => {
            let data = crate::wordml::read_art(data)?;
            Some(Graphic { kind: "wordart".into(), data })
        }
        graphics::URI_GROUP => {
            let mut data = graphics::read_drawing_docx(child(data, "wgp")?)?;
            if child(holder, "docPr").and_then(|d| attr(d, "name")).is_some_and(|n| n.starts_with("Ink")) {
                data["ink"] = serde_json::Value::Bool(true);
            }
            Some(Graphic { kind: "drawing".into(), data })
        }
        _ => None,
    }
}

fn read_vml(ctx: &mut Ctx, node: Node, out: &mut Vec<Inline>) {
    let object = embedded(ctx, node);
    let data = descendant(node, "imagedata");
    let src = data.and_then(|d| attr(d, "id")).and_then(|id| image_src(ctx, id));
    if src.is_none() && object.is_none() {
        return;
    }
    let src = src.unwrap_or_default();
    let style = node.descendants().find_map(|n| attr(n, "style").filter(|s| s.contains("width"))).unwrap_or("");
    let mut width = 0.0;
    let mut height = 0.0;
    for part in style.split(';') {
        if let Some((key, value)) = part.split_once(':') {
            match key.trim() {
                "width" => width = util::parse_length(value).unwrap_or(0.0),
                "height" => height = util::parse_length(value).unwrap_or(0.0),
                _ => {}
            }
        }
    }
    let Some(object) = object else {
        out.push(Inline::Image(Image { src, width, height, ..Default::default() }));
        return;
    };
    // (Its picture is often a metafile: what it shows, with the file kept.)
    let mut image = util::parse_data_url(&src).map(|(mime, b)| crate::officeart::found(&b, &format!("picture.{}", util::extension_of_mime(&mime)))).unwrap_or_default();
    (image.width, image.height) = (width, height);
    image.alt = descendant(node, "shape").and_then(|s| attr(s, "alt")).unwrap_or("").to_string();
    if style.contains("position:absolute") {
        let of = |name: &str| style.split(';').filter_map(|p| p.split_once(':')).find(|(k, _)| k.trim() == name).map(|(_, v)| v.trim().to_string());
        let at = |name: &str| of(name).and_then(|v| util::parse_length(&v)).unwrap_or(0.0);
        let (x, y) = (at("margin-left"), at("margin-top"));
        let wrapping = descendant(node, "wrap");
        match wrapping.and_then(|w| attr(w, "type")).filter(|w| *w != "none") {
            None => {
                image.set_placement(if of("z-index").is_some_and(|z| z.starts_with('-')) { "behind" } else { "front" }, "");
                (image.x, image.y) = (x, y);
            }
            Some(kind) => {
                let align = match of("mso-position-horizontal").as_deref() {
                    Some("right" | "outside") => "right",
                    Some("center") => "center",
                    Some("left" | "inside") => "left",
                    _ if x > 200.0 && kind != "topAndBottom" => "right",
                    _ => "left",
                };
                image.set_placement(if kind == "topAndBottom" { "topBottom" } else { "square" }, align);
                let room = ["top", "right", "bottom", "left"].map(|s| of(&format!("mso-wrap-distance-{s}")).and_then(|v| util::parse_length(&v)).unwrap_or(if matches!(s, "left" | "right") { 9.0 } else { 0.0 }));
                let side = wrapping.and_then(|w| attr(w, "side")).filter(|s| matches!(*s, "left" | "right" | "largest")).unwrap_or("");
                let contour = if matches!(kind, "tight" | "through") { kind } else { "" };
                if room.iter().all(|r| *r == room[3]) {
                    image.dist = room[3];
                }
                if room.iter().any(|r| *r != room[3]) || x != 0.0 || y != 0.0 || !side.is_empty() || !contour.is_empty() {
                    let obj = image.fx.more();
                    if room.iter().any(|r| *r != room[3]) {
                        obj.margins = room.map(f64::from).to_vec();
                    }
                    if x != 0.0 || y != 0.0 {
                        obj.at = vec![f64::from(x), f64::from(y)];
                    }
                    (obj.side, obj.contour) = (side.into(), contour.into());
                }
            }
        }
    }
    let title = data.and_then(|d| attr(d, "title")).unwrap_or("");
    let name = if title.contains('.') { title } else { &object.1 };
    crate::embedded::put(&mut image, &object.0, name, &object.2, object.3);
    out.push(Inline::Image(image));
}

/// The embedded file of an object: its storage, a name for it, the name of its kind, shown as an icon.
fn embedded(ctx: &mut Ctx, node: Node) -> Option<(Vec<u8>, String, String, bool)> {
    let object = descendant(node, "OLEObject").filter(|o| attr(*o, "Type") != Some("Link"))?;
    let target = attr(object, "id").and_then(|id| ctx.rels.get(id)).cloned()?;
    let bytes = ctx.zip.bytes(&target)?;
    let prog = attr(object, "ProgID").unwrap_or("").to_string();
    let icon = attr(object, "DrawAspect") == Some("Icon");
    if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        let name = crate::embedded::file_of(&bytes).map(|f| f.0).unwrap_or_default();
        let prog = if prog.is_empty() { crate::embedded::prog_of(&bytes) } else { prog };
        return Some((bytes, name, prog, icon));
    }
    let name = format!("object.{}", target.rsplit('.').next().unwrap_or("bin").to_ascii_lowercase());
    let storage = crate::embedded::storage(&name, &bytes)?;
    let prog = if prog.is_empty() { crate::embedded::prog_of(&storage) } else { prog };
    Some((storage, name, prog, icon))
}

// ───────────────────────── tables

/// A table without borders of its own may still draw them cell by cell (the DOCX layout does this for tables
/// it made from RTF or HTML): a visible side on any cell of the table's own rows counts.
fn cells_have_borders(tbl: Node) -> bool {
    children(tbl, "tr")
        .flat_map(|tr| children(tr, "tc"))
        .filter_map(|tc| child(tc, "tcPr").and_then(|pr| child(pr, "tcBorders")))
        .any(|b| b.children().filter(|n| n.is_element()).any(|side| !matches!(attr(side, "val").unwrap_or("none"), "none" | "nil")))
}

fn read_table(ctx: &mut Ctx, tbl: Node) -> Table {
    let mut table = Table { borders: "grid".into(), ..Default::default() };
    if let Some(grid) = child(tbl, "tblGrid") {
        table.widths = children(grid, "gridCol").filter_map(|c| attr(c, "w")).filter_map(|v| v.parse::<f32>().ok()).map(|v| util::round2(util::twips_to_pt(v))).collect();
    }
    if let Some(pr) = child(tbl, "tblPr") {
        if let Some(jc) = child_val(pr, "jc") {
            let a = align_of(jc);
            if a != "left" {
                table.align = a;
            }
        }
        // A floating table (the DOCX layout's "Around" text wrapping): the text goes around it, on the side away from it.
        if let Some(float) = child(pr, "tblpPr") {
            let twips = |name: &str| attr(float, name).and_then(|v| v.parse::<f32>().ok()).map(util::twips_to_pt).unwrap_or(0.0);
            let right = attr(float, "tblpXSpec") == Some("right") || (attr(float, "tblpXSpec").is_none() && attr(float, "horzAnchor") == Some("margin") && twips("tblpX") > 200.0);
            table.wrap = "square".into();
            table.align = if right { "right".into() } else { "left".into() };
            table.dist = util::round2(if right { twips("leftFromText") } else { twips("rightFromText") }.max(0.0));
        }
        table.x.read_tblpr(pr);
        if let Some(style) = child_val(pr, "tblStyle") {
            // (The plain grid every table has is no style of its own.)
            table.style = if style == "TableGrid" { String::new() } else { style.to_string() };
        }
        if let Some(borders) = child(pr, "tblBorders") {
            let sides: Vec<&str> = borders.children().filter(|n| n.is_element()).map(|n| attr(n, "val").unwrap_or("none")).collect();
            if !sides.is_empty() && sides.iter().all(|v| *v == "none" || *v == "nil") {
                table.borders = "none".into();
            } else {
                (table.borders, table.x.line) = crate::tablestyle::read_borders(borders);
            }
        } else if child_val(pr, "tblStyle").is_none() && !cells_have_borders(tbl) {
            table.borders = "none".into();
        }
        if child(pr, "tblBorders").is_none() && child_val(pr, "tblStyle").is_some_and(|s| s.to_ascii_lowercase().contains("grid")) {
            table.borders = "grid".into();
        }
        if let Some(caption) = child_val(pr, "tblCaption") {
            table.caption = caption.to_string();
        }
    }
    // Grid columns narrower than a point are slivers (the DOCX layout makes them from RTF and HTML
    // tables whose cell edges almost line up): they do not count as columns.
    let real: Vec<bool> = table.widths.iter().map(|w| *w >= 1.0).collect();
    // Real columns before each grid column.
    let real_before = |grid: usize| -> usize {
        if real.is_empty() {
            grid
        } else {
            (0..grid).filter(|c| real.get(*c).copied().unwrap_or(true)).count()
        }
    };
    // Vertical merges: grid column → (row index, cell index) of the cell that started it.
    let mut merges: HashMap<usize, (usize, usize)> = HashMap::new();
    for tr in children(tbl, "tr") {
        let mut row = Row::default();
        let mut column = 0usize;
        if let Some(pr) = child(tr, "trPr") {
            if let Some(h) = child(pr, "trHeight").and_then(|n| attr(n, "val")).and_then(|v| v.parse::<f32>().ok()) {
                row.height = util::round2(util::twips_to_pt(h));
            }
            table.x.keep_rows |= on_off(pr, "cantSplit").unwrap_or(false);
            if on_off(pr, "tblHeader").unwrap_or(false) && table.rows.len() as u32 == table.header_rows {
                table.header_rows += 1;
            }
            column += child_val(pr, "gridBefore").and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
        }
        let row_index = table.rows.len();
        // Where the next cell may start, and where the last one started (real columns).
        let mut next_real = 0usize;
        let mut last_start = 0usize;
        let cells: Vec<Node> = tr
            .children()
            .filter(|n| n.is_element())
            .flat_map(|n| match n.tag_name().name() {
                "tc" => vec![n],
                "sdt" => child(n, "sdtContent").map(|c| children(c, "tc").collect()).unwrap_or_default(),
                _ => Vec::new(),
            })
            .collect();
        for tc in cells {
            let pr = child(tc, "tcPr");
            let span = pr.and_then(|p| child_val(p, "gridSpan")).and_then(|v| v.parse::<usize>().ok()).unwrap_or(1).max(1);
            let vmerge = pr.and_then(|p| child(p, "vMerge")).map(|v| attr(v, "val").unwrap_or("continue").to_string());
            // Old-style horizontal merge: a continuing cell widens the one before it.
            let hmerge = pr.and_then(|p| child(p, "hMerge")).map(|v| attr(v, "val").unwrap_or("continue").to_string());
            let start = real_before(column).max(next_real);
            let end = real_before(column + span).max(start + 1);
            if hmerge.as_deref() == Some("continue") {
                if let Some(last) = row.cells.last_mut() {
                    let end = real_before(column + span).max(next_real);
                    last.colspan = (end - last_start).max(1) as u32;
                    next_real = last_start + last.colspan as usize;
                    column += span;
                    continue;
                }
            }
            if vmerge.as_deref() == Some("continue") {
                if let Some(&(r, c)) = merges.get(&column) {
                    if let Some(cell) = table.rows.get_mut(r).and_then(|row| row.cells.get_mut(c)) {
                        cell.rowspan += 1;
                    }
                }
                column += span;
                next_real = end;
                continue;
            }
            let mut cell = Cell { colspan: (end - start) as u32, ..Default::default() };
            last_start = start;
            next_real = end;
            if let Some(pr) = pr {
                cell.x = crate::objx::CellX::read_tcpr(pr);
                if let Some(fill) = child(pr, "shd").and_then(|s| attr(s, "fill")) {
                    cell.shading = util::normalize_color(fill);
                }
                if let Some(v) = child_val(pr, "vAlign") {
                    cell.valign = match v {
                        "center" => "middle",
                        "bottom" => "bottom",
                        _ => "",
                    }
                    .into();
                }
                if let Some(b) = child(pr, "tcBorders") {
                    cell.borders = [["top", "top"], ["right", "end"], ["bottom", "bottom"], ["left", "start"]]
                        .iter()
                        .map(|names| {
                            let Some(side) = names.iter().find_map(|n| child(b, n)) else { return String::new() };
                            let style = match attr(side, "val").unwrap_or("nil") {
                                "nil" | "none" => return "none".to_string(),
                                "dashed" | "dashSmallGap" | "dotDash" | "dotDotDash" => "dashed",
                                "dotted" => "dotted",
                                "double" | "triple" => "double",
                                _ => "solid",
                            };
                            let width = attr(side, "sz").and_then(|v| v.parse::<f32>().ok()).unwrap_or(4.0) / 8.0;
                            crate::cellborders::line(width, style, attr(side, "color").unwrap_or(""))
                        })
                        .collect();
                }
            }
            cell.blocks = read_blocks(ctx, tc);
            if vmerge.as_deref() == Some("restart") {
                merges.insert(column, (row_index, row.cells.len()));
            } else {
                merges.remove(&column);
            }
            row.cells.push(cell);
            column += span;
        }
        table.rows.push(row);
    }
    if real.iter().any(|r| !r) {
        table.widths = table.widths.iter().zip(&real).filter(|(_, r)| **r).map(|(w, _)| *w).collect();
    }
    crate::cellborders::settle(&mut table);
    table
}

// ───────────────────────── the styles as changed in the document (Modify style)

/// The look of the built-in styles a styles.xml gives (font, size, colour… per own style id).
fn style_looks(text: &str) -> HashMap<&'static str, StyleSpec> {
    let mut out = HashMap::new();
    let Ok(xml) = util::parse_xml(text) else { return out };
    for style in xml.descendants().filter(|n| n.tag_name().name() == "style") {
        let Some(id) = attr(style, "styleId") else { continue };
        let Some((own, _)) = StyleSpec::WORD_IDS.iter().find(|(_, word)| *word == id) else { continue };
        let mut spec = StyleSpec { id: (*own).to_string(), ..Default::default() };
        if let Some(rpr) = child(style, "rPr") {
            let marks = run_marks(rpr, &Marks::default());
            spec.font = marks.font;
            spec.size = marks.size;
            spec.color = marks.color;
            spec.bold = Some(marks.bold);
            spec.italic = Some(marks.italic);
            spec.underline = Some(!marks.underline.is_empty() && marks.underline != "none");
        } else {
            (spec.bold, spec.italic, spec.underline) = (Some(false), Some(false), Some(false));
        }
        if let Some(ppr) = child(style, "pPr") {
            spec.align = child_val(ppr, "jc").map(align_of).unwrap_or_default();
            if let Some(spacing) = child(ppr, "spacing") {
                spec.space_before = attr(spacing, "before").and_then(|v| v.parse::<f32>().ok()).map(util::twips_to_pt);
                spec.space_after = attr(spacing, "after").and_then(|v| v.parse::<f32>().ok()).map(util::twips_to_pt);
                spec.line_height = line_height(spacing);
            }
        }
        out.insert(*own, spec);
    }
    out
}

/// What a document's built-in styles change from MyOmniDocs's own (as it writes them): the styles of
/// a document made in the DOCX layout, or changed with Modify style.
fn changed_styles(text: &str) -> Vec<StyleSpec> {
    let base = style_looks(&crate::export::docx::styles_xml(&Document::default()));
    let own = style_looks(text);
    let unbolded: Vec<&str> = util::parse_xml(text).map(|xml| {
        let off = |s: &Node| child(*s, "rPr").is_some_and(|r| on_off(r, "b") == Some(false));
        let of = |s: Node| StyleSpec::WORD_IDS.iter().find(|(_, w)| attr(s, "styleId") == Some(*w)).map(|(id, _)| *id);
        xml.descendants().filter(|n| n.tag_name().name() == "style").filter(off).filter_map(of).collect()
    }).unwrap_or_default();
    let mut out = Vec::new();
    for (id, _) in StyleSpec::WORD_IDS {
        let (Some(new), Some(old)) = (own.get(id), base.get(id)) else { continue };
        let mut spec = StyleSpec { id: id.to_string(), ..Default::default() };
        if !new.font.is_empty() && new.font != old.font {
            spec.font = new.font.clone();
        }
        if new.size > 0.0 && (new.size - old.size).abs() > 0.01 {
            spec.size = new.size;
        }
        if !new.color.is_empty() && !new.color.eq_ignore_ascii_case(&old.color) {
            spec.color = new.color.clone();
        }
        spec.bold = (new.bold != old.bold).then_some(new.bold.unwrap_or(false));
        // (This program's older files did not say that the headings are bold: their size and colour tell.)
        if spec.bold == Some(false) && !unbolded.contains(&id) && new.size == old.size && new.color.eq_ignore_ascii_case(&old.color) {
            spec.bold = None;
        }
        spec.italic = (new.italic != old.italic).then_some(new.italic.unwrap_or(false));
        spec.underline = (new.underline != old.underline).then_some(new.underline.unwrap_or(false));
        if !new.align.is_empty() && new.align != old.align {
            spec.align = new.align.clone();
        }
        let differs = |a: Option<f32>, b: Option<f32>| a.is_some_and(|a| b.is_none_or(|b| (a - b).abs() > 0.05));
        if differs(new.space_before, old.space_before) {
            spec.space_before = new.space_before;
        }
        if differs(new.space_after, old.space_after) {
            spec.space_after = new.space_after;
        }
        if differs(new.line_height, old.line_height) {
            spec.line_height = new.line_height;
        }
        if !spec.is_empty() {
            out.push(spec);
        }
    }
    out
}

// ───────────────────────── the sources (customXml, the DOCX layout's bibliography part)

fn read_sources(ctx: &mut Ctx, doc: &mut Document) {
    let names: Vec<String> = ctx.zip.names().into_iter().filter(|n| n.starts_with("customXml/item") && n.ends_with(".xml") && !n.contains("Props")).collect();
    for name in names {
        let Some(text) = ctx.zip.text(&name) else { continue };
        let Ok(xml) = util::parse_xml(&text) else { continue };
        let root = xml.root_element();
        if root.tag_name().name() != "Sources" {
            continue;
        }
        doc.citation_style = match attr(root, "StyleName").unwrap_or("").to_ascii_lowercase().as_str() {
            s if s.starts_with("mla") => "mla",
            s if s.starts_with("chicago") => "chicago",
            s if s.starts_with("ieee") => "ieee",
            _ => "apa",
        }
        .to_string();
        for source in children(root, "Source") {
            let text_of = |name: &str| child(source, name).map(|n| n.text().unwrap_or("").trim().to_string()).unwrap_or_default();
            let tag = text_of("Tag");
            if tag.is_empty() {
                continue;
            }
            let people: Vec<String> = source
                .descendants()
                .filter(|n| n.tag_name().name() == "Person" && n.ancestors().any(|a| a.tag_name().name() == "Author" && a.parent().is_some_and(|b| b.tag_name().name() == "Author")))
                .map(|p| {
                    let part = |n: &str| child(p, n).and_then(|x| x.text()).unwrap_or("").trim().to_string();
                    let (last, first) = (part("Last"), part("First"));
                    if first.is_empty() { last } else { format!("{last}, {first}") }
                })
                .collect();
            let journal = [text_of("JournalName"), text_of("InternetSiteTitle"), text_of("PeriodicalTitle")].into_iter().find(|s| !s.is_empty()).unwrap_or_default();
            doc.sources.push(Source {
                tag,
                kind: crate::export::docx::source_kind(&text_of("SourceType")).to_string(),
                author: people.join("; "),
                title: text_of("Title"),
                year: text_of("Year"),
                publisher: text_of("Publisher"),
                city: text_of("City"),
                journal,
                volume: text_of("Volume"),
                issue: text_of("Issue"),
                pages: text_of("Pages"),
                url: text_of("URL"),
            });
        }
    }
}

/// The line breaks that set a display equation off from the text around it (Word needs them to show
/// it alone on its line; in MyOmniDocs its placement does that): one before it and one after it go.
pub(super) fn without_display_breaks(inlines: Vec<Inline>) -> Vec<Inline> {
    let display = |i: Option<&Inline>| matches!(i, Some(Inline::Equation { place, .. }) if place.wrap == "topBottom");
    let mut out: Vec<Inline> = Vec::with_capacity(inlines.len());
    for (i, inline) in inlines.iter().enumerate() {
        if matches!(inline, Inline::Break) && (display(inlines.get(i + 1)) || (i > 0 && display(inlines.get(i - 1)))) {
            continue;
        }
        out.push(inline.clone());
    }
    out
}
