//! Rich Text Format for WordPad, TextEdit and every word processor.

use super::{field_text, ListCounter};
use crate::model::*;
use crate::util;

struct Tables {
    fonts: Vec<String>,
    colors: Vec<String>,
    /// One RTF list per kind of list: (ordered, format).
    lists: Vec<(bool, String)>,
    /// Revision authors (\revtbl); the first entry is RTF's "Unknown".
    authors: Vec<String>,
}

impl Tables {
    fn font(&mut self, name: &str) -> usize {
        if let Some(i) = self.fonts.iter().position(|f| f == name) {
            return i;
        }
        self.fonts.push(name.to_string());
        self.fonts.len() - 1
    }

    fn list(&mut self, ordered: bool, format: &str) -> usize {
        let key = (ordered, format.to_string());
        if let Some(i) = self.lists.iter().position(|l| *l == key) {
            return i + 1;
        }
        self.lists.push(key);
        self.lists.len()
    }

    fn author(&mut self, name: &str) -> usize {
        if let Some(i) = self.authors.iter().position(|a| a == name) {
            return i;
        }
        self.authors.push(name.to_string());
        self.authors.len() - 1
    }

    fn color(&mut self, color: &str) -> usize {
        if let Some(i) = self.colors.iter().position(|c| c == color) {
            return i + 1;
        }
        self.colors.push(color.to_string());
        self.colors.len()
    }
}

pub fn write(doc: &Document) -> String {
    let base_font = if doc.look.font.is_empty() { "Malgun Gothic".to_string() } else { doc.look.font.clone() };
    let mut tables = Tables { fonts: vec![base_font, "Consolas".into()], colors: Vec::new(), lists: Vec::new(), authors: vec!["Unknown".into()] };
    let mut body = String::new();
    let size = if doc.look.font_size > 0.0 { doc.look.font_size } else { 11.0 };
    blocks(doc, &mut tables, &mut body, &doc.blocks, false, size);
    let mut header = String::new();
    let first = doc.blocks.iter().find_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).unwrap_or(&doc.page);
    section(doc, &mut tables, &mut header, first, true, size);
    let mut out = String::from("{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n{\\fonttbl");
    for (i, font) in tables.fonts.iter().enumerate() {
        out.push_str(&format!("{{\\f{i}\\fnil\\fcharset{} {};}}", if i == 0 { 129 } else { 0 }, encode(font)));
    }
    out.push_str("}\n{\\colortbl ;");
    for color in &tables.colors {
        let (r, g, b) = util::rgb(color).unwrap_or((0, 0, 0));
        out.push_str(&format!("\\red{r}\\green{g}\\blue{b};"));
    }
    // Each style carries its look, so readers that use the style sheet (Word) see the
    // paragraph's repeated look as the style's own, not as direct formatting.
    out.push_str(&format!("}}\n{{\\stylesheet{{\\s0\\fs{} Normal;}}", (size * 2.0).round()));
    for (style, name) in [("h1", "heading 1"), ("h2", "heading 2"), ("h3", "heading 3"), ("h4", "heading 4"), ("h5", "heading 5"), ("h6", "heading 6"), ("title", "Title"), ("subtitle", "Subtitle"), ("quote", "Quote"), ("code", "Code"), ("caption", "caption"), ("intense", "Intense Quote"), ("nospacing", "No Spacing")] {
        let look = style_look(style);
        let size_code = if look.contains("\\fs") { String::new() } else { format!("\\fs{}", (size * 2.0).round()) };
        let outline = style.strip_prefix('h').and_then(|l| l.parse::<u32>().ok()).map(|l| format!("\\outlinelevel{}", l - 1)).unwrap_or_default();
        out.push_str(&format!("{{\\s{}{look}{size_code}{outline}\\sbasedon0\\snext0 {name};}}", style_number(style)));
    }
    out.push_str("}\n");
    out.push_str(&list_table(&tables.lists));
    if tables.authors.len() > 1 {
        out.push_str("{\\*\\revtbl ");
        for author in &tables.authors {
            out.push_str(&format!("{{{};}}", encode(author)));
        }
        out.push_str("}\n");
    }
    let m = &doc.meta;
    out.push_str(&format!("{{\\info{{\\title {}}}{{\\author {}}}{{\\subject {}}}{{\\keywords {}}}}}\n", encode(&m.title), encode(&m.author), encode(&m.subject), encode(&m.keywords)));
    let tw = |mm: f32| util::mm_to_twips(mm);
    let p = first;
    out.push_str(&format!(
        "\\paperw{}\\paperh{}\\margl{}\\margr{}\\margt{}\\margb{}{}\\ftnbj\\fet0{}{}{}\\fs{}\n",
        tw(p.width),
        tw(p.height),
        tw(p.margin_left),
        tw(p.margin_right),
        tw(p.margin_top),
        tw(p.margin_bottom),
        if p.landscape() { "\\landscape" } else { "" },
        if p.x.gutter_top { "\\gutterprl" } else { "" },
        if p.x.facing { "\\margmirror" } else { "" },
        if doc.different_odd_even { "\\facingp" } else { "" },
        (size * 2.0).round()
    ));
    out.push_str(&header);
    out.push_str(&body);
    out.push('}');
    out
}

/// Text as RTF: escapes, non-ASCII as \uN?.
fn encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '{' => out.push_str("\\{"),
            '}' => out.push_str("\\}"),
            '\t' => out.push_str("\\tab "),
            '\n' => out.push_str("\\line "),
            '\u{a0}' => out.push_str("\\~"),
            c if (c as u32) < 0x80 => out.push(c),
            c => {
                let mut units = [0u16; 2];
                for unit in c.encode_utf16(&mut units) {
                    out.push_str(&format!("\\u{}?", *unit as i16));
                }
            }
        }
    }
    out
}

fn style_number(style: &str) -> u32 {
    match style {
        "h1" => 1,
        "h2" => 2,
        "h3" => 3,
        "h4" => 4,
        "h5" => 5,
        "h6" => 6,
        "title" => 10,
        "subtitle" => 11,
        "quote" => 12,
        "code" => 13,
        "caption" => 14,
        "intense" => 15,
        "nospacing" => 16,
        _ => 0,
    }
}

/// Default look of a style (RTF readers do not use the style sheet's formatting).
fn style_look(style: &str) -> &'static str {
    match style {
        "h1" => "\\b\\fs40\\sb360\\sa120",
        "h2" => "\\b\\fs32\\sb280\\sa100",
        "h3" => "\\b\\fs28\\sb240\\sa80",
        "h4" => "\\b\\i\\fs24\\sb200\\sa80",
        "h5" | "h6" => "\\b\\fs22\\sb200\\sa60",
        "title" => "\\fs56\\sa120",
        "subtitle" => "\\fs30\\sa240",
        "quote" | "intense" => "\\i\\qc\\li720\\ri720",
        "code" => "\\f1\\fs20\\sa0",
        "caption" => "\\i\\fs18",
        "nospacing" => "\\sa0",
        _ => "",
    }
}

fn blocks(doc: &Document, tables: &mut Tables, out: &mut String, list: &[Block], in_table: bool, size: f32) {
    let mut counter = ListCounter::default();
    for block in list {
        match block {
            Block::Paragraph(p) => {
                let number = counter.next(p.list.as_ref());
                paragraph(doc, tables, out, p, number, in_table, size);
            }
            Block::Table(t) => {
                counter.next(None);
                table(doc, tables, out, t, size);
            }
            Block::PageBreak => {
                counter.next(None);
                out.push_str("\\page\n");
            }
            Block::SectionBreak { page } => {
                counter.next(None);
                // The section ends here: what stands after it are the next one's properties.
                out.push_str("\\sect\n");
                let next = doc.blocks.iter().skip_while(|b| !matches!(b, Block::SectionBreak { page: p } if std::ptr::eq(p, page))).skip(1).find_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).unwrap_or(&doc.page);
                section(doc, tables, out, next, false, size);
            }
            Block::SubDoc(_) | Block::SubDocEnd => {}
            Block::ColumnBreak => {
                counter.next(None);
                out.push_str("\\column\n");
            }
            Block::Rule => {
                counter.next(None);
                out.push_str("\\pard\\plain\\brdrb\\brdrs\\brdrw10\\brsp20 \\par\n");
            }
            Block::Toc { levels, label } => {
                counter.next(None);
                out.push_str(&format!("{{\\field{{\\*\\fldinst TOC \\\\o \"1-{levels}\" \\\\h \\\\z \\\\u}}{{\\fldrslt "));
                let entries = super::toc_entries(doc, *levels, label);
                if entries.is_empty() {
                    out.push_str("\\pard\\plain \\par\n");
                }
                let count = entries.len();
                for (i, (level, text, _)) in entries.into_iter().enumerate() {
                    // The last entry's paragraph mark comes after the field, so the field
                    // ends in that paragraph (not at the start of the next one).
                    let end = if i + 1 == count { "" } else { "\\par" };
                    out.push_str(&format!("\\pard\\plain\\li{} {}{end}\n", (u32::from(level) - 1) * 360, encode(&text)));
                }
                out.push_str(if count > 0 { "}}\\par\n" } else { "}}\n" });
            }
        }
    }
}

/// A section's setup with its headers and footers (the first one's are the document's).
fn section(doc: &Document, tables: &mut Tables, out: &mut String, page: &PageSetup, first: bool, size: f32) {
    let title = if first { doc.different_first } else { page.x.title_page };
    out.push_str("\\sectd");
    out.push_str(&crate::rtfx::section(page, first, &doc.look.page_border, doc.look.line_numbers, title, &mut |c| tables.color(c)));
    out.push('\n');
    let own = page.x.own.as_deref();
    for (name, usual) in [("header", &doc.header), ("footer", &doc.footer), ("firstHeader", &doc.first_header), ("firstFooter", &doc.first_footer), ("evenHeader", &doc.even_header), ("evenFooter", &doc.even_footer)] {
        let list = if first { Some(usual).filter(|b| !b.is_empty()) } else { own.and_then(|o| o.get(name)) };
        let (Some(list), true) = (list, (title || !name.starts_with("first")) && (doc.different_odd_even || !name.starts_with("even"))) else { continue };
        let word = match name {
            "header" if doc.different_odd_even => "headerr",
            "footer" if doc.different_odd_even => "footerr",
            "firstHeader" => "headerf",
            "firstFooter" => "footerf",
            "evenHeader" => "headerl",
            "evenFooter" => "footerl",
            other => other,
        };
        out.push_str(&format!("{{\\{word} "));
        blocks(doc, tables, out, list, false, size);
        out.push('}');
    }
}

fn paragraph(doc: &Document, tables: &mut Tables, out: &mut String, p: &Paragraph, number: u32, in_table: bool, size: f32) {
    out.push_str(&format!("\\pard\\plain\\s{}{}", style_number(&p.style), if in_table { "\\intbl" } else { "" }));
    out.push_str(style_look(&p.style));
    if !style_look(&p.style).contains("\\fs") {
        out.push_str(&format!("\\fs{}", (size * 2.0).round()));
    }
    match p.align.as_str() {
        "center" => out.push_str("\\qc"),
        "right" => out.push_str("\\qr"),
        "justify" => out.push_str("\\qj"),
        "distribute" => out.push_str("\\qd"),
        _ => {}
    }
    let mut left = p.indent_left;
    let mut first = p.indent_first;
    if let Some(list) = &p.list {
        left += 18.0 * f32::from(list.level + 1);
        first = -18.0;
    }
    if left != 0.0 {
        out.push_str(&format!("\\li{}", util::pt_to_twips(left)));
    }
    if p.indent_right != 0.0 {
        out.push_str(&format!("\\ri{}", util::pt_to_twips(p.indent_right)));
    }
    if first != 0.0 {
        out.push_str(&format!("\\fi{}", util::pt_to_twips(first)));
    }
    if let Some(v) = p.space_before {
        out.push_str(&format!("\\sb{}", util::pt_to_twips(v)));
    }
    if let Some(v) = p.space_after {
        out.push_str(&format!("\\sa{}", util::pt_to_twips(v)));
    }
    if let Some((exact, v)) = p.x.line() {
        out.push_str(&format!("\\sl{}{}\\slmult0", if exact { "-" } else { "" }, util::pt_to_twips(v)));
    } else if let Some(v) = p.line_height {
        out.push_str(&format!("\\sl{}\\slmult1", (v * 240.0).round()));
    } else if let Some(v) = crate::pagestyle::exact_line(&doc.page).filter(|_| p.space_before == Some(0.0)) {
        out.push_str(&format!("\\sl-{}\\slmult0", util::pt_to_twips(v)));
    }
    if !p.shading.is_empty() {
        out.push_str(&format!("\\cbpat{}", tables.color(&p.shading)));
    }
    if p.page_break_before {
        out.push_str("\\pagebb");
    }
    out.push_str(&crate::rtfx::paragraph(p, &mut |c| tables.color(c)));
    out.push(' ');
    if let Some(list) = &p.list {
        let marker = util::list_marker(&list.format, list.ordered, number);
        let ls = tables.list(list.ordered, &list.format);
        out.push_str(&format!("{{\\listtext {}\\tab}}\\ilvl{}\\ls{ls} ", encode(&marker), list.level));
        // A task item: its box is the first character (as in Word).
        if let Some(checked) = list.checked {
            out.push_str(&encode(if checked { "☑ " } else { "☐ " }));
        }
    }
    // The comment whose range is open: (id in the RTF, comment).
    let mut open: Option<(usize, &Comment)> = None;
    let close = |out: &mut String, open: &mut Option<(usize, &Comment)>| {
        if let Some((n, c)) = open.take() {
            let initials: String = c.author.split_whitespace().filter_map(|w| w.chars().next()).collect();
            out.push_str(&format!(
                "{{\\*\\atrfend {n}}}{{\\*\\atnid {}}}{{\\*\\atnauthor {}}}\\chatn{{\\*\\annotation{{\\*\\atnref {n}}}\\pard\\plain {}}}",
                encode(&initials),
                encode(&c.author),
                encode(&c.text)
            ));
        }
    };
    for inline in &p.inlines {
        let comment = match inline {
            Inline::Text(run) if !run.marks.comment.is_empty() => doc.comments.iter().position(|c| c.id == run.marks.comment),
            _ => None,
        };
        if open.map(|(n, _)| n) != comment {
            close(out, &mut open);
            if let Some(n) = comment {
                out.push_str(&format!("{{\\*\\atrfstart {n}}}"));
                open = Some((n, &doc.comments[n]));
            }
        }
        match inline {
            Inline::Text(run) => {
                let text = run_rtf(tables, run);
                let text = if let Some(change) = &run.marks.del {
                    format!("{{\\deleted\\revauthdel{} {text}}}", tables.author(&change.author))
                } else if let Some(change) = &run.marks.ins {
                    format!("{{\\revised\\revauth{} {text}}}", tables.author(&change.author))
                } else {
                    text
                };
                if run.marks.link.is_empty() {
                    out.push_str(&text);
                } else {
                    out.push_str(&format!("{{\\field{{\\*\\fldinst HYPERLINK \"{}\"}}{{\\fldrslt {text}}}}}", encode(&run.marks.link)));
                }
            }
            Inline::Image(image) => {
                if let Some((mime, bytes)) = util::parse_data_url(&image.src) {
                    let kind = match mime.as_str() {
                        "image/png" => "\\pngblip",
                        "image/jpeg" => "\\jpegblip",
                        _ => continue,
                    };
                    let (pw, ph) = util::image_size(&bytes).unwrap_or((100, 100));
                    let w = if image.width > 0.0 { image.width } else { pw as f32 * 0.75 };
                    let h = if image.height > 0.0 { image.height } else { ph as f32 * 0.75 };
                    out.push_str(&format!("{{\\pict{kind}\\picw{pw}\\pich{ph}\\picwgoal{}\\pichgoal{}\n", util::pt_to_twips(w), util::pt_to_twips(h)));
                    for chunk in bytes.chunks(64) {
                        for b in chunk {
                            out.push_str(&format!("{b:02x}"));
                        }
                        out.push('\n');
                    }
                    out.push('}');
                }
            }
            Inline::Break => out.push_str("\\line "),
            Inline::Tab => out.push_str("\\tab "),
            Inline::Note { id, endnote } => {
                let notes = if *endnote { &doc.endnotes } else { &doc.footnotes };
                if let Some(note) = notes.iter().find(|n| &n.id == id) {
                    // As Word writes it: the note inside the reference's group; \\ftnalt makes it an endnote.
                    out.push_str(&format!("{{\\super\\chftn{{\\footnote{}\\pard\\plain{{\\super\\chftn}} ", if *endnote { "\\ftnalt" } else { "" }));
                    let mut inner = String::new();
                    for block in &note.blocks {
                        if let Block::Paragraph(np) = block {
                            for i in &np.inlines {
                                if let Inline::Text(r) = i {
                                    inner.push_str(&run_rtf(tables, r));
                                }
                            }
                        }
                    }
                    out.push_str(&inner);
                    out.push_str("}}");
                }
            }
            Inline::Field { field } if crate::marks::is_mark(field) => {
                let (word, name) = if let Some(n) = crate::marks::begins(field) { ("bkmkstart", n) } else { ("bkmkend", &field[4..]) };
                out.push_str(&format!("{{\\*\\{word} {}}}", encode(name)));
            }
            Inline::Field { field } => {
                let instr = match field.as_str() {
                    "page" => "PAGE",
                    "pages" => "NUMPAGES",
                    "date" => "DATE",
                    "time" => "TIME",
                    "title" => "TITLE",
                    "author" => "AUTHOR",
                    _ => "",
                };
                out.push_str(&format!("{{\\field{{\\*\\fldinst {instr}}}{{\\fldrslt {}}}}}", encode(&field_text(doc, field))));
            }
            Inline::Equation { tex, .. } => out.push_str(&encode(tex)),
            Inline::Shape(shape) => out.push_str(&encode(&shape.text)),
        }
    }
    close(out, &mut open);
    if !in_table {
        out.push_str("\\par\n");
    }
}

/// \\listtable and \\listoverridetable: list n (1-based) is \\ls n.
fn list_table(lists: &[(bool, String)]) -> String {
    if lists.is_empty() {
        return String::new();
    }
    let mut out = String::from("{\\*\\listtable");
    for (i, (ordered, format)) in lists.iter().enumerate() {
        out.push_str(&format!("{{\\list\\listtemplateid{}\\listhybrid", 1000 + i));
        for level in 0..9u32 {
            let indent = 360 * (level + 1);
            if *ordered {
                let nfc = match format.as_str() {
                    "upper-roman" => 1,
                    "lower-roman" => 2,
                    "upper-alpha" => 3,
                    "lower-alpha" => 4,
                    "decimal-leading-zero" => 22,
                    "hangul" => 24,
                    "circled" => 18,
                    _ => 0,
                };
                let suffix = if format == "circled" { "" } else { "." };
                out.push_str(&format!(
                    "{{\\listlevel\\levelnfc{nfc}\\levelnfcn{nfc}\\leveljc0\\leveljcn0\\levelfollow0\\levelstartat1{{\\leveltext\\'{:02x}\\'{:02x}{suffix};}}{{\\levelnumbers\\'01;}}\\fi-360\\li{indent}\\lin{indent}}}",
                    1 + suffix.len(),
                    level
                ));
            } else {
                let bullet = util::list_marker(if level == 0 { format } else if level % 3 == 1 { "circle" } else if level % 3 == 2 { "square" } else { "disc" }, false, 1);
                let code = bullet.chars().next().map(|c| c as u32).unwrap_or(0x2022);
                out.push_str(&format!(
                    "{{\\listlevel\\levelnfc23\\levelnfcn23\\leveljc0\\leveljcn0\\levelfollow0\\levelstartat1{{\\leveltext\\'01\\u{}?;}}{{\\levelnumbers;}}\\fi-360\\li{indent}\\lin{indent}}}",
                    code as i16
                ));
            }
        }
        out.push_str(&format!("{{\\listname ;}}\\listid{}}}", 2000 + i));
    }
    out.push_str("}\n{\\*\\listoverridetable");
    for i in 0..lists.len() {
        out.push_str(&format!("{{\\listoverride\\listid{}\\listoverridecount0\\ls{}}}", 2000 + i, i + 1));
    }
    out.push_str("}\n");
    out
}

fn run_rtf(tables: &mut Tables, run: &TextRun) -> String {
    let m = &run.marks;
    let mut codes = String::new();
    if m.bold {
        codes.push_str("\\b");
    }
    if m.italic {
        codes.push_str("\\i");
    }
    match m.underline.as_str() {
        "" => {}
        "double" => codes.push_str("\\uldb"),
        "dotted" => codes.push_str("\\uld"),
        "dashed" => codes.push_str("\\uldash"),
        "wavy" => codes.push_str("\\ulwave"),
        _ => codes.push_str("\\ul"),
    }
    if m.strike {
        codes.push_str("\\strike");
    }
    if !m.effect.is_empty() {
        let effect = crate::effects::Effect::parse(&m.effect);
        if effect.outline.is_some() {
            codes.push_str("\\outl");
        }
        if effect.shadow.is_some() {
            codes.push_str("\\shad");
        }
    }
    if m.sup {
        codes.push_str("\\super");
    }
    if m.sub {
        codes.push_str("\\sub");
    }
    if m.small_caps {
        codes.push_str("\\scaps");
    }
    if m.caps {
        codes.push_str("\\caps");
    }
    if m.size > 0.0 {
        codes.push_str(&format!("\\fs{}", (m.size * 2.0).round()));
    }
    if !m.color.is_empty() {
        codes.push_str(&format!("\\cf{}", tables.color(&m.color)));
    }
    if !m.highlight.is_empty() {
        let c = tables.color(&m.highlight);
        codes.push_str(&format!("\\highlight{c}\\chcbpat{c}"));
    }
    codes.push_str(&crate::rtfx::letters(&m.x, &mut |c| tables.color(c)));
    if !m.x.asian_font.is_empty() && m.x.asian_font != m.font {
        // Two fonts: the one of East Asian letters, then the others'.
        let (asian, latin) = (tables.font(&m.x.asian_font), tables.font(&m.font));
        codes.push_str(&format!("\\dbch\\af{asian}\\loch\\f{latin}"));
    } else if !m.font.is_empty() {
        codes.push_str(&format!("\\f{}", tables.font(&m.font)));
    } else if m.code {
        codes.push_str("\\f1");
    }
    if m.spacing != 0.0 {
        codes.push_str(&format!("\\expndtw{}", util::pt_to_twips(m.spacing)));
    }
    if codes.is_empty() {
        encode(&run.text)
    } else {
        format!("{{{codes} {}}}", encode(&run.text))
    }
}

fn table(doc: &Document, tables: &mut Tables, out: &mut String, t: &Table, size: f32) {
    let columns = t.rows.iter().map(|r| r.cells.iter().map(|c| c.colspan.max(1) as usize).sum::<usize>()).max().unwrap_or(1).max(1);
    let text_width = util::mm_to_pt(doc.page.width - doc.page.margin_left - doc.page.margin_right);
    let widths: Vec<f32> = (0..columns).map(|c| t.widths.get(c).copied().filter(|w| *w > 0.0).unwrap_or(text_width / columns as f32)).collect();
    let border = if t.borders == "none" { "" } else { "\\clbrdrt\\brdrs\\brdrw10\\clbrdrl\\brdrs\\brdrw10\\clbrdrb\\brdrs\\brdrw10\\clbrdrr\\brdrs\\brdrw10" };
    let mut covered: Vec<u32> = vec![0; columns];
    for row in &t.rows {
        // Cell definitions: one per grid column (merged ones marked).
        let mut defs = String::from("\\trowd\\trgaph108");
        let mut contents: Vec<Option<&Cell>> = Vec::new();
        let mut cells = row.cells.iter();
        let mut column = 0;
        let mut right = 0.0;
        while column < columns {
            if covered[column] > 0 {
                covered[column] -= 1;
                right += widths[column];
                defs.push_str(&format!("\\clvmrg{border}\\cellx{}", util::pt_to_twips(right)));
                contents.push(None);
                column += 1;
                continue;
            }
            let cell = cells.next();
            let span = cell.map(|c| c.colspan.max(1) as usize).unwrap_or(1).min(columns - column);
            for k in 0..span {
                right += widths[column + k];
                let mut def = String::new();
                if let Some(cell) = cell {
                    if span > 1 {
                        def.push_str(if k == 0 { "\\clmgf" } else { "\\clmrg" });
                    }
                    if cell.rowspan > 1 {
                        def.push_str("\\clvmgf");
                        covered[column + k] = cell.rowspan - 1;
                    }
                    if !cell.shading.is_empty() {
                        def.push_str(&format!("\\clcbpat{}", tables.color(&cell.shading)));
                    }
                }
                defs.push_str(&format!("{def}{border}\\cellx{}", util::pt_to_twips(right)));
                contents.push(if k == 0 { cell } else { None });
            }
            column += span;
        }
        out.push_str(&defs);
        out.push('\n');
        for content in contents {
            if let Some(cell) = content {
                let mut first = true;
                for block in &cell.blocks {
                    if let Block::Paragraph(p) = block {
                        if !first {
                            out.push_str("\\par ");
                        }
                        first = false;
                        paragraph(doc, tables, out, p, 0, true, size);
                    }
                }
                if first {
                    out.push_str("\\pard\\intbl ");
                }
            } else {
                out.push_str("\\pard\\intbl ");
            }
            out.push_str("\\cell\n");
        }
        out.push_str("\\row\n");
    }
    out.push_str("\\pard\n");
}
