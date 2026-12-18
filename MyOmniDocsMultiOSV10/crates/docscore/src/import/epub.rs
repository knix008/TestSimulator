//! EPUB 2 / 3 e-books: the chapters in reading order, pictures included; each chapter starts a page.

use crate::model::*;
use crate::util::{self, attr, ZipIn};
use std::collections::HashMap;

pub fn read(bytes: &[u8]) -> util::Result<Document> {
    let mut zip = ZipIn::open(bytes)?;
    let container = zip.text("META-INF/container.xml").ok_or("META-INF/container.xml is missing")?;
    let container_xml = util::parse_xml(&container)?;
    let opf_path = container_xml.descendants().find(|n| n.tag_name().name() == "rootfile").and_then(|n| attr(n, "full-path")).ok_or("the e-book has no package file")?.to_string();
    let base = opf_path.rsplit_once('/').map(|(b, _)| b.to_string()).unwrap_or_default();
    let opf = zip.text(&opf_path).ok_or("the package file is missing")?;
    let xml = util::parse_xml(&opf)?;
    let mut doc = Document::new();
    for node in xml.descendants().filter(|n| n.is_element()) {
        let value = node.text().unwrap_or("").trim().to_string();
        match (node.tag_name().name(), node.parent().map(|p| p.tag_name().name())) {
            ("title", Some("metadata")) if doc.meta.title.is_empty() => doc.meta.title = value,
            ("creator", Some("metadata")) if doc.meta.author.is_empty() => doc.meta.author = value,
            ("description", Some("metadata")) => doc.meta.description = value,
            ("subject", Some("metadata")) => doc.meta.subject = value,
            ("language", Some("metadata")) => doc.meta.language = value,
            _ => {}
        }
    }
    let manifest: HashMap<String, (String, String)> = xml
        .descendants()
        .filter(|n| n.tag_name().name() == "item")
        .filter_map(|n| Some((attr(n, "id")?.to_string(), (attr(n, "href")?.to_string(), attr(n, "media-type").unwrap_or("").to_string()))))
        .collect();
    let spine: Vec<String> = xml.descendants().filter(|n| n.tag_name().name() == "itemref").filter_map(|n| attr(n, "idref").map(String::from)).collect();
    let mut first = true;
    for id in spine {
        let Some((href, media)) = manifest.get(&id) else { continue };
        if !media.contains("html") && !href.ends_with("html") && !href.ends_with(".htm") {
            continue;
        }
        let path = util::resolve_path(&base, &util::percent_decode(href));
        let Some(html) = zip.text(&path) else { continue };
        let chapter = super::html::read(&html);
        if chapter.blocks.iter().all(|b| matches!(b, Block::Paragraph(p) if p.inlines.is_empty())) {
            continue;
        }
        if !first {
            doc.blocks.push(Block::PageBreak);
        }
        first = false;
        let dir = path.rsplit_once('/').map(|(d, _)| d.to_string()).unwrap_or_default();
        let mut blocks = chapter.blocks;
        embed_images(&mut blocks, &mut zip, &dir);
        doc.blocks.extend(blocks);
        let offset = doc.footnotes.len();
        doc.footnotes.extend(chapter.footnotes.into_iter().enumerate().map(|(i, mut n)| {
            n.id = format!("{}", offset + i + 1);
            n
        }));
    }
    if doc.blocks.is_empty() {
        doc.blocks.push(Block::para("p", ""));
    }
    Ok(doc)
}

/// Pictures referenced by path inside the book become data: URLs.
fn embed_images(blocks: &mut [Block], zip: &mut ZipIn, dir: &str) {
    for block in blocks {
        match block {
            Block::Paragraph(p) => {
                for inline in &mut p.inlines {
                    if let Inline::Image(image) = inline {
                        if !image.src.starts_with("data:") && !image.src.contains("://") {
                            let path = util::resolve_path(dir, &util::percent_decode(&image.src));
                            if let Some(bytes) = zip.bytes(&path) {
                                image.src = util::data_url(&bytes, &path.to_ascii_lowercase());
                                if image.width == 0.0 {
                                    if let Some((w, h)) = util::image_size(&bytes) {
                                        let scale = (450.0 / (w as f32 * 0.75)).min(1.0);
                                        image.width = util::round2(w as f32 * 0.75 * scale);
                                        image.height = util::round2(h as f32 * 0.75 * scale);
                                    }
                                }
                            }
                        }
                    }
                }
            }
            Block::Table(t) => {
                for row in &mut t.rows {
                    for cell in &mut row.cells {
                        embed_images(&mut cell.blocks, zip, dir);
                    }
                }
            }
            _ => {}
        }
    }
}
