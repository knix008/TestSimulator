//! Rich Text Format for every word processor.

#[path = "rtf_object.rs"]
mod object;

use crate::lists::{self, Lists, Numbers};
use crate::model::*;
use crate::util;

struct Tables {
    fonts: Vec<String>,
    colors: Vec<String>,
    lists: Lists,
    /// Revision authors (\revtbl); the first entry is RTF's "Unknown".
    authors: Vec<String>,
    objects: object::Objects,
}

impl Tables {
    fn font(&mut self, name: &str) -> usize {
        if let Some(i) = self.fonts.iter().position(|f| f == name) {
            return i;
        }
        self.fonts.push(name.to_string());
        self.fonts.len() - 1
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
    let mut tables = Tables { fonts: vec![base_font, "Consolas".into()], colors: Vec::new(), lists: Lists::new(doc), authors: vec!["Unknown".into()], objects: Default::default() };
    let mut body = String::new();
    let size = if doc.look.font_size > 0.0 { doc.look.font_size } else { 11.0 };
    blocks(doc, &mut tables, &mut body, &doc.blocks, size);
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
        let number = style.strip_prefix('h').and_then(|l| l.parse::<usize>().ok()).filter(|l| doc.look.x.outline.get(l - 1).is_some_and(|n| !n.text.is_empty())).map(|l| format!("\\ilvl{}\\ls1", l - 1)).unwrap_or_default();
        out.push_str(&format!("{{\\s{}{look}{size_code}{outline}{number}\\sbasedon0\\snext0 {name};}}", style_number(style)));
    }
    out.push_str("}\n");
    out.push_str(&list_table(doc, &tables.lists));
    if tables.authors.len() > 1 {
        out.push_str("{\\*\\revtbl ");
        for author in &tables.authors {
            out.push_str(&format!("{{{};}}", encode(author)));
        }
        out.push_str("}\n");
    }
    let m = &doc.meta;
    if let Some(n) = crate::rtfx::language_number(&m.language) {
        out.push_str(&format!("\\deflang{n}\\deflangfe{}\n", if crate::rtfx::east_asian(&m.language) { n } else { 0x0412 }));
    }
    let date = |word: &str, date: &str| -> String {
        let part = |r: std::ops::Range<usize>| date.get(r).and_then(|s| s.parse::<u32>().ok());
        let (Some(y), Some(mo), Some(d)) = (part(0..4), part(5..7), part(8..10)) else { return String::new() };
        format!("{{\\{word}\\yr{y}\\mo{mo}\\dy{d}\\hr{}\\min{}\\sec{}}}", part(11..13).unwrap_or(0), part(14..16).unwrap_or(0), part(17..19).unwrap_or(0))
    };
    let more: String = [("\\doccomm", &m.description), ("\\*\\company", &m.company), ("\\*\\manager", &m.manager), ("\\*\\category", &m.category)]
        .iter()
        .filter(|(_, v)| !v.is_empty())
        .map(|(word, v)| format!("{{{word} {}}}", encode(v)))
        .chain([date("creatim", &m.created), date("revtim", &m.modified)])
        .collect();
    out.push_str(&format!("{{\\info{{\\title {}}}{{\\author {}}}{{\\subject {}}}{{\\keywords {}}}{more}}}\n", encode(&m.title), encode(&m.author), encode(&m.subject), encode(&m.keywords)));
    if !m.custom.is_empty() {
        let list: String = m.custom.iter().map(|[name, value]| format!("{{\\propname {}}}\\proptype30{{\\staticval {}}}", encode(name), encode(value))).collect();
        out.push_str(&format!("{{\\*\\userprops {list}}}\n"));
    }
    for [name, value] in &m.variables {
        out.push_str(&format!("{{\\*\\docvar {{{}}}{{{}}}}}\n", encode(name), encode(value)));
    }
    let tw = |mm: f32| util::mm_to_twips(mm);
    let p = first;
    let look = doc.look.x.notes.clone().unwrap_or_default();
    let notes = format!(
        "\\{}\\fet{}{}",
        if look.foot_place == "end" { "ftntj" } else { "ftnbj" },
        if doc.endnotes.is_empty() { "0" } else if doc.footnotes.is_empty() { "1\\aenddoc" } else { "2\\aenddoc" },
        crate::rtfx::notes(&look)
    );
    let mut others = String::from(match doc.protection.mode.as_str() {
        "readOnly" => "\\readprot\\enforceprot1\\protlevel3",
        "comments" => "\\annotprot\\enforceprot1\\protlevel1",
        "trackedChanges" => "\\revprot\\enforceprot1\\protlevel0",
        "forms" => "\\formprot\\enforceprot1\\protlevel2",
        _ => "",
    });
    if doc.look.hyphenate {
        others.push_str("\\hyphauto1");
    }
    if let Some((r, g, b)) = util::rgb(&doc.look.page_color) {
        // The colour of the page: a shape behind everything.
        let n = u32::from(r) | (u32::from(g) << 8) | (u32::from(b) << 16);
        let looks: String = [("shapeType", 1), ("fillColor", n), ("fFilled", 1), ("fLine", 0), ("fBackground", 1)].iter().map(|(name, v)| format!("{{\\sp{{\\sn {name}}}{{\\sv {v}}}}}")).collect();
        others.push_str(&format!("\\viewbksp1{{\\*\\background{{\\shp{{\\*\\shpinst\\shpleft0\\shptop0\\shpright0\\shpbottom0\\shpfhdr0\\shpbxmargin\\shpbymargin\\shpwr0\\shpwrk0\\shpfblwtxt1\\shpz0\\shplid1025{looks}}}}}}}"));
    }
    out.push_str(&format!(
        "\\paperw{}\\paperh{}\\margl{}\\margr{}\\margt{}\\margb{}{}{notes}{}{}{}{others}\\fs{}\n",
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
    out.push_str(&crate::commentx::rtf_ranges(doc, body, encode));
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

fn blocks(doc: &Document, tables: &mut Tables, out: &mut String, list: &[Block], size: f32) {
    let mut numbers = Numbers::default();
    for block in list {
        match block {
            Block::Paragraph(p) => {
                let number = numbers.next(doc, &mut tables.lists, p);
                paragraph(doc, tables, out, p, number, 0, size);
            }
            Block::Table(t) => {
                numbers.end();
                table(doc, tables, out, t, 1, size);
            }
            Block::PageBreak => {
                numbers.end();
                out.push_str("\\page\n");
            }
            Block::SectionBreak { page } => {
                numbers.end();
                // The section ends here: what stands after it are the next one's properties.
                out.push_str("\\sect\n");
                let next = doc.blocks.iter().skip_while(|b| !matches!(b, Block::SectionBreak { page: p } if std::ptr::eq(p, page))).skip(1).find_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).unwrap_or(&doc.page);
                section(doc, tables, out, next, false, size);
            }
            Block::SubDoc(_) | Block::SubDocEnd => {}
            Block::ColumnBreak => {
                numbers.end();
                out.push_str("\\column\n");
            }
            Block::Rule => {
                numbers.end();
                out.push_str("\\pard\\plain\\brdrb\\brdrs\\brdrw10\\brsp20 \\par\n");
            }
            Block::Toc { levels, label, .. } => {
                numbers.end();
                let instr = super::doc::toc_code(*levels, label).1;
                out.push_str(&format!("{{\\field{{\\*\\fldinst{}}}{{\\fldrslt ", encode(&instr)));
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
    let none = Vec::new();
    for (name, usual) in [("header", &doc.header), ("footer", &doc.footer), ("firstHeader", &doc.first_header), ("firstFooter", &doc.first_footer), ("evenHeader", &doc.even_header), ("evenFooter", &doc.even_footer)] {
        let mark = !doc.look.watermark.is_empty() && name.to_ascii_lowercase().ends_with("header");
        let list = if first { Some(usual).filter(|b| !b.is_empty()).or(mark.then_some(&none)) } else { own.and_then(|o| o.get(name)) };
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
        let headings = std::mem::take(&mut tables.lists.headings);
        if mark {
            let end = if list.is_empty() { "\\par" } else { "" };
            out.push_str(&format!("\\pard\\plain {}{end}", watermark(&doc.look.watermark, &doc.look.x.watermark.clone().unwrap_or_default())));
        }
        blocks(doc, tables, out, list, size);
        tables.lists.headings = headings;
        out.push('}');
    }
}

/// A word across the page, behind the text of a header.
fn watermark(text: &str, look: &crate::pagex::Watermark) -> String {
    let wide: f32 = text.chars().map(|c| if c.is_ascii() { 0.6 } else { 1.0 }).sum();
    let (w, h) = if look.size > 0.0 { ((look.size * wide.max(1.0)).round(), look.size) } else { (468.0, 117.0) };
    let (r, g, b) = util::rgb(&look.color).unwrap_or((0x80, 0x80, 0x80));
    let n = |v: f32| (v.round() as i64).to_string();
    let looks: String = [
        ("shapeType", "136".to_string()),
        ("rotation", n(look.angle * 65536.0)),
        ("gtextUNICODE", encode(text)),
        ("gtextSize", "65536".into()),
        ("gtextFont", "Malgun Gothic".into()),
        ("fGtext", "1".into()),
        ("fillColor", (u32::from(r) | (u32::from(g) << 8) | (u32::from(b) << 16)).to_string()),
        ("fillOpacity", n(look.strength.clamp(1, 100) as f32 * 655.36)),
        ("fFilled", "1".into()),
        ("fLine", "0".into()),
        ("wzName", "MyOmniDocsWatermark".into()),
        ("posh", "2".into()),
        ("posrelh", "0".into()),
        ("posv", "2".into()),
        ("posrelv", "0".into()),
        ("fBehindDocument", "1".into()),
    ]
    .iter()
    .map(|(name, v)| format!("{{\\sp{{\\sn {name}}}{{\\sv {v}}}}}"))
    .collect();
    format!(
        "{{\\shp{{\\*\\shpinst\\shpleft0\\shptop0\\shpright{}\\shpbottom{}\\shpfhdr0\\shpbxmargin\\shpbxignore\\shpbymargin\\shpbyignore\\shpwr3\\shpwrk0\\shpfblwtxt1\\shpz0\\shplid2049{looks}}}}}",
        util::pt_to_twips(w),
        util::pt_to_twips(h)
    )
}

fn paragraph(doc: &Document, tables: &mut Tables, out: &mut String, p: &Paragraph, number: Option<(usize, u8, String)>, deep: usize, size: f32) {
    if let Some((letter, rest)) = super::drop_cap(doc, p) {
        // The first letter in a frame of its own, as high as so many lines.
        let (at, lines) = (letter.x.line_pt, p.drop_cap.clamp(2, 10));
        let mut text = String::new();
        paragraph(doc, tables, &mut text, &letter, None, deep, size);
        out.push_str(&text.replacen("\\pard\\plain", &format!("\\pard\\plain\\pvpara\\phcol\\dropcapli{lines}\\dropcapt1\\absh-{}", util::pt_to_twips(at)), 1));
        if deep > 0 {
            out.push_str("\\par\n");
        }
        return paragraph(doc, tables, out, &rest, number, deep, size);
    }
    out.push_str(&format!("\\pard\\plain\\s{}{}", style_number(&p.style), if deep > 0 { "\\intbl" } else { "" }));
    if deep > 1 {
        out.push_str(&format!("\\itap{deep}"));
    }
    out.push_str(style_look(&p.style));
    if !style_look(&p.style).contains("\\fs") {
        out.push_str(&format!("\\fs{}", (size * 2.0).round()));
    }
    match p.align.as_str() {
        "center" => out.push_str("\\qc"),
        "right" => out.push_str("\\qr"),
        "justify" => out.push_str("\\qj"),
        "distribute" | "divide" => out.push_str("\\qd"),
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
    if !p.x.loose && (p.keep_with_next || p.heading_level().is_some()) {
        out.push_str("\\keepn");
    }
    if p.keep_lines {
        out.push_str("\\keep");
    }
    out.push_str(&crate::rtfx::paragraph(p, &mut |c| tables.color(c)));
    for tab in &p.tabs {
        out.push_str(match tab.leader.as_str() {
            "dot" => "\\tldot",
            "hyphen" => "\\tlhyph",
            "underscore" => "\\tlul",
            _ => "",
        });
        out.push_str(match tab.kind.as_str() {
            "center" => "\\tqc",
            "right" => "\\tqr",
            "decimal" => "\\tqdec",
            _ => "",
        });
        out.push_str(&format!("\\tx{}", util::pt_to_twips(tab.pos)));
    }
    if p.rtl {
        out.push_str("\\rtlpar");
    }
    if p.x.mark_size > 0.0 {
        out.push_str(&format!("\\fs{}", (p.x.mark_size * 2.0).round()));
    }
    if !p.x.mark_font.is_empty() {
        out.push_str(&format!("\\f{}", tables.font(&p.x.mark_font)));
    }
    out.push(' ');
    if let Some((ls, level, marker)) = &number {
        out.push_str(&format!("{{\\listtext {}{}}}\\ilvl{level}\\ls{ls} ", encode(marker), if p.list.is_some() { "\\tab" } else { " " }));
    }
    if !p.bookmark.is_empty() {
        out.push_str(&format!("{{\\*\\bkmkstart {}}}", encode(&p.bookmark)));
    }
    if let Some(list) = &p.list {
        // A task item: its box is the first character (as in the DOCX layout).
        if let Some(checked) = list.checked {
            out.push_str(&encode(if checked { "☑ " } else { "☐ " }));
        }
    }
    // The comment whose range is open: (id in the RTF, comment).
    let mut open: Option<usize> = None;
    let close = |out: &mut String, open: &mut Option<usize>| {
        if let Some(n) = open.take() {
            // (The comment itself and its answers are put there by commentx.rs.)
            out.push_str(&crate::commentx::rtf_end(n));
        }
    };
    let joined = super::hwp_object::joined(&p.inlines);
    for inline in joined.as_ref().unwrap_or(&p.inlines) {
        let comment = match inline {
            Inline::Text(run) if !run.marks.comment.is_empty() => doc.comments.iter().position(|c| c.id == run.marks.comment),
            _ => None,
        };
        if open != comment {
            close(out, &mut open);
            if let Some(n) = comment {
                out.push_str(&crate::commentx::rtf_start(n));
                open = Some(n);
            }
        }
        match inline {
            Inline::Text(run) => {
                let text = run_rtf(tables, run);
                let mut changed = String::new();
                if let Some(change) = &run.marks.ins {
                    changed = format!("\\revised\\revauth{}\\revdttm{}", tables.author(&change.author), super::doc::dttm(&change.date) as i32);
                }
                if let Some(change) = &run.marks.del {
                    changed += &format!("\\deleted\\revauthdel{}\\revdttmdel{}", tables.author(&change.author), super::doc::dttm(&change.date) as i32);
                }
                let text = if changed.is_empty() { text } else { format!("{{{changed} {text}}}") };
                if run.marks.link.is_empty() {
                    out.push_str(&text);
                } else {
                    let target = run.marks.link.replace('"', "");
                    let target = target.strip_prefix('#').map_or_else(|| format!("\"{target}\""), |name| format!("\\l \"{name}\""));
                    out.push_str(&format!("{{\\field{{\\*\\fldinst HYPERLINK {}}}{{\\fldrslt {text}}}}}", encode(&target)));
                }
            }
            Inline::Image(_) | Inline::Shape(_) | Inline::Equation { .. } => object::object(doc, tables, out, inline, size),
            Inline::Break => out.push_str("\\line "),
            Inline::Tab => out.push_str("\\tab "),
            Inline::Note { id, endnote } => {
                let notes = if *endnote { &doc.endnotes } else { &doc.footnotes };
                if let Some(note) = notes.iter().find(|n| &n.id == id) {
                    // As the DOCX layout writes it: the note inside the reference's group; \\ftnalt makes it an endnote.
                    out.push_str(&format!("{{\\super\\chftn{{\\footnote{}\\pard\\plain{{\\super\\chftn}} ", if *endnote { "\\ftnalt" } else { "" }));
                    let mut inner = String::new();
                    let headings = std::mem::take(&mut tables.lists.headings);
                    blocks(doc, tables, &mut inner, &note.blocks, size);
                    tables.lists.headings = headings;
                    // (The last paragraph ends with the note.)
                    out.push_str(inner.strip_suffix("\\par\n").unwrap_or(&inner));
                    out.push_str("}}");
                }
            }
            Inline::Field { field } if crate::marks::is_mark(field) => {
                let (word, name) = if let Some(n) = crate::marks::begins(field) { ("bkmkstart", n) } else { ("bkmkend", &field[4..]) };
                out.push_str(&format!("{{\\*\\{word} {}}}", encode(name)));
            }
            Inline::Field { field } => {
                if let Some((_, instr, shown)) = super::doc::field_code(field, doc) {
                    // (A merge field inside an IF stands between two marks.)
                    let instr = encode(&instr).replace('\u{2}', "{\\field{\\*\\fldinst").replace('\u{3}', "}{\\fldrslt }}");
                    out.push_str(&format!("{{\\field{{\\*\\fldinst{instr}}}{{\\fldrslt {}}}}}", encode(&shown)));
                }
            }
        }
    }
    close(out, &mut open);
    if !p.bookmark.is_empty() {
        out.push_str(&format!("{{\\*\\bkmkend {}}}", encode(&p.bookmark)));
    }
    if deep == 0 {
        out.push_str("\\par\n");
    }
}

/// \\listtable and \\listoverridetable: list n (1-based) is \\ls n. The headings' numbers are the first.
fn list_table(doc: &Document, lists: &Lists) -> String {
    let level = |(format, text): (&str, String), k: usize, start: u32, end: &str| {
        let nfc = lists::code(format);
        let (units, places) = lists::template(&text, k);
        let text: String = units.iter().map(|u| match *u {
            c @ (0..=0x1F | 0x3B | 0x5C | 0x7B | 0x7D) => format!("\\'{c:02x}"),
            c @ 0x20..=0x7E => char::from(c as u8).to_string(),
            c => format!("\\u{}?", c as i16),
        }).collect();
        let places: String = places.iter().map(|p| format!("\\'{p:02x}")).collect();
        format!("{{\\listlevel\\levelnfc{nfc}\\levelnfcn{nfc}\\leveljc0\\leveljcn0\\levelstartat{}{{\\leveltext\\'{:02x}{text};}}{{\\levelnumbers{places};}}{end}}}", start.max(1), units.len())
    };
    let mut all: Vec<String> = Vec::new();
    let outline = &doc.look.x.outline;
    if !outline.is_empty() {
        all.push(lists::heading_levels(doc).iter().enumerate().map(|(k, l)| {
            level(lists::heading(l), k, l.start, &format!("\\levelfollow1{}\\fi0\\li0", if k < 6 && !l.text.is_empty() { format!("\\s{}", k + 1) } else { String::new() }))
        }).collect());
    }
    for def in &lists.defs {
        all.push((0..9).map(|k| {
            let (ordered, format, start) = def.level(k);
            let indent = 360 * (k + 1);
            level(lists::written(ordered, &format, k), k, start, &format!("\\levelfollow0\\fi-360\\li{indent}\\lin{indent}"))
        }).collect());
    }
    if all.is_empty() {
        return String::new();
    }
    let mut out = String::from("{\\*\\listtable");
    for (i, levels) in all.iter().enumerate() {
        let kind = if i == 0 && !outline.is_empty() { "" } else { "\\listhybrid" };
        out.push_str(&format!("{{\\list\\listtemplateid{}{kind}{levels}{{\\listname ;}}\\listid{}}}", 1000 + i, 2000 + i));
    }
    out.push_str("}\n{\\*\\listoverridetable");
    for i in 0..all.len() {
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
    } else if m.x.no_bold {
        codes.push_str("\\b0");
    }
    if m.italic {
        codes.push_str("\\i");
    } else if m.x.no_italic {
        codes.push_str("\\i0");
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
        match effect.relief.as_str() {
            "emboss" => codes.push_str("\\embo"),
            "engrave" => codes.push_str("\\impr"),
            _ => {}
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

/// A table; `deep`: 1 in the text, 2 in a cell of one, and so on.
fn table(doc: &Document, tables: &mut Tables, out: &mut String, t: &Table, deep: usize, size: f32) {
    let columns = t.rows.iter().map(|r| r.cells.iter().map(|c| c.colspan.max(1) as usize).sum::<usize>()).max().unwrap_or(1).max(1);
    let text_width = util::mm_to_pt(doc.page.width - doc.page.margin_left - doc.page.margin_right);
    let widths: Vec<f32> = (0..columns).map(|c| t.widths.get(c).copied().filter(|w| *w > 0.0).unwrap_or(text_width / columns as f32)).collect();
    let mut covered: Vec<u32> = vec![0; columns];
    // What stands over each column from the rows above: the cell, its row and column, how many it covers.
    let mut above: Vec<Option<(&Cell, [usize; 4])>> = vec![None; columns];
    let rows = t.rows.len();
    let lines = |tables: &mut Tables, cell: &Cell, at: [usize; 4], left: bool, right: bool| -> String {
        let mut out = String::new();
        for (side, name) in [(0, 't'), (3, 'l'), (2, 'b'), (1, 'r')] {
            // (Between the parts of one merged cell there is no line.)
            if (side == 3 && !left) || (side == 1 && !right) {
                continue;
            }
            let css = crate::cellborders::drawn(t, cell, side, at, rows, columns);
            out.push_str(&format!("\\clbrdr{name}{}", crate::rtfx::line(&css, 0.0, &mut |c| tables.color(c))));
        }
        out
    };
    for (r, row) in t.rows.iter().enumerate() {
        // Cell definitions: one per grid column (merged ones marked).
        let mut defs = String::from("\\trowd\\trgaph108");
        match t.align.as_str() {
            _ if t.wrap == "square" => {
                // The text goes round it, on the side away from it.
                let (right, d) = (t.align == "right", util::pt_to_twips(t.dist.max(0.0)));
                let (a, z) = if right { (d, 0) } else { (0, d) };
                defs.push_str(&format!("\\tphmrg\\tpvpara\\tposx{}\\tposy1\\tdfrmtxtLeft{a}\\tdfrmtxtRight{z}\\tdfrmtxtBottom{d}\\tabsnoovrlp1", if right { "r" } else { "l" }));
            }
            "center" => defs.push_str("\\trqc"),
            "right" => defs.push_str("\\trqr"),
            _ => {}
        }
        if t.x.indent != 0.0 {
            defs.push_str(&format!("\\trleft{}", util::pt_to_twips(t.x.indent)));
        }
        if t.x.spacing > 0.0 {
            // (Half of it on each side of a cell.)
            for side in ["l", "t", "b", "r"] {
                defs.push_str(&format!("\\trspd{side}{}\\trspdf{side}3", util::pt_to_twips(t.x.spacing / 2.0)));
            }
        }
        if row.height > 0.0 {
            defs.push_str(&format!("\\trrh{}", util::pt_to_twips(row.height)));
        }
        if r < t.header_rows as usize {
            defs.push_str("\\trhdr");
        }
        if t.x.keep_rows || t.x.whole {
            defs.push_str("\\trkeep");
        }
        let mut contents: Vec<Option<&Cell>> = Vec::new();
        let mut cells = row.cells.iter();
        let mut column = 0;
        let mut right = t.x.indent;
        while column < columns {
            if covered[column] > 0 {
                covered[column] -= 1;
                right += widths[column];
                let side = above[column].map(|(c, at)| lines(tables, c, at, at[1] == column, at[1] + at[3] == column + 1)).unwrap_or_default();
                defs.push_str(&format!("\\clvmrg{side}\\cellx{}", util::pt_to_twips(right)));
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
                    let at = [r, column, cell.rowspan.max(1) as usize, span];
                    above[column + k] = Some((cell, at));
                    def.push_str(match cell.valign.as_str() {
                        "middle" => "\\clvertalc",
                        "bottom" => "\\clvertalb",
                        _ => "",
                    });
                    def.push_str(&lines(tables, cell, at, k == 0, k + 1 == span));
                    let m = if cell.x.margins.len() == 4 { &cell.x.margins } else { &t.x.margins };
                    if m.len() == 4 {
                        // (The words for the left and the top stand for each other: so the programs that read them have it.)
                        for (name, side) in [('t', 3), ('l', 0), ('b', 2), ('r', 1)] {
                            def.push_str(&format!("\\clpad{name}{}\\clpadf{name}3", util::pt_to_twips(m[side])));
                        }
                    }
                    def.push_str(match cell.x.direction.as_str() {
                        "down" => "\\cltxtbrl",
                        "up" => "\\cltxbtlr",
                        "vertical" => "\\cltxtbrlv",
                        _ => "",
                    });
                    if cell.x.squeeze {
                        def.push_str("\\clFitText");
                    } else if cell.x.no_wrap {
                        def.push_str("\\clNoWrap");
                    }
                    for (css, word) in [(&cell.x.diagonal_down, "cldglu"), (&cell.x.diagonal_up, "cldgll")] {
                        if !css.is_empty() {
                            def.push_str(&format!("\\{word}{}", crate::rtfx::line(css, 0.0, &mut |c| tables.color(c))));
                        }
                    }
                    let pattern = crate::tablefx::shade_word(&cell.x.pattern);
                    if !pattern.is_empty() {
                        def.push_str(&format!("{pattern}\\clcfpat{}", tables.color(if cell.x.pattern_color.is_empty() { "#808080" } else { &cell.x.pattern_color })));
                    }
                    if !cell.shading.is_empty() {
                        def.push_str(&format!("\\clcbpat{}", tables.color(&cell.shading)));
                    }
                }
                defs.push_str(&format!("{def}\\cellx{}", util::pt_to_twips(right)));
                contents.push(if k == 0 { cell } else { None });
            }
            column += span;
        }
        // (An inner table's rows say what they are after their cells.)
        if deep == 1 {
            out.push_str(&defs);
            out.push('\n');
        }
        let place = if deep == 1 { "\\pard\\intbl ".to_string() } else { format!("\\pard\\intbl\\itap{deep} ") };
        for content in contents {
            if let Some(cell) = content {
                // Whether a paragraph is open: the cell's last one ends with the cell.
                let mut open = false;
                let mut numbers = Numbers::default();
                for block in &cell.blocks {
                    match block {
                        Block::Paragraph(p) => {
                            if open {
                                out.push_str("\\par ");
                            }
                            open = true;
                            let number = numbers.next(doc, &mut tables.lists, p);
                            paragraph(doc, tables, out, p, number, deep, size);
                        }
                        Block::Table(inner) => {
                            if open {
                                out.push_str("\\par\n");
                            }
                            open = false;
                            numbers.end();
                            table(doc, tables, out, inner, deep + 1, size);
                        }
                        _ => {}
                    }
                }
                if !open {
                    out.push_str(&place);
                }
            } else {
                out.push_str(&place);
            }
            out.push_str(if deep == 1 { "\\cell\n" } else { "\\nestcell{\\nonesttables\\par}\n" });
        }
        if deep == 1 {
            out.push_str("\\row\n");
        } else {
            out.push_str(&format!("{{\\*\\nesttableprops{defs}\\nestrow}}{{\\nonesttables\\par}}\n"));
        }
    }
    if deep == 1 {
        out.push_str("\\pard\n");
    }
}
