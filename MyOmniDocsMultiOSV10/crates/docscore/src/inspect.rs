//! Looking a document over: readability statistics, the accessibility checker, the document
//! inspector (what personal or hidden things it holds) and removing them.

use crate::model::*;
use serde::Serialize;

#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Readability {
    pub words: usize,
    pub sentences: usize,
    pub paragraphs: usize,
    pub characters: usize,
    pub syllables: usize,
    pub words_per_sentence: f32,
    pub sentences_per_paragraph: f32,
    pub characters_per_word: f32,
    /// Flesch reading ease (0–100, higher is easier; for text in Latin letters).
    pub reading_ease: f32,
    /// Flesch–Kincaid grade level.
    pub grade_level: f32,
    /// Share of sentences in the passive voice (English text), in per cent.
    pub passive_percent: f32,
    /// Sentences longer than 30 words (or 80 characters of Hangul text).
    pub long_sentences: usize,
    /// Share of Hangul among the letters, in per cent.
    pub hangul_percent: f32,
}

fn all_paragraphs(blocks: &[Block], out: &mut Vec<String>) {
    for b in blocks {
        match b {
            Block::Paragraph(p) => out.push(p.plain()),
            Block::Table(t) => {
                for row in &t.rows {
                    for cell in &row.cells {
                        all_paragraphs(&cell.blocks, out);
                    }
                }
            }
            _ => {}
        }
    }
}

fn syllables(word: &str) -> usize {
    let w: Vec<char> = word.to_lowercase().chars().filter(|c| c.is_ascii_alphabetic()).collect();
    if w.is_empty() {
        return 0;
    }
    if w.len() <= 3 {
        return 1;
    }
    let vowel = |c: char| "aeiouy".contains(c);
    let mut count = 0;
    let mut previous = false;
    for c in &w {
        let v = vowel(*c);
        if v && !previous {
            count += 1;
        }
        previous = v;
    }
    if w.ends_with(&['e']) && !w.ends_with(&['l', 'e']) && count > 1 {
        count -= 1;
    }
    count.max(1)
}

fn sentences_of(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    for c in text.chars() {
        current.push(c);
        if matches!(c, '.' | '!' | '?' | '。' | '？' | '！') {
            if !current.trim().is_empty() {
                out.push(std::mem::take(&mut current));
            }
            current.clear();
        }
    }
    if current.trim().chars().any(char::is_alphanumeric) {
        out.push(current);
    }
    out
}

fn is_passive(sentence: &str) -> bool {
    let words: Vec<String> = sentence.split(|c: char| !c.is_alphabetic()).filter(|w| !w.is_empty()).map(str::to_lowercase).collect();
    words.windows(2).any(|w| matches!(w[0].as_str(), "is" | "are" | "was" | "were" | "be" | "been" | "being" | "am") && (w[1].ends_with("ed") || matches!(w[1].as_str(), "done" | "made" | "given" | "taken" | "seen" | "written" | "known" | "shown" | "built" | "sent" | "held" | "found" | "told" | "paid" | "kept")))
}

pub fn readability(doc: &Document) -> Readability {
    let mut paragraphs = Vec::new();
    all_paragraphs(&doc.blocks, &mut paragraphs);
    let paragraphs: Vec<String> = paragraphs.into_iter().filter(|p| p.chars().any(char::is_alphanumeric)).collect();
    let mut r = Readability { paragraphs: paragraphs.len(), ..Default::default() };
    let (mut passive, mut hangul, mut letters) = (0usize, 0usize, 0usize);
    for p in &paragraphs {
        for sentence in sentences_of(p) {
            r.sentences += 1;
            let words: Vec<&str> = sentence.split_whitespace().filter(|w| w.chars().any(char::is_alphanumeric)).collect();
            r.words += words.len();
            r.characters += words.iter().map(|w| w.chars().filter(|c| c.is_alphanumeric()).count()).sum::<usize>();
            r.syllables += words.iter().map(|w| syllables(w)).sum::<usize>();
            let hangul_here = sentence.chars().filter(|c| ('\u{AC00}'..='\u{D7A3}').contains(c)).count();
            if words.len() > 30 || hangul_here > 80 {
                r.long_sentences += 1;
            }
            if is_passive(&sentence) {
                passive += 1;
            }
            hangul += hangul_here;
            letters += sentence.chars().filter(|c| c.is_alphabetic()).count();
        }
    }
    let per = |a: usize, b: usize| if b == 0 { 0.0 } else { a as f32 / b as f32 };
    let round = |v: f32| (v * 10.0).round() / 10.0;
    r.words_per_sentence = round(per(r.words, r.sentences));
    r.sentences_per_paragraph = round(per(r.sentences, r.paragraphs));
    r.characters_per_word = round(per(r.characters, r.words));
    if r.words > 0 && r.sentences > 0 {
        let wps = per(r.words, r.sentences);
        let spw = per(r.syllables, r.words);
        r.reading_ease = round((206.835 - 1.015 * wps - 84.6 * spw).clamp(0.0, 100.0));
        r.grade_level = round((0.39 * wps + 11.8 * spw - 15.59).max(0.0));
    }
    r.passive_percent = round(per(passive * 100, r.sentences));
    r.hangul_percent = round(per(hangul * 100, letters));
    r
}

/// One finding of the accessibility checker.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    /// error, warning or tip.
    pub severity: String,
    /// What is wrong: missingAlt, tableHeader, mergedCells, headingOrder, noHeadings, noTitle,
    /// lowContrast, vagueLink, emptyParagraphs, shapeText, blankTable.
    pub kind: String,
    /// The text where it is (the paragraph, the picture's file…).
    pub detail: String,
    /// The top-level block it is in.
    pub block: usize,
}

fn luminance(color: &str) -> Option<f32> {
    let (r, g, b) = crate::util::rgb(color)?;
    let lin = |v: u8| {
        let c = f32::from(v) / 255.0;
        if c <= 0.03928 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
    };
    Some(0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b))
}

/// The contrast ratio of two colours (1–21).
pub fn contrast(a: &str, b: &str) -> Option<f32> {
    let (la, lb) = (luminance(a)?, luminance(b)?);
    let (hi, lo) = if la > lb { (la, lb) } else { (lb, la) };
    Some((hi + 0.05) / (lo + 0.05))
}

pub fn accessibility(doc: &Document) -> Vec<Issue> {
    let mut issues = Vec::new();
    let mut add = |severity: &str, kind: &str, detail: String, block: usize| {
        issues.push(Issue { severity: severity.into(), kind: kind.into(), detail: detail.chars().take(80).collect(), block });
    };
    if doc.meta.title.trim().is_empty() {
        add("tip", "noTitle", String::new(), 0);
    }
    let background = if doc.look.page_color.is_empty() { "#ffffff".to_string() } else { doc.look.page_color.clone() };
    let mut last_level = 0u8;
    let mut headings = 0;
    let mut empties = 0;
    let vague = ["click here", "here", "read more", "more", "link", "여기", "여기를 클릭", "클릭", "자세히", "바로가기"];
    fn check_paragraph(p: &Paragraph, block: usize, background: &str, vague: &[&str], add: &mut dyn FnMut(&str, &str, String, usize)) {
        let text = p.plain();
        for inline in &p.inlines {
            match inline {
                Inline::Image(img) if img.alt.trim().is_empty() => add("error", "missingAlt", if img.caption.is_empty() { text.clone() } else { img.caption.clone() }, block),
                Inline::Shape(s) if s.text.trim().is_empty() && s.kind != "line" => add("tip", "shapeText", s.kind.clone(), block),
                Inline::Text(run) => {
                    if !run.marks.link.is_empty() && vague.contains(&run.text.trim().to_lowercase().as_str()) {
                        add("warning", "vagueLink", run.text.clone(), block);
                    }
                    let fill = if run.marks.highlight.is_empty() { if p.shading.is_empty() { background } else { p.shading.as_str() } } else { run.marks.highlight.as_str() };
                    if !run.marks.color.is_empty() && !run.text.trim().is_empty() {
                        if let Some(ratio) = contrast(&run.marks.color, fill) {
                            if ratio < 4.5 {
                                add("warning", "lowContrast", format!("{} ({ratio:.1}:1)", run.text.trim()), block);
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    }
    for (index, block) in doc.blocks.iter().enumerate() {
        match block {
            Block::Paragraph(p) => {
                if let Some(level) = p.heading_level() {
                    headings += 1;
                    if level > last_level + 1 {
                        add("warning", "headingOrder", p.plain(), index);
                    }
                    last_level = level;
                }
                if p.inlines.is_empty() && p.list.is_none() {
                    empties += 1;
                    if empties == 3 {
                        add("tip", "emptyParagraphs", String::new(), index);
                    }
                } else {
                    empties = 0;
                }
                check_paragraph(p, index, &background, &vague, &mut add);
            }
            Block::Table(t) => {
                empties = 0;
                let first: String = t.rows.first().map(|r| r.cells.iter().map(|c| c.blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p.plain()) } else { None }).collect::<Vec<_>>().join(" ")).collect::<Vec<_>>().join(" | ")).unwrap_or_default();
                if t.rows.len() > 1 && t.header_rows == 0 {
                    add("warning", "tableHeader", first.clone(), index);
                }
                if t.rows.iter().any(|r| r.cells.iter().any(|c| c.colspan > 1 || c.rowspan > 1)) {
                    add("tip", "mergedCells", first.clone(), index);
                }
                if t.rows.iter().all(|r| r.cells.iter().all(|c| c.blocks.iter().all(|b| matches!(b, Block::Paragraph(p) if p.inlines.is_empty())))) {
                    add("warning", "blankTable", String::new(), index);
                }
                for row in &t.rows {
                    for cell in &row.cells {
                        for b in &cell.blocks {
                            if let Block::Paragraph(p) = b {
                                check_paragraph(p, index, &background, &vague, &mut add);
                            }
                        }
                    }
                }
            }
            _ => empties = 0,
        }
    }
    let words = stats(doc).words;
    if headings == 0 && words > 300 {
        add("tip", "noHeadings", String::new(), 0);
    }
    issues
}

/// What the document inspector finds.
#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Inspection {
    pub comments: usize,
    pub revisions: usize,
    /// People named in the properties, comments and revisions.
    pub people: Vec<String>,
    pub properties: Vec<String>,
    pub headers_footers: bool,
    pub notes: usize,
    pub merge_data: bool,
    pub hidden_text: usize,
    pub watermark: bool,
    pub protection: bool,
}

fn walk_inlines(blocks: &[Block], f: &mut dyn FnMut(&Inline)) {
    for b in blocks {
        match b {
            Block::Paragraph(p) => p.inlines.iter().for_each(&mut *f),
            Block::Table(t) => {
                for row in &t.rows {
                    for cell in &row.cells {
                        walk_inlines(&cell.blocks, f);
                    }
                }
            }
            _ => {}
        }
    }
}

fn walk_paragraphs_mut(blocks: &mut [Block], f: &mut dyn FnMut(&mut Paragraph)) {
    for b in blocks {
        match b {
            Block::Paragraph(p) => f(p),
            Block::Table(t) => {
                for row in &mut t.rows {
                    for cell in &mut row.cells {
                        walk_paragraphs_mut(&mut cell.blocks, f);
                    }
                }
            }
            _ => {}
        }
    }
}

fn stories(doc: &Document) -> Vec<&Vec<Block>> {
    let mut out = vec![&doc.blocks, &doc.header, &doc.footer, &doc.first_header, &doc.first_footer, &doc.even_header, &doc.even_footer];
    out.extend(doc.footnotes.iter().map(|n| &n.blocks));
    out.extend(doc.endnotes.iter().map(|n| &n.blocks));
    out
}

fn stories_mut(doc: &mut Document) -> Vec<&mut Vec<Block>> {
    let mut out = vec![&mut doc.blocks, &mut doc.header, &mut doc.footer, &mut doc.first_header, &mut doc.first_footer, &mut doc.even_header, &mut doc.even_footer];
    out.extend(doc.footnotes.iter_mut().map(|n| &mut n.blocks));
    out.extend(doc.endnotes.iter_mut().map(|n| &mut n.blocks));
    out
}

pub fn inspect(doc: &Document) -> Inspection {
    let mut found = Inspection { comments: doc.comments.len() + doc.comments.iter().map(|c| c.replies.len()).sum::<usize>(), ..Default::default() };
    let mut people: Vec<String> = Vec::new();
    let mut person = |name: &str| {
        let name = name.trim();
        if !name.is_empty() && !people.iter().any(|p| p == name) {
            people.push(name.to_string());
        }
    };
    person(&doc.meta.author);
    for c in &doc.comments {
        person(&c.author);
        for r in &c.replies {
            person(&r.author);
        }
    }
    let mut revisions = 0;
    let mut hidden = 0;
    for story in stories(doc) {
        let mut last_change: Option<(bool, String, String)> = None;
        walk_inlines(story, &mut |inline| {
            if let Inline::Text(run) = inline {
                let change = run.marks.ins.as_ref().map(|c| (true, c)).or(run.marks.del.as_ref().map(|c| (false, c)));
                match change {
                    Some((ins, c)) => {
                        let key = (ins, c.author.clone(), c.date.clone());
                        if last_change.as_ref() != Some(&key) {
                            revisions += 1;
                        }
                        person(&c.author);
                        last_change = Some(key);
                    }
                    None => last_change = None,
                }
                if run.marks.color.eq_ignore_ascii_case(&if doc.look.page_color.is_empty() { "#ffffff".to_string() } else { doc.look.page_color.clone() }) && !run.text.trim().is_empty() {
                    hidden += 1;
                }
            }
        });
    }
    found.revisions = revisions;
    found.hidden_text = hidden;
    found.people = people;
    let m = &doc.meta;
    for (name, value) in [("title", &m.title), ("subject", &m.subject), ("author", &m.author), ("keywords", &m.keywords), ("description", &m.description), ("created", &m.created), ("modified", &m.modified)] {
        if !value.trim().is_empty() {
            found.properties.push(name.to_string());
        }
    }
    found.headers_footers = [&doc.header, &doc.footer, &doc.first_header, &doc.first_footer, &doc.even_header, &doc.even_footer].iter().any(|b| !b.is_empty());
    found.notes = doc.footnotes.len() + doc.endnotes.len();
    found.merge_data = doc.mail_merge.as_ref().is_some_and(|m| !m.records.is_empty());
    found.watermark = !doc.look.watermark.is_empty();
    found.protection = !doc.protection.is_off();
    found
}

/// Accepts every tracked change: inserted text stays (unmarked), deleted text goes.
pub fn accept_all(doc: &mut Document) {
    for story in stories_mut(doc) {
        walk_paragraphs_mut(story, &mut |p| {
            p.inlines.retain(|i| !matches!(i, Inline::Text(r) if r.marks.del.is_some()));
            for i in &mut p.inlines {
                if let Inline::Text(r) = i {
                    r.marks.ins = None;
                }
            }
        });
    }
}

/// Removes what the inspector found: `parts` among comments, revisions (accepted), properties
/// (personal ones: author, dates, keywords…), headersFooters, mergeData, hiddenText, watermark.
pub fn clean(mut doc: Document, parts: &[String]) -> Document {
    let has = |name: &str| parts.iter().any(|p| p == name);
    if has("comments") {
        doc.comments.clear();
        for story in stories_mut(&mut doc) {
            walk_paragraphs_mut(story, &mut |p| {
                for i in &mut p.inlines {
                    if let Inline::Text(r) = i {
                        r.marks.comment.clear();
                    }
                }
            });
        }
    }
    if has("revisions") {
        accept_all(&mut doc);
    }
    if has("properties") {
        let title = std::mem::take(&mut doc.meta.title);
        let language = std::mem::take(&mut doc.meta.language);
        doc.meta = Meta { title, language, ..Default::default() };
        // People named with comments and changes become anonymous.
        for c in &mut doc.comments {
            c.author.clear();
            for r in &mut c.replies {
                r.author.clear();
            }
        }
        for story in stories_mut(&mut doc) {
            walk_paragraphs_mut(story, &mut |p| {
                for i in &mut p.inlines {
                    if let Inline::Text(r) = i {
                        for c in [&mut r.marks.ins, &mut r.marks.del].into_iter().flatten() {
                            c.author.clear();
                            c.date.clear();
                        }
                    }
                }
            });
        }
    }
    if has("headersFooters") {
        for b in [&mut doc.header, &mut doc.footer, &mut doc.first_header, &mut doc.first_footer, &mut doc.even_header, &mut doc.even_footer] {
            b.clear();
        }
    }
    if has("mergeData") {
        if let Some(m) = &mut doc.mail_merge {
            m.records.clear();
            m.source.clear();
        }
    }
    if has("hiddenText") {
        let page = if doc.look.page_color.is_empty() { "#ffffff".to_string() } else { doc.look.page_color.clone() };
        for story in stories_mut(&mut doc) {
            walk_paragraphs_mut(story, &mut |p| p.inlines.retain(|i| !matches!(i, Inline::Text(r) if r.marks.color.eq_ignore_ascii_case(&page) && !r.text.trim().is_empty())));
        }
    }
    if has("watermark") {
        doc.look.watermark.clear();
    }
    doc
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reading_statistics() {
        let doc = crate::from_html("<p>The cat sat on the mat. The report was written by the team.</p><p>Short one.</p>");
        let r = readability(&doc);
        assert_eq!((r.sentences, r.paragraphs), (3, 2));
        assert_eq!(r.words, 15);
        assert!(r.reading_ease > 60.0, "{r:?}");
        assert!(r.passive_percent > 30.0 && r.passive_percent < 40.0, "{r:?}");
    }

    #[test]
    fn accessibility_findings() {
        let doc = crate::from_html(r##"<h1>A</h1><h3>Skipped</h3><p><img src="data:image/png;base64,AA=="></p><table><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></table><p><span style="color:#eeeeee">pale</span> <a href="https://x.example/">click here</a></p>"##);
        let kinds: Vec<String> = accessibility(&doc).into_iter().map(|i| i.kind).collect();
        for k in ["noTitle", "headingOrder", "missingAlt", "tableHeader", "lowContrast", "vagueLink"] {
            assert!(kinds.contains(&k.to_string()), "{k} in {kinds:?}");
        }
    }

    #[test]
    fn inspector_finds_and_removes() {
        let mut doc = crate::from_html(r#"<p><span data-comment="c1" data-comment-text="Note" data-comment-author="Kim">text</span> <ins data-author="Lee" data-date="2024-01-01T00:00:00Z">new</ins><del data-author="Lee">old</del></p>"#);
        doc.meta.author = "Park".into();
        doc.header = vec![Block::para("p", "Head")];
        let found = inspect(&doc);
        assert_eq!((found.comments, found.revisions), (1, 2));
        assert_eq!(found.people, vec!["Park", "Kim", "Lee"]);
        assert!(found.headers_footers);
        let all: Vec<String> = ["comments", "revisions", "properties", "headersFooters"].iter().map(|s| s.to_string()).collect();
        let clean = clean(doc, &all);
        let found = inspect(&clean);
        assert_eq!((found.comments, found.revisions, found.people.len(), found.headers_footers), (0, 0, 0, false));
        assert!(clean.plain_text().contains("new") && !clean.plain_text().contains("old"));
    }
}
