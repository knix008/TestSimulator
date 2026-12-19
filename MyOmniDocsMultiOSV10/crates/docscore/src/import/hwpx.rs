//! HWPX documents (OWPML): a ZIP package with Contents/header.xml (fonts, character and
//! paragraph shapes, styles, border fills), Contents/sectionN.xml (the text) and BinData/.

use super::hwpdoc::{self, CellAt, CharShape, Fill, Header, LineKind, Mapper, ParaOut, ParaShape, StyleDef, LANGS};
use crate::model::*;
use crate::util::{self, attr, child, children, descendant, Node, ZipIn};
use std::collections::HashMap;

pub const MIMETYPE: &str = "application/hwp+zip";

/// A ZIP package is HWPX when its mimetype says so or it has Contents/header.xml.
pub fn is_hwpx(zip: &mut ZipIn) -> bool {
    zip.text("mimetype").is_some_and(|m| m.trim() == MIMETYPE) || zip.has("Contents/header.xml")
}

struct Ctx<'m> {
    zip: ZipIn,
    mapper: &'m Mapper<'m>,
    /// Manifest item id → path in the package.
    items: HashMap<String, String>,
    pictures: HashMap<String, Option<(Vec<u8>, String)>>,
    footnotes: Vec<Note>,
    endnotes: Vec<Note>,
    headers: Vec<(bool, String, Vec<Block>)>,
    page: Option<PageSetup>,
    columns: Option<(u8, f32)>,
    /// The ids of the content controls read so far.
    controls: Vec<String>,
}

pub fn read(bytes: &[u8]) -> util::Result<Document> {
    let mut zip = ZipIn::open(bytes)?;
    let header_text = zip.text("Contents/header.xml").ok_or("not an HWPX document: Contents/header.xml is missing")?;
    let header_xml = util::parse_xml(&header_text)?;
    let header = read_header(header_xml.root());
    let mut doc = Document::new();

    // The manifest: package items and the order of the sections.
    let mut items = HashMap::new();
    let mut spine = Vec::new();
    let hpf_path = zip.names().into_iter().find(|n| n.to_ascii_lowercase().ends_with("content.hpf")).unwrap_or_else(|| "Contents/content.hpf".into());
    if let Some(text) = zip.text(&hpf_path) {
        if let Ok(xml) = util::parse_xml(&text) {
            for item in xml.descendants().filter(|n| n.tag_name().name() == "item") {
                if let (Some(id), Some(href)) = (attr(item, "id"), attr(item, "href")) {
                    items.insert(id.to_string(), href.trim_start_matches('/').to_string());
                }
            }
            for itemref in xml.descendants().filter(|n| n.tag_name().name() == "itemref") {
                if let Some(path) = attr(itemref, "idref").and_then(|id| items.get(id)) {
                    if path.to_ascii_lowercase().contains("section") {
                        spine.push(path.clone());
                    }
                }
            }
            read_metadata(xml.root(), &mut doc);
        }
    }
    if spine.is_empty() {
        let mut sections: Vec<(u32, String)> = zip
            .names()
            .into_iter()
            .filter_map(|n| {
                let number = n.strip_prefix("Contents/section")?.strip_suffix(".xml")?.parse().ok()?;
                Some((number, n))
            })
            .collect();
        sections.sort();
        spine = sections.into_iter().map(|(_, n)| n).collect();
    }
    if spine.is_empty() {
        return Err("the HWPX document has no sections".into());
    }

    let mapper = Mapper::new(&header);
    let mut ctx = Ctx { zip, mapper: &mapper, items, pictures: HashMap::new(), footnotes: Vec::new(), endnotes: Vec::new(), headers: Vec::new(), page: None, columns: None, controls: Vec::new() };
    for (index, path) in spine.iter().enumerate() {
        let Some(text) = ctx.zip.text(path) else { continue };
        let xml = util::parse_xml(&text)?;
        let before = ctx.page.clone();
        let blocks = read_paragraphs(&mut ctx, xml.root_element());
        if index == 0 {
            if let Some(page) = &ctx.page {
                doc.page = page.clone();
            }
        } else if let Some(page) = ctx.page.clone().filter(|p| Some(p) != before.as_ref()) {
            doc.blocks.push(Block::SectionBreak { page });
        } else {
            doc.blocks.push(Block::PageBreak);
        }
        doc.blocks.extend(blocks);
    }
    if let Some((columns, gap)) = ctx.columns {
        doc.page.columns = columns;
        doc.page.column_gap = gap;
    }
    for (is_header, apply, blocks) in std::mem::take(&mut ctx.headers) {
        let (every, even) = if is_header { (&mut doc.header, &mut doc.even_header) } else { (&mut doc.footer, &mut doc.even_footer) };
        match apply.as_str() {
            "EVEN" => {
                *even = blocks;
                doc.different_odd_even = true;
            }
            "ODD" => {
                *every = blocks;
                doc.different_odd_even = true;
            }
            _ => *every = blocks,
        }
    }
    doc.footnotes = std::mem::take(&mut ctx.footnotes);
    doc.endnotes = std::mem::take(&mut ctx.endnotes);
    mapper.finish(&mut doc);
    if doc.blocks.is_empty() {
        doc.blocks.push(Block::para("p", ""));
    }
    Ok(doc)
}

fn read_metadata(root: Node, doc: &mut Document) {
    let Some(meta) = descendant(root, "metadata") else { return };
    for node in meta.children().filter(|n| n.is_element()) {
        let text = node.text().unwrap_or("").trim().to_string();
        match node.tag_name().name() {
            "title" => doc.meta.title = text,
            "language" => doc.meta.language = text,
            "meta" => {
                let value = if text.is_empty() { attr(node, "content").filter(|c| *c != "text").unwrap_or("").to_string() } else { text };
                match attr(node, "name").unwrap_or("") {
                    "creator" => doc.meta.author = value,
                    "subject" => doc.meta.subject = value,
                    "description" => doc.meta.description = value,
                    "keyword" | "keywords" => doc.meta.keywords = value,
                    "CreatedDate" => doc.meta.created = value,
                    "ModifiedDate" => doc.meta.modified = value,
                    _ => {}
                }
            }
            _ => {}
        }
    }
}

fn num<T: std::str::FromStr + Default>(node: Node, name: &str) -> T {
    attr(node, name).and_then(|v| v.trim().parse().ok()).unwrap_or_default()
}

fn on(node: Node, name: &str) -> bool {
    matches!(attr(node, name), Some("1" | "true"))
}

/// #RRGGBB → #rrggbb ("" for none and unparsable values).
fn color(value: Option<&str>) -> String {
    match value {
        Some(v) if v.len() == 7 && v.starts_with('#') && v[1..].chars().all(|c| c.is_ascii_hexdigit()) => v.to_ascii_lowercase(),
        _ => String::new(),
    }
}

const LANG_NAMES: [&str; LANGS] = ["HANGUL", "LATIN", "HANJA", "JAPANESE", "OTHER", "SYMBOL", "USER"];
const LANG_ATTRS: [&str; LANGS] = ["hangul", "latin", "hanja", "japanese", "other", "symbol", "user"];

/// Grows a list so `index` is in it.
fn slot<T: Default>(list: &mut Vec<T>, index: usize) -> &mut T {
    if list.len() <= index {
        list.resize_with(index + 1, T::default);
    }
    &mut list[index]
}

fn read_header(root: Node) -> Header {
    let mut h = Header::default();
    for face in root.descendants().filter(|n| n.tag_name().name() == "fontface") {
        let lang = attr(face, "lang").unwrap_or("HANGUL");
        let Some(k) = LANG_NAMES.iter().position(|l| *l == lang) else { continue };
        for font in children(face, "font") {
            let id: usize = num(font, "id");
            *slot(&mut h.fonts[k], id) = attr(font, "face").unwrap_or("").to_string();
        }
    }
    for k in 1..LANGS {
        if h.fonts[k].is_empty() {
            h.fonts[k] = h.fonts[0].clone();
        }
    }
    for fill in root.descendants().filter(|n| n.tag_name().name() == "borderFill") {
        let id: usize = num(fill, "id");
        let borders = ["leftBorder", "rightBorder", "topBorder", "bottomBorder"].iter().any(|name| child(fill, name).is_some_and(|b| attr(b, "type").is_some_and(|t| t != "NONE")));
        let brush = descendant(fill, "winBrush");
        let sides = ["topBorder", "rightBorder", "bottomBorder", "leftBorder"]
            .iter()
            .map(|name| match child(fill, name).filter(|b| attr(*b, "type").is_some_and(|t| t != "NONE")) {
                None => "none".to_string(),
                Some(b) => crate::cellborders::line(attr(b, "width").and_then(util::parse_length).unwrap_or(0.34), crate::hwpfields::line_of_name(attr(b, "type").unwrap_or("")), attr(b, "color").unwrap_or("")),
            })
            .collect();
        h.fills.insert(id, Fill { borders, sides, color: color(brush.and_then(|b| attr(b, "faceColor"))) });
    }
    for pr in root.descendants().filter(|n| n.tag_name().name() == "charPr") {
        let id: usize = num(pr, "id");
        *slot(&mut h.chars, id) = char_pr(pr);
    }
    for pr in root.descendants().filter(|n| n.tag_name().name() == "paraPr") {
        let id: usize = num(pr, "id");
        *slot(&mut h.paras, id) = para_pr(pr);
    }
    for style in root.descendants().filter(|n| n.tag_name().name() == "style") {
        let id: usize = num(style, "id");
        *slot(&mut h.styles, id) = StyleDef {
            name: attr(style, "name").unwrap_or("").to_string(),
            eng_name: attr(style, "engName").unwrap_or("").to_string(),
            para: num(style, "paraPrIDRef"),
            chars: num(style, "charPrIDRef"),
            is_char: attr(style, "type") == Some("CHAR"),
        };
    }
    h
}

fn char_pr(pr: Node) -> CharShape {
    let mut c = CharShape { height: attr(pr, "height").and_then(|v| v.parse().ok()).unwrap_or(1000), ..Default::default() };
    let per_lang = |name: &str, out: &mut dyn FnMut(usize, i64)| {
        if let Some(node) = child(pr, name) {
            for (k, a) in LANG_ATTRS.iter().enumerate() {
                if let Some(v) = attr(node, a).and_then(|v| v.parse::<i64>().ok()) {
                    out(k, v);
                }
            }
        }
    };
    per_lang("fontRef", &mut |k, v| c.faces[k] = v.max(0) as usize);
    per_lang("relSz", &mut |k, v| c.rel_size[k] = v.clamp(1, 250) as u8);
    per_lang("spacing", &mut |k, v| c.spacing[k] = v.clamp(-50, 50) as i8);
    c.color = hwpdoc::text_color(color(attr(pr, "textColor")));
    let shade = color(attr(pr, "shadeColor"));
    if shade != "#ffffff" {
        c.shade = shade;
    }
    c.bold = child(pr, "bold").is_some();
    c.italic = child(pr, "italic").is_some();
    if let Some(u) = child(pr, "underline") {
        if attr(u, "type").is_some_and(|t| t != "NONE") {
            c.underline = hwpdoc::underline_kind_name(attr(u, "shape").unwrap_or("SOLID")).to_string();
        }
    }
    c.strike = child(pr, "strikeout").is_some_and(|s| attr(s, "shape").is_some_and(|v| v != "NONE" && v != "3D"));
    c.sup = child(pr, "supscript").is_some() || child(pr, "superscript").is_some();
    c.sub = child(pr, "subscript").is_some();
    c.outline = child(pr, "outline").is_some_and(|o| attr(o, "type").is_some_and(|t| t != "NONE"));
    c.shadow = child(pr, "shadow").filter(|s| attr(*s, "type").is_some_and(|t| t != "NONE")).map(|s| {
        let rgb = color(attr(s, "color"));
        (if rgb.is_empty() { "#b2b2b2".to_string() } else { rgb }, num(s, "offsetX"), num(s, "offsetY"))
    });
    c
}

/// The margin and line spacing of a paragraph shape: written directly or inside hp:switch, with
/// the scale that brings its values to paragraph units (the unit-aware branch holds HWPUNIT,
/// half the legacy values the default branch and the binary format keep).
fn para_part<'a, 'i>(pr: Node<'a, 'i>, name: &str) -> Option<(Node<'a, 'i>, i32)> {
    if let Some(n) = child(pr, name) {
        return Some((n, 1));
    }
    let switch = child(pr, "switch")?;
    if let Some(n) = child(switch, "default").and_then(|d| child(d, name)) {
        return Some((n, 1));
    }
    child(switch, "case").and_then(|c| child(c, name)).map(|n| (n, 2))
}

fn para_pr(pr: Node) -> ParaShape {
    let mut p = ParaShape::default();
    if let Some(align) = child(pr, "align") {
        p.align = match attr(align, "horizontal").unwrap_or("JUSTIFY") {
            "LEFT" => "left",
            "RIGHT" => "right",
            "CENTER" => "center",
            _ => "justify",
        };
    }
    if let Some(heading) = child(pr, "heading") {
        p.head = match attr(heading, "type").unwrap_or("NONE") {
            "OUTLINE" => 1,
            "NUMBER" => 2,
            "BULLET" => 3,
            _ => 0,
        };
        p.level = num(heading, "level");
    }
    if let Some(b) = child(pr, "breakSetting") {
        p.keep_with_next = on(b, "keepWithNext");
        p.keep_lines = on(b, "keepLines");
        p.page_break_before = on(b, "pageBreakBefore");
    }
    if let Some((margin, scale)) = para_part(pr, "margin") {
        let value = |name: &str| child(margin, name).map(|n| num::<i32>(n, "value") * scale).unwrap_or(0);
        p.indent = value("intent");
        p.left = value("left");
        p.right = value("right");
        p.prev = value("prev");
        p.next = value("next");
    }
    if let Some((line, scale)) = para_part(pr, "lineSpacing") {
        let value: i32 = num(line, "value");
        p.line = if attr(line, "type").unwrap_or("PERCENT") == "PERCENT" { value } else { value * scale };
        p.line_kind = match attr(line, "type").unwrap_or("PERCENT") {
            "FIXED" => LineKind::Fixed,
            "BETWEEN_LINES" => LineKind::BetweenLines,
            "AT_LEAST" => LineKind::AtLeast,
            _ => LineKind::Percent,
        };
    }
    if let Some(border) = child(pr, "border") {
        p.border_fill = num(border, "borderFillIDRef");
    }
    p
}

fn read_paragraphs(ctx: &mut Ctx, parent: Node) -> Vec<Block> {
    let mut out = Vec::new();
    for p in children(parent, "p") {
        out.extend(read_paragraph(ctx, p));
    }
    out
}

/// The paragraphs of an element's hp:subList.
fn sub_list(ctx: &mut Ctx, node: Node) -> Vec<Block> {
    match child(node, "subList") {
        Some(list) => read_paragraphs(ctx, list),
        None => Vec::new(),
    }
}

fn read_paragraph(ctx: &mut Ctx, p: Node) -> Vec<Block> {
    let para_shape: usize = num(p, "paraPrIDRef");
    let style: usize = num(p, "styleIDRef");
    let template = ctx.mapper.paragraph(para_shape, style);
    let style_id = template.style.clone();
    let mut lead = Vec::new();
    if on(p, "pageBreak") || ctx.mapper.page_break_before(para_shape) {
        lead.push(Block::PageBreak);
    }
    let mut out = ParaOut::new(template);
    let mut link = String::new();
    for run in children(p, "run") {
        let shape: usize = num(run, "charPrIDRef");
        for node in run.children().filter(|n| n.is_element()) {
            match node.tag_name().name() {
                "t" => text(ctx, node, shape, &style_id, &link, &mut out),
                "secPr" => section(ctx, node),
                "ctrl" => {
                    for c in node.children().filter(|n| n.is_element()) {
                        if c.tag_name().name() == "fieldEnd" && out.field.is_some() {
                            let marks = ctx.mapper.marks(shape, &style_id, "");
                            out.end_field(&mut ctx.controls, &marks);
                        }
                        control(ctx, c, &mut out, &mut link);
                    }
                }
                "tbl" => {
                    let table = table(ctx, node);
                    out.block(Block::Table(table));
                }
                "pic" => picture(ctx, node, &mut out),
                "dutmal" => {
                    let part = |name: &str| child(node, name).map(|n| n.descendants().filter_map(|t| if t.is_text() { t.text() } else { None }).collect::<String>()).unwrap_or_default();
                    let word = part("mainText");
                    let mut marks = ctx.mapper.marks(shape, &style_id, &word);
                    marks.ruby = part("subText");
                    marks.ruby_under = attr(node, "posType") == Some("BOTTOM");
                    out.text(&word, &marks);
                }
                "compose" => {
                    let letters = attr(node, "composeText").unwrap_or("").to_string();
                    let marks = ctx.mapper.marks(shape, &style_id, &letters);
                    let marks = crate::hwpfields::overlapped(crate::hwpfields::circle_of_name(attr(node, "circleType").unwrap_or("")), attr(node, "composeType") == Some("SPREAD"), &letters, marks);
                    out.text(&letters, &marks);
                }
                "container" => {
                    for pic in node.descendants().filter(|n| n.tag_name().name() == "pic") {
                        picture(ctx, pic, &mut out);
                    }
                }
                "rect" | "ellipse" | "polygon" | "curve" | "arc" | "textart" => {
                    if let Some(draw) = child(node, "drawText") {
                        let blocks = sub_list(ctx, draw);
                        if blocks.iter().any(|b| matches!(b, Block::Paragraph(p) if !p.plain().trim().is_empty())) {
                            out.after.extend(blocks);
                        }
                    }
                }
                _ => {}
            }
        }
    }
    lead.extend(out.finish());
    lead
}

fn text(ctx: &Ctx, t: Node, shape: usize, style: &str, link: &str, out: &mut ParaOut) {
    let mut buffer = String::new();
    let flush = |buffer: &mut String, out: &mut ParaOut| {
        if !buffer.is_empty() {
            let mut marks = ctx.mapper.marks(shape, style, buffer);
            marks.link = link.to_string();
            out.text(buffer, &marks);
            buffer.clear();
        }
    };
    for node in t.children() {
        if node.is_text() {
            buffer.push_str(node.text().unwrap_or(""));
            continue;
        }
        match node.tag_name().name() {
            "tab" => {
                flush(&mut buffer, out);
                out.inlines.push(Inline::Tab);
            }
            "lineBreak" => {
                flush(&mut buffer, out);
                out.inlines.push(Inline::Break);
            }
            "hyphen" => buffer.push('-'),
            "nbSpace" => buffer.push('\u{a0}'),
            "fwSpace" => buffer.push(' '),
            // Track-change and highlighter marks hold their text in the same element.
            _ => buffer.push_str(&node.descendants().filter(|n| n.is_text()).map(|n| n.text().unwrap_or("")).collect::<String>()),
        }
    }
    flush(&mut buffer, out);
}

fn section(ctx: &mut Ctx, sec: Node) {
    if let Some(page) = child(sec, "pagePr") {
        let margin = child(page, "margin");
        let m = |name: &str| margin.map(|n| num::<i64>(n, name)).unwrap_or(0);
        // landscape="NARROWLY" lays the paper on its side ("WIDELY" is upright).
        let landscape = attr(page, "landscape") == Some("NARROWLY");
        let gutter = if attr(page, "gutterType") == Some("TOP_BOTTOM") { 0 } else { m("gutter") };
        ctx.page = Some(hwpdoc::page_setup(num(page, "width"), num(page, "height"), m("left"), m("right"), m("top"), m("bottom"), m("header"), m("footer"), gutter, landscape));
        if let Some(page) = &mut ctx.page {
            page.vertical = attr(sec, "textDirection").is_some_and(|d| d.starts_with("VERTICAL"));
        }
    }
}

fn control(ctx: &mut Ctx, c: Node, out: &mut ParaOut, link: &mut String) {
    match c.tag_name().name() {
        "colPr" => {
            if ctx.columns.is_none() {
                let count: u8 = num(c, "colCount");
                let gap: i64 = num(c, "sameGap");
                ctx.columns = Some((count.max(1), if gap > 0 { hwpdoc::unit_mm(gap) } else { 12.7 }));
            }
        }
        name @ ("header" | "footer") => {
            let apply = attr(c, "applyPageType").unwrap_or("BOTH").to_string();
            let is_header = name == "header";
            let blocks = sub_list(ctx, c);
            if !ctx.headers.iter().any(|(h, a, _)| *h == is_header && *a == apply) {
                ctx.headers.push((is_header, apply, blocks));
            }
        }
        name @ ("footNote" | "endNote") => {
            let blocks = sub_list(ctx, c);
            let endnote = name == "endNote";
            let notes = if endnote { &mut ctx.endnotes } else { &mut ctx.footnotes };
            let id = format!("{}{}", if endnote { "e" } else { "" }, notes.len() + 1);
            let mut blocks = blocks;
            if let Some(Block::Paragraph(p)) = blocks.first_mut() {
                if let Some(Inline::Text(run)) = p.inlines.first_mut() {
                    if run.text.starts_with(' ') {
                        run.text = run.text.trim_start().to_string();
                    }
                }
            }
            notes.push(Note { id: id.clone(), blocks });
            out.inlines.push(Inline::Note { id, endnote });
        }
        "autoNum" => {
            if attr(c, "numType") == Some("PAGE") {
                out.inlines.push(Inline::Field { field: "page".into() });
            }
        }
        "fieldBegin" => {
            if matches!(attr(c, "type"), Some("CLICK_HERE" | "CLICKHERE")) {
                let param = |name: &str| c.descendants().find(|n| n.tag_name().name() == "stringParam" && attr(*n, "name") == Some(name)).and_then(|n| n.text()).unwrap_or("").to_string();
                let mut control = crate::hwpfields::read_click(&param("Command"), attr(c, "name").unwrap_or(""));
                if control.prompt.is_empty() {
                    control.prompt = param("Direction").trim().to_string();
                }
                control.lock_edit = attr(c, "editable") == Some("0");
                out.field = Some((control, out.inlines.len()));
            }
            if attr(c, "type") == Some("HYPERLINK") {
                let param = |name: &str| c.descendants().find(|n| n.tag_name().name() == "stringParam" && attr(*n, "name") == Some(name)).and_then(|n| n.text()).map(str::to_string);
                *link = param("Path").filter(|p| !p.is_empty()).or_else(|| param("Command").map(|c| super::hwp::hyperlink_target(&c))).unwrap_or_default();
            }
        }
        "fieldEnd" => link.clear(),
        _ => {}
    }
}

fn table(ctx: &mut Ctx, tbl: Node) -> Table {
    let rows: usize = num(tbl, "rowCnt");
    let fill: usize = num(tbl, "borderFillIDRef");
    let mut borders = ctx.mapper.has_borders(fill);
    let mut cells = Vec::new();
    for (r, tr) in children(tbl, "tr").enumerate() {
        for (k, tc) in children(tr, "tc").enumerate() {
            let fill: usize = num(tc, "borderFillIDRef");
            borders |= ctx.mapper.has_borders(fill);
            let addr = child(tc, "cellAddr");
            let span = child(tc, "cellSpan");
            let valign = child(tc, "subList").and_then(|s| attr(s, "vertAlign")).unwrap_or("TOP");
            cells.push(CellAt {
                row: addr.map(|a| num(a, "rowAddr")).unwrap_or(r),
                col: addr.map(|a| num(a, "colAddr")).unwrap_or(k),
                rowspan: span.map(|s| num::<u32>(s, "rowSpan")).unwrap_or(1).max(1),
                colspan: span.map(|s| num::<u32>(s, "colSpan")).unwrap_or(1).max(1),
                width: child(tc, "cellSz").map(|s| num(s, "width")).unwrap_or(0),
                shading: ctx.mapper.fill_color(fill),
                borders: ctx.mapper.sides(fill),
                valign: match valign {
                    "CENTER" => "middle".into(),
                    "BOTTOM" => "bottom".into(),
                    _ => String::new(),
                },
                blocks: sub_list(ctx, tc),
            });
        }
    }
    let mut table = hwpdoc::table_from_cells(cells, rows, borders);
    table.caption = caption_text(ctx, tbl);
    if on(tbl, "repeatHeader") && table.rows.len() > 1 && children(tbl, "tr").next().is_some_and(|tr| children(tr, "tc").any(|tc| on(tc, "header"))) {
        table.header_rows = 1;
    }
    if let Some(pos) = child(tbl, "pos") {
        if attr(pos, "treatAsChar") != Some("1") {
            table.align = match attr(pos, "horzAlign") {
                Some("CENTER") => "center".into(),
                Some("RIGHT") => "right".into(),
                _ => String::new(),
            };
        }
    }
    table
}

fn picture(ctx: &mut Ctx, pic: Node, out: &mut ParaOut) {
    let Some(img) = descendant(pic, "img") else { return };
    let Some(id) = attr(img, "binaryItemIDRef") else { return };
    let Some((bytes, name)) = bin_item(ctx, id) else { return };
    let size = child(pic, "curSz").filter(|s| num::<i64>(*s, "width") > 0).or_else(|| child(pic, "sz"));
    let (w, h) = size.map(|s| (num(s, "width"), num(s, "height"))).unwrap_or((0, 0));
    let pos = child(pic, "pos");
    let inline = pos.is_none_or(|p| attr(p, "treatAsChar") == Some("1"));
    let wrap = match attr(pic, "textWrap").unwrap_or("SQUARE") {
        "TOP_AND_BOTTOM" => 1,
        "BEHIND_TEXT" => 2,
        "IN_FRONT_OF_TEXT" => 3,
        _ => 0,
    };
    let alt = child(pic, "shapeComment").and_then(|n| n.text()).unwrap_or("");
    let mut image = hwpdoc::picture(&bytes, &name, w, h, inline, wrap, alt);
    if let Inline::Image(img) = &mut image {
        img.caption = caption_text(ctx, pic);
    }
    out.inlines.push(image);
}

/// The text of an object's hp:caption.
fn caption_text(ctx: &mut Ctx, node: Node) -> String {
    let Some(caption) = child(node, "caption") else { return String::new() };
    let parts: Vec<String> = sub_list(ctx, caption).iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p.plain().trim().to_string()) } else { None }).filter(|t| !t.is_empty()).collect();
    parts.join(" ")
}

fn bin_item(ctx: &mut Ctx, id: &str) -> Option<(Vec<u8>, String)> {
    if let Some(found) = ctx.pictures.get(id) {
        return found.clone();
    }
    let path = ctx.items.get(id).cloned().or_else(|| ctx.zip.names().into_iter().find(|n| n.starts_with("BinData/") && n.rsplit('/').next().and_then(|f| f.split('.').next()) == Some(id)));
    let found = path.and_then(|p| ctx.zip.bytes(&p).map(|b| (b, p.to_ascii_lowercase())));
    ctx.pictures.insert(id.to_string(), found.clone());
    found
}
