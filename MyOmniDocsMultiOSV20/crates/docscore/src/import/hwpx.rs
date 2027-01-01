//! HWPX documents (OWPML): a ZIP package with Contents/header.xml (fonts, character and
//! paragraph shapes, styles, border fills), Contents/sectionN.xml (the text) and BinData/.

/// The drawing objects (elements of a run).
#[path = "hwpx_drawing.rs"]
mod drawing;
pub use drawing::{LINE_NAMES, LINKS, SHADOWS, SIZES};

use super::hwpdoc::{self, CharShape, Fill, Header, LineKind, Mapper, ParaOut, ParaShape, StyleDef, LANGS};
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
    /// The headers and footers read so far (hwpbands.rs).
    bands: crate::hwpbands::Bands,
    /// The setup of the section being read, and the section's text that is done (above new columns).
    page: PageSetup,
    done: Vec<hwpdoc::SectionRead>,
    /// The paragraph being read is the section's first; new columns start at the one being read.
    first: bool,
    new_columns: Option<PageSetup>,
    /// The setup of the section before one that begins in the middle of a file.
    ended: Option<PageSetup>,
    /// The page's border fill: id, the room outside it, from the text; the numbering of the headings.
    fill: (usize, i64, bool),
    outline: usize,
    /// What the first page of the section hides.
    hide: u32,
    /// The shapes of footnotes and endnotes (of the first section), and the section's master pages.
    notes: Vec<crate::hwplook::NoteShape>,
    masters: Vec<(&'static str, Vec<Block>)>,
    /// Where the page number stands of its own ("BOTTOM_CENTER"), with what is beside it.
    page_number: Option<(String, String)>,
    /// The comments and tracked changes (hwpmarks.rs).
    inside: crate::hwpmarks::Inside,
    /// The ids of the content controls read so far.
    controls: Vec<String>,
    /// A section has its background on its first page only.
    first_fill: bool,
}

pub fn read(bytes: &[u8]) -> util::Result<Document> {
    let mut zip = ZipIn::open(bytes)?;
    let header_text = zip.text("Contents/header.xml").ok_or("not an HWPX document: Contents/header.xml is missing")?;
    let header_xml = util::parse_xml(&header_text)?;
    // (The package's version, 1.4: as two numbers.)
    let physical = zip.text("version.xml").and_then(|t| {
        let xml = util::parse_xml(&t).ok()?;
        let (major, minor) = attr(xml.root_element(), "xmlVersion")?.split_once('.')?;
        Some((major.parse::<u32>().ok()?, minor.parse::<u32>().ok()?) >= (1, 4))
    });
    let mut header = read_header(header_xml.root(), physical);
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

    // (The bullets that are pictures, now that the files are known.)
    for n in header_xml.descendants().filter(|n| n.tag_name().name() == "bullet" && on(*n, "useImage")) {
        let Some(id) = child(n, "img").and_then(|i| attr(i, "binaryItemIDRef")) else { continue };
        let path = items.get(id).cloned().or_else(|| zip.names().into_iter().find(|f| f.starts_with("BinData/") && f.rsplit('/').next().and_then(|f| f.split('.').next()) == Some(id)));
        if let Some(file) = path.and_then(|p| Some((zip.bytes(&p)?, p.to_ascii_lowercase()))) {
            header.bullets.insert(num(n, "id"), super::hwp_object::bullet(Some(&file)));
        }
    }
    let mapper = Mapper::new(&header);
    let mut ctx = Ctx { zip, mapper: &mapper, items, pictures: HashMap::new(), footnotes: Vec::new(), endnotes: Vec::new(), bands: Default::default(), page: PageSetup::a4(), done: Vec::new(), first: true, new_columns: None, ended: None, fill: (0, 0, false), outline: 0, hide: 0, notes: Vec::new(), masters: Vec::new(), page_number: None, inside: Default::default(), controls: Vec::new(), first_fill: false };
    ctx.inside.changes = read_changes(header_xml.root());
    let mut sections = Vec::new();
    for path in &spine {
        let Some(text) = ctx.zip.text(path) else { continue };
        let xml = util::parse_xml(&text)?;
        ctx.first = true;
        if let Some(p) = descendant(xml.root(), "pagePr") {
            let margin = child(p, "margin");
            let m = |name: &str| margin.map_or(0, |n| num::<i64>(n, name));
            let (w, h) = (num::<i64>(p, "width"), num::<i64>(p, "height"));
            let wide = if attr(p, "landscape") == Some("NARROWLY") { w.max(h) } else { w };
            mapper.width.set((wide - m("left") - m("right") - m("gutter")).max(7200) as f32 / hwpdoc::UNIT_PT);
        }
        ctx.page.continuous = false;
        (ctx.page.x.restart, ctx.page.start_number) = (false, 1);
        let mut blocks = Vec::new();
        let mut below = hwpdoc::LineBelow::default();
        let mut places = super::hwp_lines::Places::default();
        for p in children(xml.root_element(), "p") {
            let segs: Vec<Node> = child(p, "linesegarray").into_iter().flat_map(|a| children(a, "lineseg")).collect();
            let lines = segs.first().zip(segs.last()).map(|(a, b)| (num(*a, "vertpos"), num(*b, "vertpos")));
            let at = segs.first().map(|a| (num(*a, "vertpos"), num::<i64>(*a, "vertsize") + num::<i64>(*a, "spacing")));
            ctx.bands.paragraph(!ctx.first && on(p, "pageBreak"), lines);
            let mut read = read_paragraph(&mut ctx, p);
            let ended = ctx.ended.take();
            if let Some(mut page) = ctx.new_columns.take().or_else(|| ended.is_some().then(|| ctx.page.clone())) {
                hwpdoc::column_change(&mut page, &mut read);
                let now = std::mem::replace(&mut ctx.page, page);
                let page = ended.unwrap_or(now);
                ctx.done.push(hwpdoc::SectionRead { page, blocks: std::mem::take(&mut blocks) });
                below = Default::default();
                places.columns();
            }
            below.paragraph(&mut blocks, &read, at);
            places.paragraph(&mut read, &segs.iter().map(|s| (num(*s, "vertpos"), num::<i64>(*s, "vertsize") + num::<i64>(*s, "spacing"))).collect::<Vec<_>>());
            blocks.extend(read);
            ctx.first = false;
        }
        let (fill, space, inside) = ctx.fill;
        let from = sections.len();
        sections.append(&mut ctx.done);
        sections.push(hwpdoc::SectionRead { page: ctx.page.clone(), blocks });
        places.finish(sections[from..].iter_mut().map(|s| &mut s.blocks[..]));
        let mut own = ctx.bands.section(from, &mut doc);
        if let Some((place, side)) = ctx.page_number.take() {
            hwpdoc::page_number(&mut own, sections[from..].iter_mut().map(|s| &mut s.blocks[..]), &place, &side);
        }
        // (Of what the first page hides: what there is.)
        let numbers = own.header.iter().chain(&own.footer).flatten().any(|b| matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Field { field } if field == "page"))));
        let shown = (if ctx.masters.is_empty() { 0 } else { 4 }) | (if mapper.has_borders(fill) { 8 } else { 0 }) | (if mapper.fill_color(fill).is_empty() { 0 } else { 16 }) | (if numbers { 32 } else { 0 });
        hwpdoc::hide_first(&mut sections[from].blocks, std::mem::take(&mut ctx.hide) & shown);
        sections[from].page.x.own = Some(Box::new(own));
        sections[from].page.x.master = Some(crate::hwplook::master_html(std::mem::take(&mut ctx.masters)));
        let picture = mapper.h.fills.get(&fill).and_then(|f| Some(f.x.picture.as_ref()?.src.clone())).and_then(|src| bin_item(&mut ctx, &src)).map(|(bytes, name)| util::data_url(&bytes, &name));
        for s in &mut sections[from..] {
            hwpdoc::page_fill(&mapper, &mut doc, &mut s.page, (fill, space, inside), picture.clone());
        }
    }
    ctx.bands.finish(&doc, sections.iter_mut().map(|s| &mut s.page));
    hwpdoc::join_sections(&mut doc, sections);
    if let Some(levels) = header.numberings.get(&ctx.outline).filter(|_| header.paras.iter().any(|p| p.head == 1)) {
        doc.look.x.outline = hwpdoc::outline_of(levels);
    }
    doc.look.x.half_spaces = hwpdoc::half_spaces(&header.chars);
    doc.look.x.lists_in_text = true;
    doc.footnotes = std::mem::take(&mut ctx.footnotes);
    doc.endnotes = std::mem::take(&mut ctx.endnotes);
    if let [foot, end, ..] = &ctx.notes[..] {
        doc.look.x.notes = crate::hwplook::note_look(foot, end, (mapper.width.get() * hwpdoc::UNIT_PT) as i64, !doc.endnotes.is_empty());
    }
    let replies = read_replies(&mut ctx.zip);
    if ctx.first_fill && (!doc.look.page_color.is_empty() || !doc.look.x.picture.is_empty()) {
        doc.look.x.background_pages = "first".into();
    }
    std::mem::take(&mut ctx.inside).finish(&mut doc, &replies);
    mapper.finish(&mut doc);
    crate::textflow::gather(&mut doc);
    super::hwp_lines::number(&mut doc);
    if doc.blocks.is_empty() {
        doc.blocks.push(Block::para("p", ""));
    }
    Ok(doc)
}

/// The tracked changes of the document by their id: insertion or deletion, author and date.
fn read_changes(root: Node) -> HashMap<String, (bool, Change)> {
    let authors: HashMap<&str, &str> = root.descendants().filter(|n| n.tag_name().name() == "trackChangeAuthor").filter_map(|n| Some((attr(n, "id")?, attr(n, "name")?))).collect();
    root.descendants()
        .filter(|n| n.tag_name().name() == "trackChange")
        .filter_map(|n| {
            let inserted = match attr(n, "type")? {
                "Insert" => true,
                "Delete" => false,
                _ => return None,
            };
            let author = attr(n, "authorID").and_then(|a| authors.get(a)).copied().unwrap_or("").to_string();
            Some((attr(n, "id")?.to_string(), (inserted, Change { author, date: attr(n, "date").unwrap_or("").into(), ..Default::default() })))
        })
        .collect()
}

/// Which comments are answers: pairs of a comment's field id and the one it answers.
fn read_replies(zip: &mut ZipIn) -> Vec<(u32, u32)> {
    let Some(text) = zip.text("Contents/memoExtended.xml") else { return Vec::new() };
    let Ok(xml) = util::parse_xml(&text) else { return Vec::new() };
    xml.descendants().filter(|n| n.tag_name().name() == "memo").map(|n| (num(n, "id"), num(n, "parentId"))).filter(|p| p.1 != 0).collect()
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

/// `physical`: lengths written without a branch for the old readers are HWPUNIT.
fn read_header(root: Node, physical: Option<bool>) -> Header {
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
        h.fills.insert(num(fill, "id"), border_fill(fill));
    }
    for n in root.descendants().filter(|n| n.tag_name().name() == "numbering") {
        let levels = children(n, "paraHead")
            .enumerate()
            .map(|(k, l)| crate::pagex::NumLevel { format: crate::hwpfields::level_format(crate::hwpfields::number_of_name(attr(l, "numFormat").unwrap_or("")), l.text().unwrap_or(""), k), text: l.text().unwrap_or("").replace('^', "%"), start: Some(num::<u32>(l, "start")).filter(|s| *s > 1).unwrap_or(0) })
            .collect();
        for (k, l) in children(n, "paraHead").enumerate() {
            if let Some(chars) = attr(l, "charPrIDRef").and_then(|v| v.parse::<u32>().ok()).filter(|c| *c < 0xFFFF) {
                h.number_chars.insert((num(n, "id"), k), chars as usize);
            }
        }
        h.numberings.insert(num(n, "id"), levels);
    }
    for n in root.descendants().filter(|n| n.tag_name().name() == "bullet") {
        h.bullets.insert(num(n, "id"), hwpdoc::bullet_format(attr(n, "char").unwrap_or("")));
    }
    for pr in root.descendants().filter(|n| n.tag_name().name() == "tabPr") {
        let id: usize = num(pr, "id");
        *slot(&mut h.tabs, id) = crate::hwplook::read_tab_pr(pr);
    }
    for pr in root.descendants().filter(|n| n.tag_name().name() == "charPr") {
        let id: usize = num(pr, "id");
        *slot(&mut h.chars, id) = char_pr(pr);
    }
    for pr in root.descendants().filter(|n| n.tag_name().name() == "paraPr") {
        let id: usize = num(pr, "id");
        *slot(&mut h.paras, id) = para_pr(pr, physical);
    }
    for style in root.descendants().filter(|n| n.tag_name().name() == "style") {
        let id: usize = num(style, "id");
        *slot(&mut h.styles, id) = StyleDef {
            name: attr(style, "name").unwrap_or("").to_string(),
            eng_name: attr(style, "engName").unwrap_or("").to_string(),
            para: num(style, "paraPrIDRef"),
            chars: num(style, "charPrIDRef"),
            is_char: attr(style, "type") == Some("CHAR"),
            next: num(style, "nextStyleIDRef"),
        };
    }
    h
}

fn border_fill(fill: Node) -> Fill {
    use crate::tablefx;
    let side = |name: &str| child(fill, name).filter(|b| attr(*b, "type").is_some_and(|t| t != "NONE"));
    let line = |b: Node| crate::cellborders::line(attr(b, "width").and_then(util::parse_length).unwrap_or(0.34), tablefx::style_of_name(attr(b, "type").unwrap_or("")), attr(b, "color").unwrap_or(""));
    let kind = |b: Option<Node>| b.and_then(|b| attr(b, "type")).map_or("", tablefx::kind_of_name);
    let order = ["topBorder", "rightBorder", "bottomBorder", "leftBorder"].map(side);
    // (The line of both diagonals and of the middle ones is one.)
    let diagonal = side("diagonal");
    let mut prop = 0u16;
    for (name, at) in [("slash", 2), ("backSlash", 5)] {
        if let Some(d) = side(name) {
            prop |= 2 << at;
            if attr(d, "Crooked").is_some_and(|v| v != "0" && v != "false") {
                prop |= 1 << 8;
            }
        }
    }
    let middle = attr(fill, "centerLine").unwrap_or("NONE");
    if middle != "NONE" {
        prop |= 1 << 13;
    }
    let through = diagonal.map(line).unwrap_or_default();
    let mut x = super::hwp_table::cross(prop, &through);
    // (The names say the side the line goes over.)
    match middle {
        "VERTICAL" => (x.middle_h, x.middle_v) = (through, String::new()),
        "HORIZONTAL" => (x.middle_h, x.middle_v) = (String::new(), through),
        _ => {}
    }
    x.set_kinds([kind(order[0]), kind(order[1]), kind(order[2]), kind(order[3]), kind(diagonal)]);
    let brush = descendant(fill, "winBrush");
    if let Some(k) = brush.and_then(|b| attr(b, "hatchStyle")).and_then(|s| crate::export::hwpplan::HATCH_STYLES.iter().position(|n| *n == s)) {
        (x.pattern, x.pattern_color) = (crate::export::hwpplan::HATCHES[k].to_string(), color(brush.and_then(|b| attr(b, "hatchColor"))));
    }
    if let Some(g) = descendant(fill, "gradation") {
        let middle: f32 = num(g, "stepCenter");
        let gradient = tablefx::Gradient {
            kind: match attr(g, "type") {
                Some("RADIAL") => "radial",
                Some("CONICAL") => "cone",
                Some("SQUARE") => "square",
                _ => "",
            }
            .into(),
            angle: num(g, "angle"),
            cx: num(g, "centerX"),
            cy: num(g, "centerY"),
            steps: num(g, "step"),
            middle: if middle == 50.0 { 0.0 } else { middle },
            colors: children(g, "color").map(|c| color(attr(c, "value"))).filter(|c| !c.is_empty()).collect(),
            stops: Vec::new(),
        };
        x.gradient = (!gradient.colors.is_empty()).then_some(gradient);
    }
    if let Some((b, img)) = descendant(fill, "imgBrush").and_then(|b| Some((b, child(b, "img")?))) {
        let mode = match attr(b, "mode").unwrap_or("") {
            "FIT" | "FIT_TO_SIZE" | "STRETCH" => "",
            "TILE_ALL" => "tile",
            m => tablefx::PICTURE_MODES.iter().find(|p| p.1 == m).map_or("", |p| p.0),
        };
        x.picture = attr(img, "binaryItemIDRef").map(|id| tablefx::CellPicture {
            src: id.into(),
            mode: mode.into(),
            brightness: num(img, "bright"),
            contrast: num(img, "contrast"),
            effect: match attr(img, "effect") {
                Some("GRAY_SCALE") => 1,
                Some("BLACK_WHITE") => 2,
                _ => 0,
            },
        });
    }
    Fill { borders: order.iter().any(Option::is_some), sides: order.map(|b| b.map_or_else(|| "none".into(), line)).to_vec(), color: color(brush.and_then(|b| attr(b, "faceColor"))), x }
}

fn char_pr(pr: Node) -> CharShape {
    let mut c = CharShape { height: attr(pr, "height").and_then(|v| v.parse().ok()).unwrap_or(1000), font_space: matches!(attr(pr, "useFontSpace"), Some("1" | "true")), ..Default::default() };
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
    per_lang("ratio", &mut |k, v| c.scale[k] = v.clamp(1, 250) as u8);
    per_lang("offset", &mut |k, v| c.offset[k] = v.clamp(-100, 100) as i8);
    c.border_fill = num(pr, "borderFillIDRef");
    c.emphasis = match attr(pr, "symMark").unwrap_or("NONE") {
        "NONE" => "",
        "RING_ABOVE" | "TILDE" => "open-circle",
        "DOT_MIDDLE" => "sesame",
        _ => "dot",
    };
    per_lang("spacing", &mut |k, v| c.spacing[k] = v.clamp(-50, 50) as i8);
    c.color = hwpdoc::text_color(color(attr(pr, "textColor")));
    let shade = color(attr(pr, "shadeColor"));
    if shade != "#ffffff" {
        c.shade = shade;
    }
    c.bold = child(pr, "bold").is_some();
    c.italic = child(pr, "italic").is_some();
    if let Some(u) = child(pr, "underline") {
        c.overline = attr(u, "type") == Some("TOP");
        if attr(u, "type") == Some("BOTTOM") {
            c.underline = hwpdoc::underline_kind_name(attr(u, "shape").unwrap_or("SOLID")).to_string();
            c.line_color = hwpdoc::text_color(color(attr(u, "color")));
        }
    }
    c.strike = child(pr, "strikeout").is_some_and(|s| attr(s, "shape").is_some_and(|v| v != "NONE" && v != "3D"));
    c.double_strike = c.strike && child(pr, "strikeout").and_then(|s| attr(s, "shape")).is_some_and(|v| v.starts_with("DOUBLE"));
    c.sup = child(pr, "supscript").is_some() || child(pr, "superscript").is_some();
    c.sub = child(pr, "subscript").is_some();
    c.outline = child(pr, "outline").is_some_and(|o| attr(o, "type").is_some_and(|t| t != "NONE"));
    c.emboss = child(pr, "emboss").is_some();
    c.engrave = child(pr, "engrave").is_some();
    c.shadow = child(pr, "shadow").filter(|s| attr(*s, "type").is_some_and(|t| t != "NONE")).map(|s| {
        let rgb = color(attr(s, "color"));
        (if rgb.is_empty() { "#b2b2b2".to_string() } else { rgb }, num(s, "offsetX"), num(s, "offsetY"))
    });
    c
}

/// The margin and line spacing of a paragraph shape: written directly or inside hp:switch, with
/// the scale that brings its values to paragraph units (the unit-aware branch holds HWPUNIT,
/// half the legacy values the default branch and the binary format keep).
fn para_part<'a, 'i>(pr: Node<'a, 'i>, name: &str, physical: Option<bool>) -> Option<(Node<'a, 'i>, i32)> {
    // (Written directly: HWPUNIT from version 1.4 of the format on, the legacy values before.)
    let scale = if physical == Some(true) { 2 } else { 1 };
    if let Some(n) = child(pr, name) {
        return Some((n, scale));
    }
    let branch = |kind: &str| children(pr, "switch").filter_map(|s| child(s, kind)).find_map(|b| child(b, name));
    branch("default").map(|n| (n, 1)).or_else(|| branch("case").map(|n| (n, if physical == Some(false) { 1 } else { 2 })))
}

fn para_pr(pr: Node, physical: Option<bool>) -> ParaShape {
    let mut p = ParaShape::default();
    if let Some(align) = child(pr, "align") {
        p.align = match attr(align, "horizontal").unwrap_or("JUSTIFY") {
            "LEFT" => "left",
            "RIGHT" => "right",
            "CENTER" => "center",
            "DISTRIBUTE" => "distribute",
            "DISTRIBUTE_SPACE" => "divide",
            _ => "justify",
        };
        p.valign = match attr(align, "vertical").unwrap_or("BASELINE") {
            "TOP" => 1,
            "CENTER" => 2,
            "BOTTOM" => 3,
            _ => 0,
        };
    }
    p.no_line_numbers = on(pr, "suppressLineNumbers");
    p.tight = num::<u32>(pr, "condense").min(75) as u8;
    p.tab = num(pr, "tabPrIDRef");
    // (The levels from 8 on stand in a branch of their own.)
    let branch = children(pr, "switch").filter_map(|s| child(s, "case")).find_map(|c| child(c, "heading"));
    if let Some(heading) = branch.or_else(|| child(pr, "heading")) {
        p.head = match attr(heading, "type").unwrap_or("NONE") {
            "OUTLINE" => 1,
            "NUMBER" => 2,
            "BULLET" => 3,
            _ => 0,
        };
        p.level = num(heading, "level");
        p.head_id = num(heading, "idRef");
    }
    if let Some(b) = child(pr, "breakSetting") {
        p.keep_with_next = on(b, "keepWithNext");
        p.keep_lines = on(b, "keepLines");
        p.widows = on(b, "widowOrphan");
        // (The names say the opposite of what they do: KEEP_WORD breaks between any two Korean letters.)
        p.letters = attr(b, "breakNonLatinWord") != Some("BREAK_WORD");
        p.latin_letters = attr(b, "breakLatinWord") == Some("BREAK_WORD");
        p.page_break_before = on(b, "pageBreakBefore");
        p.one_line = attr(b, "lineWrap") == Some("SQUEEZE");
    }
    if let Some((margin, scale)) = para_part(pr, "margin", physical) {
        // (Only those of the core's namespace count.)
        let value = |name: &str| child(margin, name).filter(|n| n.tag_name().namespace().is_none_or(|s| s.ends_with("/core"))).map(|n| num::<i32>(n, "value") * scale).unwrap_or(0);
        p.indent = value("intent");
        p.left = value("left");
        p.right = value("right");
        p.prev = value("prev");
        p.next = value("next");
    }
    if let Some((line, scale)) = para_part(pr, "lineSpacing", physical) {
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
        p.pad = num(border, "offsetLeft");
        p.joined = on(border, "connect");
    }
    p
}

fn read_paragraphs(ctx: &mut Ctx, parent: Node) -> Vec<Block> {
    // (Columns told in a box, a cell or a header are of no meaning to the page around it.)
    let page = ctx.page.clone();
    let (columns, ended) = (ctx.new_columns.take(), ctx.ended.take());
    let mut out = Vec::new();
    for p in children(parent, "p") {
        out.extend(read_paragraph(ctx, p));
    }
    crate::pagex::copy_columns(&mut ctx.page, &page);
    (ctx.new_columns, ctx.ended) = (columns, ended);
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
    } else if on(p, "columnBreak") {
        lead.push(Block::ColumnBreak);
    }
    let mut out = ParaOut::new(template);
    out.base_size = ctx.mapper.base_size(&style_id);
    out.over = ctx.inside.over();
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
                        out.over = ctx.inside.over();
                    }
                }
                "tbl" => {
                    // (The line a table stands in is as high as the table: the first at least that high.)
                    let height = child(node, "sz").map_or(0, |s| num::<i64>(s, "height"));
                    let lines = child(p, "linesegarray").into_iter().flat_map(|a| children(a, "lineseg")).map(|l| (num::<i64>(l, "vertsize"), num::<i64>(l, "spacing"))).collect::<Vec<_>>();
                    let gap = lines.iter().find(|l| l.0 + 2 >= height).or(lines.first()).map(|l| l.1 as f32 / hwpdoc::UNIT_PT);
                    let gap = gap.unwrap_or_else(|| ctx.mapper.usual_gap(para_shape));
                    let host = ctx.mapper.host(para_shape, gap);
                    let table = table(ctx, node, &host);
                    out.table(table);
                }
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
                    let (letters, own) = crate::hwpsigns::overlapped(&letters);
                    let shape_of = match crate::hwpfields::circle_of_name(attr(node, "circleType").unwrap_or("")) { "" => own, said => said };
                    let marks = ctx.mapper.marks(shape, &style_id, &letters);
                    let marks = crate::hwpfields::overlapped(shape_of, attr(node, "composeType") == Some("SPREAD"), &letters, marks);
                    out.text(&letters, &marks);
                }
                name if drawing::NAMES.contains(&name) => drawing::object(ctx, node, &mut out),
                _ => {}
            }
        }
    }
    if let Some(run) = child(p, "run").filter(|_| !out.has_text()) {
        ctx.mapper.mark(&mut out.template, num(run, "charPrIDRef"));
    }
    lead.extend(out.finish());
    lead
}

fn text(ctx: &mut Ctx, t: Node, shape: usize, style: &str, link: &str, out: &mut ParaOut) {
    let mut buffer = String::new();
    let mapper = ctx.mapper;
    let flush = |buffer: &mut String, out: &mut ParaOut| {
        if !buffer.is_empty() {
            for (text, mut marks) in mapper.pieces(shape, style, buffer, &mut out.slot) {
                marks.link = link.to_string();
                // (A link of these formats looks as its letters say, not blue as such.)
                if !link.is_empty() && marks.color.is_empty() {
                    marks.color = "#000000".into();
                }
                out.text(&text, &marks);
            }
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
            name @ ("insertBegin" | "deleteBegin" | "insertEnd" | "deleteEnd") => {
                flush(&mut buffer, out);
                let change = if name.ends_with("Begin") { ctx.inside.changes.get(attr(node, "TcId").unwrap_or("")).map(|c| c.1.clone()).or_else(|| Some(Change::default())) } else { None };
                if name.starts_with("insert") {
                    ctx.inside.ins = change;
                } else {
                    ctx.inside.del = change;
                }
                out.over = ctx.inside.over();
            }
            // Highlighter marks hold their text in the same element.
            _ => buffer.push_str(&node.descendants().filter(|n| n.is_text()).map(|n| n.text().unwrap_or("")).collect::<String>()),
        }
    }
    flush(&mut buffer, out);
}

fn section(ctx: &mut Ctx, sec: Node) {
    if !ctx.first && ctx.ended.is_none() {
        ctx.ended = Some(ctx.page.clone());
        ctx.page.continuous = false;
    }
    if let Some(page) = child(sec, "pagePr") {
        let margin = child(page, "margin");
        let m = |name: &str| margin.map(|n| num::<i64>(n, name)).unwrap_or(0);
        // landscape="NARROWLY" lays the paper on its side ("WIDELY" is upright).
        let landscape = attr(page, "landscape") == Some("NARROWLY");
        let gutter = m("gutter");
        let before = ctx.page.clone();
        ctx.page = hwpdoc::page_setup(num(page, "width"), num(page, "height"), m("left"), m("right"), m("top"), m("bottom"), m("header"), m("footer"), gutter, landscape);
        crate::pagex::copy_columns(&mut ctx.page, &before);
        ctx.page.vertical = attr(sec, "textDirection").is_some_and(|d| d.starts_with("VERTICAL"));
        ctx.page.x.gutter_top = attr(page, "gutterType") == Some("TOP_BOTTOM");
        ctx.page.x.facing = attr(page, "gutterType") == Some("LEFT_RIGHT");
        ctx.outline = num(sec, "outlineShapeIDRef");
        ctx.mapper.outline(ctx.outline);
        if let Some(start) = child(sec, "startNum") {
            let n: u32 = num(start, "page");
            (ctx.page.start_number, ctx.page.x.restart) = (n.max(1), n > 0);
            ctx.page.x.starts_on = match attr(start, "pageStartsOn") {
                Some("ODD") => "odd",
                Some("EVEN") => "even",
                _ => "",
            }
            .into();
        }
        if let Some(v) = child(sec, "visibility") {
            ctx.page.x.title_page = on(v, "hideFirstHeader") || on(v, "hideFirstFooter");
            let first = |name: &str| attr(v, name) == Some("HIDE_FIRST");
            ctx.hide = [on(v, "hideFirstMasterPage"), first("border"), first("fill"), on(v, "hideFirstPageNum")].iter().enumerate().map(|(k, on)| u32::from(*on) << (k + 2)).sum();
            if attr(v, "border") == Some("SHOW_FIRST") {
                ctx.page.x.border_pages = "first".into();
            }
            ctx.first_fill |= attr(v, "fill") == Some("SHOW_FIRST");
            if on(v, "showLineNumber") {
                let shape = child(sec, "lineNumberShape");
                let n = |name: &str| shape.map_or(0, |s| num::<u32>(s, name));
                ctx.page.x.lines = Some(crate::pagex::LineNumbers {
                    step: Some(n("countBy")).filter(|v| *v > 1).unwrap_or(0),
                    start: Some(n("startNumber")).filter(|v| *v > 1).unwrap_or(0),
                    restart: ["", "page", "section"][n("restartType").min(2) as usize].into(),
                    distance: util::round2(n("distance") as f32 / hwpdoc::UNIT_PT),
                });
            }
        }
        if ctx.notes.is_empty() {
            ctx.notes = ["footNotePr", "endNotePr"].iter().filter_map(|n| child(sec, n)).map(crate::hwplook::NoteShape::read).collect();
        }
        let ids: Vec<String> = children(sec, "masterPage").filter_map(|m| attr(m, "idRef").map(String::from)).collect();
        for id in ids {
            let Some(text) = ctx.items.get(&id).cloned().and_then(|p| ctx.zip.text(&p)) else { continue };
            let Ok(xml) = util::parse_xml(&text) else { continue };
            let kind = attr(xml.root_element(), "type").unwrap_or("BOTH");
            let blocks = sub_list(ctx, xml.root_element());
            if let Some(m) = crate::hwplook::MASTERS.iter().find(|m| m.1 == kind) {
                ctx.masters.push((m.0, blocks));
            }
        }
        if let Some(fill) = children(sec, "pageBorderFill").next() {
            let space = child(fill, "offset").map_or(0, |o| num(o, "left"));
            ctx.fill = (num(fill, "borderFillIDRef"), space, attr(fill, "textBorder") == Some("CONTENT"));
        }
    }
}

fn control(ctx: &mut Ctx, c: Node, out: &mut ParaOut, link: &mut String) {
    match c.tag_name().name() {
        "colPr" => {
            let gap: i64 = num(c, "sameGap");
            let own: Vec<[f32; 2]> = if attr(c, "sameSz") == Some("0") { children(c, "colSz").map(|s| [hwpdoc::unit_mm(num(s, "width")), hwpdoc::unit_mm(num(s, "gap"))]).collect() } else { Vec::new() };
            let mut page = ctx.page.clone();
            page.columns = num::<u8>(c, "colCount").max(1);
            page.column_gap = if gap > 0 { hwpdoc::unit_mm(gap) } else { own.first().map(|c| c[1]).filter(|g| *g > 0.0).unwrap_or(12.7) };
            let rule = child(c, "colLine").filter(|l| attr(*l, "type").is_some_and(|t| t != "NONE"));
            page.column_line = rule.is_some();
            page.x.columns = own;
            page.x.column_kind = crate::pagex::column_kind_of_hwpx(attr(c, "type").unwrap_or("")).into();
            (page.x.column_rule_style, page.x.column_rule_width, page.x.column_rule_color) = match rule {
                Some(l) => {
                    let kind = attr(l, "type").unwrap_or("SOLID");
                    let mm: f32 = attr(l, "width").and_then(|w| w.trim_end_matches("mm").trim().parse().ok()).unwrap_or(0.12);
                    let at = crate::pagex::HWP_LINE_WIDTHS.iter().position(|w| (w - mm).abs() < 0.005).unwrap_or(1);
                    let color = attr(l, "color").map(str::to_ascii_lowercase).filter(|c| c.len() == 7 && c != "#000000").unwrap_or_default();
                    (crate::pagex::COLUMN_RULES.iter().find(|k| k.2 == kind).map_or("", |k| k.0).into(), if at == 1 { 0.0 } else { crate::pagex::hwp_width_pt(at) }, color)
                }
                None => (String::new(), 0.0, String::new()),
            };
            if ctx.first {
                ctx.page = page;
            } else {
                (page.continuous, page.x.title_page, page.x.restart) = (true, false, false);
                ctx.new_columns = Some(page);
            }
        }
        "hiddenComment" => {
            let blocks = sub_list(ctx, c);
            ctx.inside.explain(&blocks, &mut out.inlines);
        }
        "newNum" => {
            if let Some((what, ..)) = crate::export::hwpplan::COUNTED.iter().find(|k| attr(c, "numType") == Some(k.2)) {
                out.inlines.push(Inline::Field { field: format!("newnum:{what}:{}", num::<u32>(c, "num")) });
            }
        }
        "pageHiding" => {
            let bits = [("hideHeader", 1), ("hideFooter", 2), ("hideMasterPage", 4), ("hideBorder", 8), ("hideFill", 16), ("hidePageNum", 32)].iter().filter(|(n, _)| on(c, n)).map(|(_, b)| b).sum();
            out.inlines.push(Inline::Field { field: crate::export::hwpplan::hidden_names(bits) });
        }
        "pageNum" => {
            ctx.page.x.number_format = hwpdoc::page_format(crate::hwpfields::number_of_name(attr(c, "formatType").unwrap_or("DIGIT")));
            ctx.page_number = Some((attr(c, "pos").unwrap_or("").to_string(), attr(c, "sideChar").unwrap_or("").to_string()));
        }
        name @ ("header" | "footer") => {
            let apply = match attr(c, "applyPageType") { Some("EVEN") => 1, Some("ODD") => 2, _ => 0 };
            let blocks = sub_list(ctx, c);
            out.inlines.extend(ctx.bands.take(name == "footer", apply, blocks));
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
                if let Some(f) = child(c, "autoNumFormat").and_then(|f| attr(f, "type")) {
                    let format = hwpdoc::page_format(crate::hwpfields::number_of_name(f));
                    ctx.page.x.number_format = format;
                }
                out.inlines.push(Inline::Field { field: "page".into() });
            } else if attr(c, "numType") == Some("TOTAL_PAGE") {
                out.inlines.push(Inline::Field { field: "pages".into() });
            } else if let Some(label) = ["PICTURE", "TABLE", "EQUATION"].iter().position(|k| attr(c, "numType") == Some(k)).and_then(|k| super::hwp_table::number_label(k as u32 + 3)) {
                out.inlines.push(Inline::Field { field: format!("seq:{label}:{}", num::<u32>(c, "num")) });
            }
        }
        "bookmark" => {
            if out.template.bookmark.is_empty() {
                out.template.bookmark = attr(c, "name").unwrap_or("").into();
            }
        }
        "fieldBegin" => {
            let param = |name: &str| c.descendants().find(|n| n.tag_name().name().ends_with("Param") && attr(*n, "name") == Some(name)).and_then(|n| n.text()).unwrap_or("").to_string();
            let (kind, key) = (attr(c, "type").unwrap_or(""), attr(c, "id").unwrap_or(""));
            if ctx.inside.field(&param("Command"), kind, num(c, "id"), param("Number").parse().unwrap_or(0), key) {
                if kind == "MEMO" {
                    let (author, date, done) = (param("Author"), param("CreateDateTime"), attr(c, "name") == Some("resolved"));
                    ctx.inside.say(|m| {
                        m.done = done;
                        if !author.is_empty() {
                            m.author = author;
                        }
                        if !date.is_empty() {
                            m.date = date;
                        }
                    });
                    // (Its own text stands outside the comment and the changes round it.)
                    let mut around = std::mem::take(&mut ctx.inside);
                    let blocks = sub_list(ctx, c);
                    around.own_text(&blocks);
                    ctx.inside = around;
                }
                return;
            }
            ctx.inside.begin(crate::hwpmarks::Kind::Other, key);
            if matches!(attr(c, "type"), Some("CLICK_HERE" | "CLICKHERE")) {
                let param = |name: &str| c.descendants().find(|n| n.tag_name().name() == "stringParam" && attr(*n, "name") == Some(name)).and_then(|n| n.text()).unwrap_or("").to_string();
                let mut control = crate::hwpfields::read_click(&param("Command"), attr(c, "name").unwrap_or(""));
                if control.prompt.is_empty() {
                    control.prompt = param("Direction").trim().to_string();
                }
                control.lock_edit = attr(c, "editable") == Some("0");
                out.field = Some((control, crate::wordml::open(&mut out.inlines)));
            }
            if attr(c, "type") == Some("FORMULA") {
                let param = |name: &str| c.descendants().find(|n| n.tag_name().name() == "stringParam" && attr(*n, "name") == Some(name)).map(|n| n.text().unwrap_or(""));
                out.begin_calc(param("Command").unwrap_or(""), param("NumberFormat"));
            }
            if attr(c, "type") == Some("HYPERLINK") {
                let param = |name: &str| c.descendants().find(|n| n.tag_name().name() == "stringParam" && attr(*n, "name") == Some(name)).and_then(|n| n.text()).map(str::to_string);
                *link = param("Path").filter(|p| !p.is_empty()).or_else(|| param("Command").map(|c| super::hwp::hyperlink_target(&c))).unwrap_or_default();
                if let Some(name) = link.strip_prefix('?') {
                    *link = format!("#{name}");
                }
            }
        }
        "fieldEnd" => {
            if let Some(crate::hwpmarks::Kind::Memo(id)) = ctx.inside.end(attr(c, "beginIDRef").unwrap_or(""), false) {
                crate::hwpmarks::Inside::anchor(&id, &mut out.inlines);
                return;
            }
            out.end_calc();
            link.clear();
        }
        _ => {}
    }
}

fn table(ctx: &mut Ctx, tbl: Node, host: &super::hwp_table::Host) -> Table {
    use super::hwp_table::{RawCaption, RawCell, RawPlace, RawTable};
    let room = |node: Option<Node>| ["left", "right", "top", "bottom"].map(|name| node.map_or(0, |n| num::<i64>(n, name)));
    // (Some write a distance to the left as a number without a sign.)
    let far = |node: Option<Node>, name: &str| node.map_or(0, |n| num::<i64>(n, name) as i32 as i64);
    let one_of = |node: Option<Node>, name: &str, list: &[&str]| node.and_then(|n| attr(n, name)).and_then(|v| list.iter().position(|l| *l == v));
    let (pos, sz) = (child(tbl, "pos"), child(tbl, "sz"));
    let spot = ["LEFT", "CENTER", "RIGHT", "INSIDE", "OUTSIDE"];
    let place = RawPlace {
        as_char: pos.is_none_or(|p| on(p, "treatAsChar")),
        rel_v: one_of(pos, "vertRelTo", &["PAPER", "PAGE", "PARA"]).unwrap_or(2) as u8,
        align_v: one_of(pos, "vertAlign", &["TOP", "CENTER", "BOTTOM", "INSIDE", "OUTSIDE"]).unwrap_or(0) as u8,
        rel_h: one_of(pos, "horzRelTo", &["PAPER", "PAGE", "COLUMN", "PARA"]).unwrap_or(3) as u8,
        align_h: one_of(pos, "horzAlign", &spot).unwrap_or(0) as u8,
        x: far(pos, "horzOffset"),
        y: far(pos, "vertOffset"),
        width: far(sz, "width"),
        height: far(sz, "height"),
        wrap: match attr(tbl, "textWrap").unwrap_or("") {
            "TOP_AND_BOTTOM" => 1,
            "BEHIND_TEXT" => 2,
            "IN_FRONT_OF_TEXT" => 3,
            _ => 0,
        },
        side: one_of(Some(tbl), "textFlow", &["BOTH_SIDES", "LEFT_ONLY", "RIGHT_ONLY", "LARGEST_ONLY"]).unwrap_or(0) as u8,
        in_text: pos.is_some_and(|p| on(p, "flowWithText")),
        overlap: pos.is_some_and(|p| on(p, "allowOverlap")),
        locked: on(tbl, "lock"),
        fixed: sz.is_some_and(|s| on(s, "protect")),
        hold: pos.is_some_and(|p| on(p, "holdAnchorAndSO")),
        leads: pos.is_some_and(|p| on(p, "affectLSpacing")),
        z: num(tbl, "zOrder"),
        outer: room(child(tbl, "outMargin")),
        alt: child(tbl, "shapeComment").and_then(|n| n.text()).unwrap_or("").into(),
    };
    let mut raw = RawTable {
        rows: num(tbl, "rowCnt"),
        spacing: num::<i64>(tbl, "cellSpacing").max(0),
        pad: room(child(tbl, "inMargin")),
        split: match attr(tbl, "pageBreak") {
            Some("TABLE") => 1,
            Some("CELL") => 2,
            _ => 0,
        },
        repeat: on(tbl, "repeatHeader"),
        fill: num(tbl, "borderFillIDRef"),
        place,
        ..Default::default()
    };
    for zone in child(tbl, "cellzoneList").into_iter().flat_map(|l| children(l, "cellzone")).chain(children(tbl, "cellzone")) {
        raw.zones.push((["startRowAddr", "startColAddr", "endRowAddr", "endColAddr"].map(|n| num(zone, n)), num(zone, "borderFillIDRef")));
    }
    if let Some(c) = child(tbl, "caption") {
        let valign = one_of(child(c, "subList"), "vertAlign", &["TOP", "CENTER", "BOTTOM"]).unwrap_or(0) as u8;
        raw.caption = Some(RawCaption { side: one_of(Some(c), "side", &["LEFT", "RIGHT", "TOP", "BOTTOM"]).unwrap_or(3) as u8, full: on(c, "fullSz"), width: num(c, "width"), gap: num(c, "gap"), valign, blocks: sub_list(ctx, c) });
    }
    for (r, tr) in children(tbl, "tr").enumerate() {
        for (k, tc) in children(tr, "tc").enumerate() {
            let (addr, span, size, list) = (child(tc, "cellAddr"), child(tc, "cellSpan"), child(tc, "cellSz"), child(tc, "subList"));
            raw.cells.push(RawCell {
                row: addr.map_or(r, |a| num(a, "rowAddr")),
                col: addr.map_or(k, |a| num(a, "colAddr")),
                rowspan: span.map_or(1, |s| num(s, "rowSpan")),
                colspan: span.map_or(1, |s| num(s, "colSpan")),
                width: far(size, "width"),
                height: far(size, "height"),
                pad: on(tc, "hasMargin").then(|| room(child(tc, "cellMargin"))),
                protect: on(tc, "protect"),
                heading: on(tc, "header"),
                in_form: on(tc, "editable"),
                name: attr(tc, "name").unwrap_or("").into(),
                direction: match list.and_then(|l| attr(l, "textDirection")) {
                    Some("VERTICAL") => "down",
                    Some("VERTICALALL") => "vertical",
                    _ => "",
                },
                wrap: one_of(list, "lineWrap", &["BREAK", "SQUEEZE", "KEEP"]).unwrap_or(0) as u8,
                valign: one_of(list, "vertAlign", &["TOP", "CENTER", "BOTTOM"]).unwrap_or(0) as u8,
                fill: num(tc, "borderFillIDRef"),
                blocks: sub_list(ctx, tc),
            });
        }
    }
    let pictures: HashMap<String, String> = super::hwp_table::pictures(ctx.mapper, &raw).into_iter().filter_map(|src| bin_item(ctx, &src).map(|(bytes, name)| (src, util::data_url(&bytes, &name)))).collect();
    super::hwp_table::table(ctx.mapper, raw, host, &pictures)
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
