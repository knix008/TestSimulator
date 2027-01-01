//! Vertical writing and manuscript paper (one letter a box), for the whole document.
//!
//! HTML: `css` and `body` set the letters in boxes of their own and give vertical pages logical
//! margins; the grid itself is drawn by whatever makes the pages (src/editor/paged.js). Word
//! processors' files have no manuscript paper of their own that other programs agree on: `prepared`
//! puts the grid behind the text of every page (a drawing in the headers) and sets the letters to the
//! boxes' pitch; `restore` finds that drawing on opening and takes it all back.

use crate::model::*;
use crate::util::{self, html_escape};

/// The letters' size as a part of a box.
const LETTER: f32 = 0.66;

/// The sizes (pt) of manuscript paper: a box along the line, the distance between the lines, the letters.
pub struct Boxes {
    pub along: f32,
    pub pitch: f32,
    pub letter: f32,
}

pub fn boxes(page: &PageSetup) -> Option<Boxes> {
    let m = page.manuscript.as_ref().filter(|m| m.cols > 0 && m.rows > 0)?;
    let w = util::mm_to_pt(page.width - page.margin_left - page.margin_right).max(10.0);
    let h = util::mm_to_pt(page.height - page.margin_top - page.margin_bottom).max(10.0);
    let (line, across) = if page.vertical { (h, w) } else { (w, h) };
    // (A hair less than the paper, so the last box and the last line always fit.)
    let along = (line - 0.15) / m.cols as f32;
    let pitch = (across - 0.15) / m.rows as f32;
    Some(Boxes { along, pitch, letter: (along.min(pitch) * LETTER * 10.0).floor() / 10.0 })
}

/// The style rules of vertical writing and manuscript paper ("" for an ordinary page).
pub fn css(page: &PageSetup) -> String {
    let mut out = String::new();
    if page.vertical {
        out.push_str("body { writing-mode: vertical-rl; text-orientation: mixed; max-width: none; } p { margin: 0; margin-block-end: 8pt; } li > p, td > p, th > p { margin-block: 0; } .tcy { text-combine-upright: all; } img:not([data-wrap=\"behind\"], [data-wrap=\"front\"]) { max-height: 100%; } ");
    }
    if let Some(b) = boxes(page) {
        let every = ":is(p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, dt, dd, div)";
        out.push_str(&format!(
            "body {{ --ms-box: {a:.3}pt; --ms-line: {p:.3}pt; font-size: {l}pt; }} body {every}:not(td *, th *) {{ font-size: {l}pt !important; line-height: {p:.3}pt !important; margin-block: 0 !important; letter-spacing: 0 !important; padding-block: 0 !important; border: 0 !important; }} body {every}:not(td *, th *) span, body {every}:not(td *, th *) :is(b, i, u, s, a, em, strong, code) {{ font-size: inherit !important; line-height: inherit; letter-spacing: 0 !important; }} .mc {{ display: inline-block; inline-size: {a:.3}pt; text-align: center; text-indent: 0; white-space: pre; text-decoration: inherit; }} body > p:not([style*=\"text-align\"], [style*=\"text-indent\"], .title, .subtitle, .caption) {{ text-indent: {a:.3}pt; }} .mc .ruby::before, .ruby .rb .mc {{ letter-spacing: 0; }} ",
            a = b.along,
            p = b.pitch,
            l = b.letter
        ));
    }
    out
}

/// The body for the page's writing: logical margins (vertical), letters in boxes (manuscript).
pub fn body(page: &PageSetup, body: String) -> String {
    let body = if page.vertical { logical_margins(&body) } else { body };
    if boxes(page).is_some() { in_boxes(&body) } else { body }
}

const LOGICAL: [(&str, &str); 4] = [
    ("margin-left:", "margin-inline-start:"),
    ("margin-right:", "margin-inline-end:"),
    ("margin-top:", "margin-block-start:"),
    ("margin-bottom:", "margin-block-end:"),
];

/// Paragraph margins written left / right / top / bottom, in the direction of the writing.
fn logical_margins(html: &str) -> String {
    let mut out = String::with_capacity(html.len() + 64);
    let mut rest = html;
    while let Some(at) = rest.find('<') {
        out.push_str(&rest[..at]);
        let tail = &rest[at..];
        let end = tag_end(tail);
        let tag = &tail[..end];
        let name: String = tag[1..].chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
        if matches!(name.as_str(), "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "li" | "blockquote" | "pre") && tag.contains("style=") {
            let mut t = tag.to_string();
            for (from, to) in LOGICAL {
                t = t.replace(from, to);
            }
            out.push_str(&t);
        } else {
            out.push_str(tag);
        }
        rest = &tail[end..];
    }
    out.push_str(rest);
    out
}

/// A style sheet's margins (and list indents) in the direction of the writing; the page's own (body, html) stay.
pub fn logical_sheet(css: &str) -> String {
    let mut out = String::with_capacity(css.len() + 256);
    let mut rest = css;
    while let Some(open) = rest.find('{') {
        let close = rest[open..].find('}').map_or(rest.len(), |at| open + at);
        let inner = &rest[open + 1..close];
        let selector = rest[..open].rsplit(['}', '{', ';']).next().unwrap_or_default().trim();
        // (A rule that holds rules, or the page's own.)
        if inner.contains('{') || ["body", "html"].contains(&selector) {
            let to = if inner.contains('{') { open + 1 } else { close };
            out.push_str(&rest[..to]);
            rest = &rest[to..];
            continue;
        }
        out.push_str(&rest[..=open]);
        out.push_str(&inner.split(';').map(logical_declaration).collect::<Vec<_>>().join(";"));
        rest = &rest[close..];
    }
    out.push_str(rest);
    out
}

fn logical_declaration(text: &str) -> String {
    let Some((name, value)) = text.split_once(':') else { return text.to_string() };
    let side = match name.trim() {
        "margin" if !value.contains('(') && !value.contains('!') => {
            let v: Vec<&str> = value.split_whitespace().collect();
            let Some(&top) = v.first() else { return text.to_string() };
            let right = v.get(1).copied().unwrap_or(top);
            return format!(" margin-block: {top} {}; margin-inline: {} {right}", v.get(2).unwrap_or(&top), v.get(3).unwrap_or(&right));
        }
        "margin-top" => "margin-block-start",
        "margin-bottom" => "margin-block-end",
        "margin-left" => "margin-inline-start",
        "margin-right" => "margin-inline-end",
        "padding-left" => "padding-inline-start",
        "padding-right" => "padding-inline-end",
        _ => return text.to_string(),
    };
    format!(" {side}:{value}")
}

/// Where the tag at the start of `text` ends (quoted values may hold ">").
fn tag_end(text: &str) -> usize {
    let mut quote = 0u8;
    for (i, b) in text.bytes().enumerate() {
        match b {
            b'"' | b'\'' if quote == 0 => quote = b,
            _ if quote == b && quote != 0 => quote = 0,
            b'>' if quote == 0 => return i + 1,
            _ => {}
        }
    }
    text.len()
}

/// Does this letter share a box with a letter like it beside it (two figures or two small letters)?
fn half(text: &str) -> bool {
    text.len() == 1 && text.as_bytes()[0].is_ascii_digit() || text.len() == 1 && text.as_bytes()[0].is_ascii_lowercase()
}

/// Wraps every letter of the running text in a box.
fn in_boxes(html: &str) -> String {
    let mut out = String::with_capacity(html.len() * 4);
    let mut rest = html;
    // Elements left as they are: (tag, how deep in it).
    let mut skip: Option<(String, usize)> = None;
    while !rest.is_empty() {
        if rest.starts_with('<') {
            let end = tag_end(rest);
            let tag = &rest[..end];
            let closing = tag.starts_with("</");
            let name: String = tag[if closing { 2 } else { 1 }..].chars().take_while(|c| c.is_ascii_alphanumeric()).collect::<String>().to_lowercase();
            match skip.as_mut() {
                Some((s, depth)) => {
                    if *s == name {
                        if closing {
                            *depth -= 1;
                            if *depth == 0 {
                                skip = None;
                            }
                        } else if !tag.ends_with("/>") {
                            *depth += 1;
                        }
                    }
                }
                None if !closing && (matches!(name.as_str(), "table" | "math" | "svg" | "ruby" | "pre" | "sup") || ["class=\"enclose\"", "class=\"tab\"", "class=\"math", "class=\"shape", "class=\"toc"].iter().any(|c| tag.contains(c))) => {
                    skip = Some((name, 1));
                }
                None => {}
            }
            out.push_str(tag);
            rest = &rest[end..];
            continue;
        }
        let end = rest.find('<').unwrap_or(rest.len());
        let (text, tail) = rest.split_at(end);
        rest = tail;
        if skip.is_some() || text.trim_matches(['\n', '\r', '\t']).is_empty() {
            out.push_str(text);
            continue;
        }
        let units = units(text);
        let mut i = 0;
        while i < units.len() {
            let mut letter = units[i].to_string();
            if half(&letter) && units.get(i + 1).is_some_and(|n| half(n) && n.as_bytes()[0].is_ascii_digit() == letter.as_bytes()[0].is_ascii_digit()) {
                letter.push_str(units[i + 1]);
                i += 1;
            }
            if letter == "\n" || letter == "\r" {
                out.push_str(&letter);
            } else {
                let two = if letter.len() == 2 { " tcy" } else { "" };
                out.push_str(&format!("<span class=\"mc{two}\">{letter}</span>"));
            }
            i += 1;
        }
    }
    out
}

/// The letters of HTML text, an entity counting as one (a joiner, accent or variant stays with its letter).
fn units(text: &str) -> Vec<&str> {
    let mut out: Vec<&str> = Vec::new();
    let mut at = 0;
    while at < text.len() {
        let tail = &text[at..];
        let mut len = match tail.strip_prefix('&').and_then(|t| t.find(';')) {
            Some(n) if n < 10 => n + 2,
            _ => tail.chars().next().map_or(1, char::len_utf8),
        };
        while let Some(c) = text[at + len..].chars().next() {
            let joins = matches!(c as u32, 0x300..=0x36F | 0x200D | 0xFE00..=0xFE0F | 0x1F3FB..=0x1F3FF | 0x1160..=0x11FF) || text[..at + len].ends_with('\u{200D}');
            if !joins {
                break;
            }
            len += c.len_utf8();
        }
        out.push(&text[at..at + len]);
        at += len;
    }
    out
}

// ───────────────────────── the page setup kept in saved HTML

const META: &str = "myomnidocs-page";

/// A `<meta>` that keeps vertical writing and manuscript paper in an HTML file ("" for an ordinary page).
pub fn meta(page: &PageSetup) -> String {
    if !page.vertical && page.manuscript.is_none() {
        return String::new();
    }
    format!("<meta name=\"{META}\" content=\"{}\">", html_escape(&serde_json::to_string(page).unwrap_or_default()))
}

pub fn read_meta(name: &str, content: &str) -> Option<PageSetup> {
    if name == META { serde_json::from_str(content).ok() } else { None }
}

// ───────────────────────── manuscript paper in other formats

const MARK: &str = "manuscript:";

/// The grid as drawing data (graphics.rs): the boxes of every line with a narrow space between the lines.
fn grid(page: &PageSetup, m: &Manuscript) -> Option<Graphic> {
    let b = boxes(page)?;
    let w = util::mm_to_pt(page.width - page.margin_left - page.margin_right);
    let h = util::mm_to_pt(page.height - page.margin_top - page.margin_bottom);
    let color = if m.color.is_empty() { "#c0504d" } else { &m.color };
    let mut strokes = Vec::new();
    let mut line = |x0: f32, y0: f32, x1: f32, y1: f32, width: f32| {
        let r = util::round2;
        strokes.push(serde_json::json!({ "tool": "line", "color": color, "width": width, "points": [{ "x": r(x0), "y": r(y0) }, { "x": r(x1), "y": r(y1) }] }));
    };
    let tall = box_height(&b);
    for row in 0..m.rows {
        let middle = (row as f32 + 0.5) * b.pitch;
        let (a, z) = (middle - tall / 2.0, middle + tall / 2.0);
        let end = b.along * m.cols as f32;
        for edge in [a, z] {
            if page.vertical { line(w - edge, 0.0, w - edge, end, 0.4) } else { line(0.0, edge, end, edge, 0.4) }
        }
        for col in 0..=m.cols {
            let at = col as f32 * b.along;
            if page.vertical { line(w - z, at, w - a, at, 0.4) } else { line(at, a, at, z, 0.4) }
        }
    }
    Some(Graphic { kind: "drawing".into(), data: serde_json::json!({ "box": [0, 0, util::round2(w), util::round2(h)], "strokes": strokes }) })
}

/// The grid as a transparent PNG (3 pixels a point): the word processors that show no drawing get it.
fn picture(graphic: &Graphic) -> String {
    use base64::Engine;
    use std::io::Write;
    let (list, b) = crate::graphics::strokes(&graphic.data);
    const K: f64 = 3.0;
    let (w, h) = (((b[2] * K).round() as usize).clamp(1, 8000), ((b[3] * K).round() as usize).clamp(1, 8000));
    let color = list.first().map(|s| s.color.clone()).unwrap_or_else(|| "#c0504d".into());
    let rgb: Vec<u8> = (0..3).map(|i| u8::from_str_radix(color.get(1 + i * 2..3 + i * 2).unwrap_or("80"), 16).unwrap_or(128)).collect();
    // One byte a pixel (with the filter byte before each row): 0 clear, 1 the line's colour.
    let mut pixels = vec![0u8; (w + 1) * h];
    for s in &list {
        let at = |v: f64, max: usize| ((v * K).round() as usize).min(max - 1);
        let (x0, y0) = (at(s.points[0].0, w), at(s.points[0].1, h));
        let (x1, y1) = (at(s.points[1].0, w), at(s.points[1].1, h));
        for y in y0.min(y1)..=y0.max(y1) {
            for x in x0.min(x1)..=x0.max(x1) {
                pixels[y * (w + 1) + 1 + x] = 1;
            }
        }
    }
    let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    let _ = z.write_all(&pixels);
    let data = z.finish().unwrap_or_default();
    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut chunk = |name: &[u8; 4], body: &[u8]| {
        png.extend((body.len() as u32).to_be_bytes());
        let mut crc = flate2::Crc::new();
        crc.update(name);
        crc.update(body);
        png.extend(name);
        png.extend(body);
        png.extend(crc.sum().to_be_bytes());
    };
    let mut head = Vec::new();
    head.extend((w as u32).to_be_bytes());
    head.extend((h as u32).to_be_bytes());
    head.extend([8, 3, 0, 0, 0]);
    chunk(b"IHDR", &head);
    chunk(b"PLTE", &[255, 255, 255, rgb[0], rgb[1], rgb[2]]);
    chunk(b"tRNS", &[0, 255]);
    chunk(b"IDAT", &data);
    chunk(b"IEND", &[]);
    format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))
}

/// How tall a box is: square, or the line's pitch less a narrow space.
pub fn box_height(b: &Boxes) -> f32 {
    b.along.min(b.pitch * 0.96)
}

/// The document with its manuscript paper as things every program shows: the grid in the headers,
/// the letters at the boxes' pitch. None: nothing to do.
pub fn prepared(doc: &Document) -> Option<Document> {
    let m = doc.page.manuscript.as_ref()?;
    let b = boxes(&doc.page)?;
    let graphic = grid(&doc.page, m)?;
    let mut out = doc.clone();
    let image = Image {
        src: picture(&graphic),
        alt: format!("{MARK}{}x{}:{}:{}", m.cols, m.rows, if doc.page.vertical { "v" } else { "h" }, m.color),
        width: util::mm_to_pt(doc.page.width - doc.page.margin_left - doc.page.margin_right),
        height: util::mm_to_pt(doc.page.height - doc.page.margin_top - doc.page.margin_bottom),
        wrap: "behind".into(),
        y: util::mm_to_pt(doc.page.margin_top - doc.page.header_distance),
        graphic: Some(graphic),
        ..Default::default()
    };
    let with_grid = |blocks: &mut Vec<Block>| {
        // In the header's first paragraph, so the header keeps its lines.
        if let Some(Block::Paragraph(p)) = blocks.first_mut() {
            p.inlines.insert(0, Inline::Image(image.clone()));
        } else {
            blocks.insert(0, Block::Paragraph(Paragraph { space_after: Some(0.0), inlines: vec![Inline::Image(image.clone())], ..Default::default() }));
        }
    };
    with_grid(&mut out.header);
    if out.different_first {
        with_grid(&mut out.first_header);
    }
    if out.different_odd_even {
        with_grid(&mut out.even_header);
    }
    for block in &mut out.blocks {
        let Block::Paragraph(p) = block else { continue };
        p.space_before = Some(0.0);
        p.space_after = Some(0.0);
        p.line_height = None;
        if p.indent_first == 0.0 && p.align.is_empty() && !matches!(p.style.as_str(), "title" | "subtitle" | "caption") && p.list.is_none() {
            p.indent_first = util::round2(b.along);
        }
        for inline in &mut p.inlines {
            if let Inline::Text(run) = inline {
                run.marks.size = b.letter;
                run.marks.spacing = util::round2(b.along - b.letter);
            }
        }
    }
    Some(out)
}

/// The exact height (pt) of the lines of manuscript paper, for writers of formats with such a height.
pub fn exact_line(page: &PageSetup) -> Option<f32> {
    boxes(page).map(|b| b.pitch)
}

/// Takes a grid that `prepared` put in back out: the document has manuscript paper again.
pub fn restore(doc: &mut Document) {
    let mut found: Option<(Manuscript, bool)> = None;
    for blocks in [&mut doc.header, &mut doc.first_header, &mut doc.even_header] {
        for block in blocks.iter_mut() {
            let Block::Paragraph(p) = block else { continue };
            p.inlines.retain(|i| {
                let Inline::Image(image) = i else { return true };
                let Some(rest) = image.alt.strip_prefix(MARK) else { return true };
                let mut parts = rest.splitn(3, ':');
                let size = parts.next().unwrap_or("");
                let vertical = parts.next() == Some("v");
                let color = util::normalize_color(parts.next().unwrap_or(""));
                if let Some((c, r)) = size.split_once('x') {
                    if let (Ok(cols), Ok(rows)) = (c.parse(), r.parse()) {
                        found = Some((Manuscript { cols, rows, color }, vertical));
                    }
                }
                false
            });
        }
        if blocks.len() == 1 && matches!(&blocks[0], Block::Paragraph(p) if p.inlines.is_empty()) {
            blocks.clear();
        }
    }
    let Some((m, vertical)) = found else { return };
    doc.page.manuscript = Some(m);
    doc.page.vertical = vertical;
    let Some(b) = boxes(&doc.page) else { return };
    let near = |a: f32, z: f32| (a - z).abs() < 0.6;
    for block in &mut doc.blocks {
        let Block::Paragraph(p) = block else { continue };
        p.space_before = None;
        p.space_after = None;
        p.line_height = None;
        if p.x.line().is_some_and(|(exact, pt)| exact && (pt - b.pitch).abs() < 0.6) {
            p.x.line_rule.clear();
            p.x.line_pt = 0.0;
        }
        if near(p.indent_first, b.along) {
            p.indent_first = 0.0;
        }
        for inline in &mut p.inlines {
            if let Inline::Text(run) = inline {
                if near(run.marks.size, b.letter) {
                    run.marks.size = 0.0;
                }
                if near(run.marks.spacing, b.along - b.letter) {
                    run.marks.spacing = 0.0;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paper() -> PageSetup {
        PageSetup { manuscript: Some(Manuscript { cols: 20, rows: 10, color: "#c0504d".into() }), ..PageSetup::a4() }
    }

    #[test]
    fn an_ordinary_page_changes_nothing() {
        let page = PageSetup::a4();
        assert_eq!(css(&page), "");
        assert_eq!(body(&page, "<p style=\"margin-left:3pt\">a</p>".into()), "<p style=\"margin-left:3pt\">a</p>");
        assert_eq!(meta(&page), "");
    }

    #[test]
    fn letters_go_into_boxes() {
        let html = body(&paper(), "<p>가 12a&amp;</p><table><tr><td>표</td></tr></table>".into());
        assert_eq!(html, "<p><span class=\"mc\">가</span><span class=\"mc\"> </span><span class=\"mc tcy\">12</span><span class=\"mc\">a</span><span class=\"mc\">&amp;</span></p><table><tr><td>표</td></tr></table>");
    }

    #[test]
    fn vertical_margins_follow_the_writing() {
        let page = PageSetup { vertical: true, ..PageSetup::a4() };
        assert_eq!(body(&page, "<p style=\"margin-left:3pt;\">a > b</p>".into()), "<p style=\"margin-inline-start:3pt;\">a > b</p>");
        assert!(css(&page).contains("vertical-rl"));
        assert_eq!(
            logical_sheet("body { margin: 0 auto; } .q { margin: 10pt 36pt; text-align: center; } @media print { hr { margin: 0; } } ul { margin: 0 0 8pt; padding-left: 24pt }"),
            "body { margin: 0 auto; } .q { margin-block: 10pt 10pt; margin-inline: 36pt 36pt; text-align: center; } @media print { hr { margin-block: 0 0; margin-inline: 0 0; } } ul { margin-block: 0 8pt; margin-inline: 0 0; padding-inline-start: 24pt }"
        );
        assert_eq!(read_meta("myomnidocs-page", &serde_json::to_string(&page).unwrap()), Some(page));
    }

    #[test]
    fn prepared_paper_comes_back() {
        let doc = Document { page: paper(), blocks: vec![Block::Paragraph(Paragraph::text("p", "원고지에 쓴 글"))], ..Default::default() };
        let mut out = prepared(&doc).unwrap();
        assert!(matches!(&out.header[0], Block::Paragraph(p) if matches!(&p.inlines[0], Inline::Image(i) if i.alt == "manuscript:20x10:h:#c0504d" && !i.src.is_empty())));
        out.page.manuscript = None;
        restore(&mut out);
        assert_eq!((&out.page, &out.blocks, &out.header), (&doc.page, &doc.blocks, &doc.header));
    }
}
