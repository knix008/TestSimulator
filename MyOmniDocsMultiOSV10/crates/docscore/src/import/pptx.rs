//! Presentations (.pptx, .ppsx, .potx): each slide becomes a page — its title as a heading,
//! text boxes as paragraphs (bullets kept), pictures, tables and the speaker notes.

use super::{merge_runs, push_text};
use crate::model::*;
use crate::util::{self, attr, child, children, descendant, Node, ZipIn};
use std::collections::HashMap;

pub fn read(bytes: &[u8]) -> util::Result<Document> {
    let mut zip = ZipIn::open(bytes)?;
    let rels = util::relationships(&mut zip, "ppt/_rels/presentation.xml.rels", "ppt");
    let text = zip.text("ppt/presentation.xml").ok_or("ppt/presentation.xml is missing")?;
    let xml = util::parse_xml(&text)?;
    let mut doc = Document::new();
    doc.page.width = 297.0;
    doc.page.height = 210.0;
    let slides: Vec<String> = xml
        .descendants()
        .filter(|n| n.tag_name().name() == "sldId")
        // r:id (the relationship), not the plain numeric id.
        .filter_map(|n| n.attributes().find(|a| a.name() == "id" && a.namespace().is_some()).map(|a| a.value()))
        .filter_map(|id| rels.get(id).cloned())
        .collect();
    let text_width = util::mm_to_pt(doc.page.width - doc.page.margin_left - doc.page.margin_right);
    let text_height = util::mm_to_pt(doc.page.height - doc.page.margin_top - doc.page.margin_bottom) * 0.6;
    for (index, path) in slides.iter().enumerate() {
        if index > 0 {
            doc.blocks.push(Block::PageBreak);
        }
        let Some(slide_text) = zip.text(path) else { continue };
        let Ok(slide) = util::parse_xml(&slide_text) else { continue };
        let base = path.rsplit_once('/').map(|(b, _)| b).unwrap_or("ppt/slides");
        let file = path.rsplit('/').next().unwrap_or("");
        let slide_rels = util::relationships(&mut zip, &format!("{base}/_rels/{file}.rels"), base);
        let mut shapes = Vec::new();
        if let Some(tree) = descendant(slide.root(), "spTree") {
            collect_shapes(tree, &mut shapes);
        }
        // Reading order: title first, then top to bottom, left to right.
        shapes.sort_by_key(|s| (!s.title, s.y / 20, s.x));
        let mut titled = false;
        for shape in shapes {
            match shape.kind {
                ShapeKind::Text(node) => {
                    let mut paragraphs = read_text_body(node, shape.body);
                    if shape.title && !titled {
                        let title: String = paragraphs.iter().map(|p| p.plain()).collect::<Vec<_>>().join(" ");
                        if !title.trim().is_empty() {
                            doc.blocks.push(Block::para("h2", title.trim()));
                            titled = true;
                        }
                        continue;
                    }
                    paragraphs.retain(|p| !p.inlines.is_empty() || p.list.is_none());
                    doc.blocks.extend(paragraphs.into_iter().map(Block::Paragraph));
                }
                ShapeKind::Picture(node) => {
                    let Some(id) = descendant(node, "blip").and_then(|b| attr(b, "embed")) else { continue };
                    let Some(target) = slide_rels.get(id) else { continue };
                    let Some(bytes) = zip.bytes(target) else { continue };
                    let (mut w, mut h) = (util::emu_to_pt(shape.cx as f64), util::emu_to_pt(shape.cy as f64));
                    let scale = (text_width / w.max(1.0)).min(text_height / h.max(1.0)).min(1.0);
                    w *= scale;
                    h *= scale;
                    let image = Image { src: util::data_url(&bytes, &target.to_ascii_lowercase()), width: util::round2(w), height: util::round2(h), ..Default::default() };
                    let mut p = Paragraph::styled("p", vec![Inline::Image(image)]);
                    p.align = "center".into();
                    doc.blocks.push(Block::Paragraph(p));
                }
                ShapeKind::Table(node) => doc.blocks.push(Block::Table(read_table(node))),
            }
        }
        if !titled {
            doc.blocks.insert(doc.blocks.len() - doc.blocks.iter().rev().take_while(|b| !matches!(b, Block::PageBreak)).count(), Block::para("h2", &format!("{}", index + 1)));
        }
        // Speaker notes.
        let notes_path = rel_of_type(&mut zip, &format!("{base}/_rels/{file}.rels"), base, "notesSlide");
        if let Some(notes) = notes_path.and_then(|p| zip.text(&p)) {
            if let Ok(notes_xml) = util::parse_xml(&notes) {
                for sp in notes_xml.descendants().filter(|n| n.tag_name().name() == "sp") {
                    let kind = descendant(sp, "ph").and_then(|ph| attr(ph, "type")).unwrap_or("");
                    if kind != "body" {
                        continue;
                    }
                    if let Some(body) = child(sp, "txBody") {
                        for mut p in read_text_body(body, false) {
                            if !p.inlines.is_empty() {
                                p.style = "quote".into();
                                doc.blocks.push(Block::Paragraph(p));
                            }
                        }
                    }
                }
            }
        }
    }
    if let Some(core) = zip.text("docProps/core.xml") {
        if let Ok(xml) = util::parse_xml(&core) {
            if let Some(title) = xml.descendants().find(|n| n.tag_name().name() == "title").and_then(|n| n.text()) {
                doc.meta.title = title.trim().to_string();
            }
            if let Some(author) = xml.descendants().find(|n| n.tag_name().name() == "creator").and_then(|n| n.text()) {
                doc.meta.author = author.trim().to_string();
            }
        }
    }
    Ok(doc)
}

fn rel_of_type(zip: &mut ZipIn, rels_path: &str, base: &str, kind: &str) -> Option<String> {
    let text = zip.text(rels_path)?;
    let xml = util::parse_xml(&text).ok()?;
    let found = xml
        .descendants()
        .filter(|n| n.tag_name().name() == "Relationship")
        .find(|n| attr(*n, "Type").is_some_and(|t| t.ends_with(&format!("/{kind}"))))
        .and_then(|n| attr(n, "Target"))
        .map(|t| util::resolve_path(base, t));
    found
}

enum ShapeKind<'a, 'i> {
    Text(Node<'a, 'i>),
    Picture(Node<'a, 'i>),
    Table(Node<'a, 'i>),
}

struct Placed<'a, 'i> {
    kind: ShapeKind<'a, 'i>,
    title: bool,
    body: bool,
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
}

fn collect_shapes<'a, 'i>(tree: Node<'a, 'i>, out: &mut Vec<Placed<'a, 'i>>) {
    for node in tree.children().filter(|n| n.is_element()) {
        let xfrm = descendant(node, "xfrm");
        let off = xfrm.and_then(|x| child(x, "off"));
        let ext = xfrm.and_then(|x| child(x, "ext"));
        let num = |n: Option<Node>, name: &str| n.and_then(|n| attr(n, name)).and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
        let (x, y, cx, cy) = (num(off, "x") / 12700, num(off, "y") / 12700, num(ext, "cx"), num(ext, "cy"));
        let ph = descendant(node, "ph").and_then(|ph| attr(ph, "type").or(Some("body")));
        let has_ph = descendant(node, "ph").is_some();
        let title = matches!(ph, Some("title" | "ctrTitle")) && has_ph;
        let body = has_ph && matches!(ph, Some("body" | "obj")) && descendant(node, "ph").and_then(|p| attr(p, "type")).is_none_or(|t| t == "body" || t == "obj");
        match node.tag_name().name() {
            "sp" => {
                if let Some(text) = child(node, "txBody") {
                    out.push(Placed { kind: ShapeKind::Text(text), title, body, x, y, cx, cy });
                }
            }
            "pic" => out.push(Placed { kind: ShapeKind::Picture(node), title: false, body: false, x, y, cx, cy }),
            "graphicFrame" => {
                if let Some(table) = descendant(node, "tbl") {
                    out.push(Placed { kind: ShapeKind::Table(table), title: false, body: false, x, y, cx, cy });
                }
            }
            "grpSp" => collect_shapes(node, out),
            "AlternateContent" => {
                if let Some(choice) = child(node, "Choice").or_else(|| child(node, "Fallback")) {
                    collect_shapes(choice, out);
                }
            }
            _ => {}
        }
    }
}

fn read_text_body(body: Node, bullets: bool) -> Vec<Paragraph> {
    let mut out = Vec::new();
    for p in children(body, "p") {
        let ppr = child(p, "pPr");
        let level: u8 = ppr.and_then(|n| attr(n, "lvl")).and_then(|v| v.parse().ok()).unwrap_or(0);
        let mut para = Paragraph { style: "p".into(), ..Default::default() };
        if let Some(algn) = ppr.and_then(|n| attr(n, "algn")) {
            para.align = match algn {
                "ctr" => "center",
                "r" => "right",
                "just" | "dist" => "justify",
                _ => "",
            }
            .into();
        }
        let none = ppr.and_then(|n| child(n, "buNone")).is_some();
        let auto = ppr.and_then(|n| child(n, "buAutoNum"));
        let char_bullet = ppr.and_then(|n| child(n, "buChar")).is_some();
        if !none && (bullets || auto.is_some() || char_bullet) {
            let ordered = auto.is_some();
            let format = match auto.and_then(|a| attr(a, "type")).unwrap_or("") {
                t if t.starts_with("alphaLc") => "lower-alpha",
                t if t.starts_with("alphaUc") => "upper-alpha",
                t if t.starts_with("romanLc") => "lower-roman",
                t if t.starts_with("romanUc") => "upper-roman",
                _ if ordered => "decimal",
                _ => ["disc", "circle", "square"][usize::from(level % 3)],
            };
            para.list = Some(ListInfo { ordered, level, format: format.into(), start: 1, checked: None });
        }
        let mut inlines = Vec::new();
        for node in p.children().filter(|n| n.is_element()) {
            match node.tag_name().name() {
                "r" => {
                    let marks = child(node, "rPr").map(run_marks).unwrap_or_default();
                    push_text(&mut inlines, child(node, "t").and_then(|t| t.text()).unwrap_or(""), &marks);
                }
                "br" => inlines.push(Inline::Break),
                "fld" => {
                    if attr(node, "type") == Some("slidenum") {
                        inlines.push(Inline::Field { field: "page".into() });
                    } else {
                        push_text(&mut inlines, child(node, "t").and_then(|t| t.text()).unwrap_or(""), &Marks::default());
                    }
                }
                _ => {}
            }
        }
        para.inlines = merge_runs(inlines);
        if para.inlines.is_empty() {
            para.list = None;
        }
        out.push(para);
    }
    // Empty lines at the end of a text box.
    while out.last().is_some_and(|p| p.inlines.is_empty()) && out.len() > 1 {
        out.pop();
    }
    out
}

fn run_marks(rpr: Node) -> Marks {
    let flag = |name: &str| attr(rpr, name).is_some_and(|v| v == "1" || v == "true");
    let mut m = Marks { bold: flag("b"), italic: flag("i"), ..Default::default() };
    if attr(rpr, "u").is_some_and(|u| u != "none") {
        m.underline = "single".into();
    }
    if attr(rpr, "strike").is_some_and(|s| s != "noStrike") {
        m.strike = true;
    }
    if let Some(baseline) = attr(rpr, "baseline").and_then(|v| v.parse::<i32>().ok()) {
        m.sup = baseline > 0;
        m.sub = baseline < 0;
    }
    if let Some(color) = child(rpr, "solidFill").and_then(|f| child(f, "srgbClr")).and_then(|c| attr(c, "val")) {
        m.color = util::normalize_color(color);
    }
    if let Some(font) = child(rpr, "latin").and_then(|l| attr(l, "typeface")).filter(|f| !f.starts_with('+')) {
        m.font = font.to_string();
    }
    if let Some(link) = child(rpr, "hlinkClick") {
        let _ = link;
    }
    m
}

fn read_table(tbl: Node) -> Table {
    let mut table = Table { borders: "grid".into(), header_rows: 1, style: "header".into(), ..Default::default() };
    if let Some(grid) = child(tbl, "tblGrid") {
        table.widths = children(grid, "gridCol").filter_map(|c| attr(c, "w")).filter_map(|v| v.parse::<f64>().ok()).map(|v| util::round2(util::emu_to_pt(v))).collect();
    }
    let mut spans: HashMap<(usize, usize), ()> = HashMap::new();
    for (r, tr) in children(tbl, "tr").enumerate() {
        let mut row = Row::default();
        for (c, tc) in children(tr, "tc").enumerate() {
            let merged = attr(tc, "hMerge").is_some() || attr(tc, "vMerge").is_some();
            if merged || spans.contains_key(&(r, c)) {
                continue;
            }
            let colspan: u32 = attr(tc, "gridSpan").and_then(|v| v.parse().ok()).unwrap_or(1);
            let rowspan: u32 = attr(tc, "rowSpan").and_then(|v| v.parse().ok()).unwrap_or(1);
            let blocks: Vec<Block> = child(tc, "txBody").map(|b| read_text_body(b, false).into_iter().map(Block::Paragraph).collect()).unwrap_or_default();
            let shading = child(tc, "tcPr").and_then(|p| child(p, "solidFill")).and_then(|f| child(f, "srgbClr")).and_then(|c| attr(c, "val")).map(util::normalize_color).unwrap_or_default();
            row.cells.push(Cell { blocks: if blocks.is_empty() { vec![Block::para("p", "")] } else { blocks }, colspan, rowspan, shading, ..Default::default() });
            spans.insert((r, c), ());
        }
        table.rows.push(row);
    }
    table
}
