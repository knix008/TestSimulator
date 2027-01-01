//! EPUB 3 (with an EPUB 2 toc.ncx for old readers): one chapter per heading 1 or page break,
//! pictures taken out of the data URLs into OEBPS/images, footnotes on their own page.

use super::html::{self, Ctx};
use super::headings;
use crate::model::*;
use crate::util::{self, xml_escape, ZipOut};

const STYLE: &str = r#"
body { font-family: serif; line-height: 1.5; margin: 0 4%; }
h1, h2, h3, h4, h5, h6 { font-family: sans-serif; line-height: 1.25; margin: 1em 0 .4em; }
p { margin: 0 0 .6em; }
.title { font-size: 2em; text-align: center; margin: 1.5em 0 .3em; }
.subtitle { font-size: 1.3em; text-align: center; color: #555; }
.quote, .intense { font-style: italic; margin: 1em 2em; }
.code { font-family: monospace; white-space: pre-wrap; font-size: .9em; background: #f4f4f4; margin: 0; }
.caption { font-size: .85em; font-style: italic; color: #555; }
.nospacing { margin: 0; }
table { border-collapse: collapse; margin: .5em 0 1em; }
td, th { padding: .2em .5em; vertical-align: top; }
table.grid td, table.grid th { border: 1px solid #888; }
img { max-width: 100%; }
hr.page-break { display: none; }
ul.task-list { list-style: none; }
.toc p { margin: 0 0 .2em; }
.toc .l2 { padding-left: 1.2em; } .toc .l3 { padding-left: 2.4em; } .toc .l4 { padding-left: 3.6em; }
.footnotes div { margin-bottom: .6em; font-size: .9em; }
"#;

struct Chapter {
    title: String,
    body: String,
}

/// Splits the body where a new chapter starts: at a page break, and at a heading 1 that
/// follows some text.
fn chapters(doc: &Document) -> Vec<(String, Vec<Block>)> {
    let mut out: Vec<(String, Vec<Block>)> = Vec::new();
    let mut current: Vec<Block> = Vec::new();
    let mut title = String::new();
    let flush = |out: &mut Vec<(String, Vec<Block>)>, current: &mut Vec<Block>, title: &mut String| {
        if current.iter().any(|b| !matches!(b, Block::PageBreak | Block::SectionBreak { .. })) {
            out.push((std::mem::take(title), std::mem::take(current)));
        }
        current.clear();
        title.clear();
    };
    for block in &doc.blocks {
        match block {
            Block::PageBreak | Block::SectionBreak { .. } => flush(&mut out, &mut current, &mut title),
            Block::Paragraph(p) => {
                let has_text = current.iter().any(|b| match b {
                    Block::Paragraph(q) => !q.plain().trim().is_empty(),
                    _ => true,
                });
                if p.style == "h1" && has_text {
                    flush(&mut out, &mut current, &mut title);
                }
                if title.is_empty() && matches!(p.style.as_str(), "h1" | "title" | "h2") {
                    title = p.plain().trim().to_string();
                }
                current.push(block.clone());
            }
            other => current.push(other.clone()),
        }
    }
    flush(&mut out, &mut current, &mut title);
    if out.is_empty() {
        out.push((String::new(), vec![Block::para("p", "")]));
    }
    out
}

/// HTML → XHTML: void elements closed, boolean attributes given values.
pub fn xhtml(markup: &str) -> String {
    const VOID: [&str; 6] = ["br", "hr", "img", "input", "col", "wbr"];
    let mut out = String::with_capacity(markup.len() + 64);
    let mut rest = markup;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let tail = &rest[start..];
        // Find the end of the tag, outside quoted attribute values.
        let mut end = None;
        let mut quote: Option<char> = None;
        for (i, c) in tail.char_indices().skip(1) {
            match quote {
                Some(q) if c == q => quote = None,
                Some(_) => {}
                None if c == '"' || c == '\'' => quote = Some(c),
                None if c == '>' => {
                    end = Some(i);
                    break;
                }
                None => {}
            }
        }
        let Some(end) = end else {
            out.push_str(&tail.replace('<', "&lt;"));
            return out;
        };
        let tag = &tail[..=end];
        let name: String = tag[1..].chars().take_while(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_lowercase();
        if VOID.contains(&name.as_str()) && !tag.ends_with("/>") {
            let inner = tag[..tag.len() - 1].replace(" disabled", " disabled=\"disabled\"").replace(" checked", " checked=\"checked\"");
            // Undo a doubled value if the attribute already had one.
            let inner = inner.replace("disabled=\"disabled\"=", "disabled=").replace("checked=\"checked\"=", "checked=");
            out.push_str(inner.trim_end());
            out.push_str(" />");
        } else {
            out.push_str(tag);
        }
        rest = &tail[end + 1..];
    }
    out.push_str(rest);
    out.replace("&nbsp;", "&#160;")
}

fn page(title: &str, lang: &str, body: &str) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:epub=\"http://www.idpf.org/2007/ops\" xml:lang=\"{lang}\" lang=\"{lang}\">\n<head><meta charset=\"utf-8\" /><title>{}</title><link rel=\"stylesheet\" type=\"text/css\" href=\"style.css\" /></head>\n<body>\n{}\n</body>\n</html>\n",
        xml_escape(title),
        body
    )
}

/// Takes every data: URL picture out of the markup into the package.
fn extract_images(markup: &str, images: &mut Vec<(String, String, Vec<u8>)>) -> String {
    let mut out = String::with_capacity(markup.len());
    let mut rest = markup;
    while let Some(at) = rest.find("src=\"data:") {
        out.push_str(&rest[..at + 5]);
        let tail = &rest[at + 5..];
        let end = tail.find('"').unwrap_or(tail.len());
        let url = tail[..end].replace("&amp;", "&");
        match util::parse_data_url(&url) {
            Some((mime, bytes)) => {
                let existing = images.iter().position(|(_, _, b)| *b == bytes);
                let index = existing.unwrap_or_else(|| {
                    let ext = util::extension_of_mime(&mime);
                    images.push((format!("images/image{}.{}", images.len() + 1, ext), mime.clone(), bytes));
                    images.len() - 1
                });
                out.push_str(&images[index].0);
            }
            None => out.push_str(&tail[..end]),
        }
        rest = &tail[end..];
    }
    out.push_str(rest);
    out
}

pub fn write(doc: &Document) -> util::Result<Vec<u8>> {
    let lang = if doc.meta.language.is_empty() { "ko".to_string() } else { doc.meta.language.clone() };
    let book_title = if doc.meta.title.is_empty() { "Untitled".to_string() } else { doc.meta.title.clone() };
    let mut ctx = Ctx::new(doc);
    let mut images: Vec<(String, String, Vec<u8>)> = Vec::new();
    let mut list: Vec<Chapter> = Vec::new();
    let has_notes = !doc.footnotes.is_empty() || !doc.endnotes.is_empty();
    // Where each heading anchor ended up, for the contents.
    let mut anchors: Vec<(String, usize)> = Vec::new();
    for (index, (title, blocks)) in chapters(doc).into_iter().enumerate() {
        let mut body = html::blocks(&mut ctx, &blocks);
        if has_notes {
            body = body.replace("href=\"#fn-", "href=\"notes.xhtml#fn-");
        }
        let mut search = body.as_str();
        while let Some(at) = search.find(" id=\"") {
            let tail = &search[at + 5..];
            let end = tail.find('"').unwrap_or(0);
            anchors.push((tail[..end].to_string(), index));
            search = &tail[end..];
        }
        let title = if title.is_empty() { format!("{} {}", book_title, index + 1) } else { title };
        list.push(Chapter { title, body: extract_images(&xhtml(&body), &mut images) });
    }
    let file_of = |id: &str| anchors.iter().find(|(a, _)| a == id).map(|(_, i)| format!("chapter{}.xhtml", i + 1)).unwrap_or_else(|| "chapter1.xhtml".into());
    // Tables of contents inside chapters point at other files.
    for chapter in &mut list {
        let mut out = String::with_capacity(chapter.body.len());
        let mut rest = chapter.body.as_str();
        while let Some(at) = rest.find("href=\"#") {
            out.push_str(&rest[..at + 6]);
            let tail = &rest[at + 7..];
            let end = tail.find('"').unwrap_or(0);
            let id = &tail[..end];
            out.push_str(&format!("{}#{}", file_of(id), id));
            rest = &tail[end..];
        }
        out.push_str(rest);
        chapter.body = out;
    }
    let mut notes_body = String::new();
    if has_notes {
        notes_body.push_str("<section class=\"footnotes\" epub:type=\"footnotes\">");
        for (notes, endnote) in [(&doc.footnotes, false), (&doc.endnotes, true)] {
            for note in notes.iter() {
                let mut inner = Ctx::notes(doc);
                notes_body.push_str(&format!(
                    "<aside epub:type=\"{}\" id=\"fn-{}\"><div><sup>{}</sup> {}</div></aside>",
                    if endnote { "endnote" } else { "footnote" },
                    xml_escape(&note.id),
                    xml_escape(&note.id),
                    html::blocks(&mut inner, &note.blocks)
                ));
            }
        }
        notes_body.push_str("</section>");
        notes_body = extract_images(&xhtml(&notes_body), &mut images);
    }

    let identifier = format!("urn:myomnidocs:{:016x}", fingerprint(doc));
    let modified = if doc.meta.modified.len() >= 19 { format!("{}Z", &doc.meta.modified[..19]) } else { "2024-01-01T00:00:00Z".into() };
    let mut zip = ZipOut::new();
    zip.add("mimetype", b"application/epub+zip", true)?;
    zip.add_text(
        "META-INF/container.xml",
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<container version=\"1.0\" xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\"><rootfiles><rootfile full-path=\"OEBPS/content.opf\" media-type=\"application/oebps-package+xml\"/></rootfiles></container>\n",
    )?;
    let mut manifest = String::from("<item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/><item id=\"ncx\" href=\"toc.ncx\" media-type=\"application/x-dtbncx+xml\"/><item id=\"css\" href=\"style.css\" media-type=\"text/css\"/>");
    let mut spine = String::new();
    for (i, _) in list.iter().enumerate() {
        manifest.push_str(&format!("<item id=\"c{}\" href=\"chapter{}.xhtml\" media-type=\"application/xhtml+xml\"/>", i + 1, i + 1));
        spine.push_str(&format!("<itemref idref=\"c{}\"/>", i + 1));
    }
    if has_notes {
        manifest.push_str("<item id=\"notes\" href=\"notes.xhtml\" media-type=\"application/xhtml+xml\"/>");
        spine.push_str("<itemref idref=\"notes\" linear=\"no\"/>");
    }
    for (i, (path, mime, _)) in images.iter().enumerate() {
        manifest.push_str(&format!("<item id=\"img{}\" href=\"{}\" media-type=\"{}\"/>", i + 1, path, mime));
    }
    let mut metadata = format!(
        "<dc:identifier id=\"bookid\">{}</dc:identifier><dc:title>{}</dc:title><dc:language>{}</dc:language><meta property=\"dcterms:modified\">{}</meta>",
        identifier,
        xml_escape(&book_title),
        xml_escape(&lang),
        modified
    );
    for (tag, value) in [("creator", &doc.meta.author), ("subject", &doc.meta.subject), ("description", &doc.meta.description)] {
        if !value.is_empty() {
            metadata.push_str(&format!("<dc:{tag}>{}</dc:{tag}>", xml_escape(value)));
        }
    }
    zip.add_text(
        "OEBPS/content.opf",
        &format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<package xmlns=\"http://www.idpf.org/2007/opf\" version=\"3.0\" unique-identifier=\"bookid\" xml:lang=\"{}\"><metadata xmlns:dc=\"http://purl.org/dc/elements/1.1/\">{}</metadata><manifest>{}</manifest><spine toc=\"ncx\">{}</spine></package>\n",
            xml_escape(&lang),
            metadata,
            manifest,
            spine
        ),
    )?;
    zip.add_text("OEBPS/style.css", STYLE)?;

    // Contents: the headings (levels 1–3) where there are any, else the chapters.
    let heads = headings(doc, 3);
    let entries: Vec<(u8, String, String)> = if heads.is_empty() {
        list.iter().enumerate().map(|(i, c)| (1, c.title.clone(), format!("chapter{}.xhtml", i + 1))).collect()
    } else {
        heads.into_iter().map(|(level, text, id)| (level, text, format!("{}#{}", file_of(&id), id))).collect()
    };
    let mut nav = String::from("<nav epub:type=\"toc\" id=\"toc\"><h1>Contents</h1>");
    let mut depth = 0u8;
    let mut first = true;
    for (level, text, href) in &entries {
        let level = (*level).max(1).min(depth + 1);
        if level > depth {
            while depth < level {
                nav.push_str("<ol>");
                depth += 1;
            }
        } else {
            nav.push_str("</li>");
            while depth > level {
                nav.push_str("</ol></li>");
                depth -= 1;
            }
        }
        first = false;
        nav.push_str(&format!("<li><a href=\"{}\">{}</a>", xml_escape(href), xml_escape(text)));
    }
    if !first {
        nav.push_str("</li>");
        while depth > 1 {
            nav.push_str("</ol></li>");
            depth -= 1;
        }
        nav.push_str("</ol>");
    } else {
        nav.push_str("<ol><li><a href=\"chapter1.xhtml\">1</a></li></ol>");
    }
    nav.push_str("</nav>");
    zip.add_text("OEBPS/nav.xhtml", &page("Contents", &lang, &nav))?;

    let mut points = String::new();
    for (i, (_, text, href)) in entries.iter().enumerate() {
        points.push_str(&format!(
            "<navPoint id=\"p{}\" playOrder=\"{}\"><navLabel><text>{}</text></navLabel><content src=\"{}\"/></navPoint>",
            i + 1,
            i + 1,
            xml_escape(text),
            xml_escape(href)
        ));
    }
    if points.is_empty() {
        points.push_str("<navPoint id=\"p1\" playOrder=\"1\"><navLabel><text>1</text></navLabel><content src=\"chapter1.xhtml\"/></navPoint>");
    }
    zip.add_text(
        "OEBPS/toc.ncx",
        &format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<ncx xmlns=\"http://www.daisy.org/z3986/2005/ncx/\" version=\"2005-1\"><head><meta name=\"dtb:uid\" content=\"{}\"/></head><docTitle><text>{}</text></docTitle><navMap>{}</navMap></ncx>\n",
            identifier,
            xml_escape(&book_title),
            points
        ),
    )?;
    for (i, chapter) in list.iter().enumerate() {
        zip.add_text(&format!("OEBPS/chapter{}.xhtml", i + 1), &page(&chapter.title, &lang, &chapter.body))?;
    }
    if has_notes {
        zip.add_text("OEBPS/notes.xhtml", &page("Notes", &lang, &notes_body))?;
    }
    for (path, _, bytes) in &images {
        zip.add(&format!("OEBPS/{path}"), bytes, false)?;
    }
    zip.finish()
}

/// A stable id from the document's text (FNV-1a), so the same book keeps its identifier.
fn fingerprint(doc: &Document) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in doc.meta.title.bytes().chain(doc.plain_text().bytes().take(4096)) {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn void_elements_are_closed() {
        assert_eq!(xhtml("<p>a<br>b</p><hr class=\"page-break\">"), "<p>a<br />b</p><hr class=\"page-break\" />");
        assert_eq!(xhtml("<input type=\"checkbox\" disabled checked>"), "<input type=\"checkbox\" disabled=\"disabled\" checked=\"checked\" />");
        assert_eq!(xhtml("<img src=\"a>b.png\">"), "<img src=\"a>b.png\" />");
    }

    #[test]
    fn chapters_split_at_heading_one() {
        let mut doc = Document::new();
        doc.blocks = vec![Block::para("h1", "One"), Block::para("p", "text"), Block::para("h1", "Two"), Block::para("p", "more"), Block::PageBreak, Block::para("p", "three")];
        let parts = chapters(&doc);
        assert_eq!(parts.len(), 3);
        assert_eq!(parts[0].0, "One");
        assert_eq!(parts[1].0, "Two");
    }
}
