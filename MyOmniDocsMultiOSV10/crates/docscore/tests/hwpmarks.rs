//! Links, bookmarks, comments with answers, proofreading signs and tracked changes in .hwp and .hwpx.

use docscore::export;
use docscore::model::*;

fn import(bytes: &[u8], format: &str) -> Result<Document, String> {
    docscore::import(&format!("a.{format}"), bytes).map_err(|e| e.to_string())
}

fn run(text: &str, change: impl FnOnce(&mut Marks)) -> Inline {
    let mut marks = Marks::default();
    change(&mut marks);
    Inline::Text(TextRun { text: text.into(), marks })
}

fn sample() -> Document {
    let mut doc = Document::new();
    let who = |author: &str, date: &str| Some(Change { author: author.into(), date: date.into() });
    let mut p = Block::para("p", "");
    if let Block::Paragraph(p) = &mut p {
        p.bookmark = "start".into();
        p.inlines = vec![
            run("Read ", |_| {}),
            run("the page", |m| m.link = "https://example.org/a;b?c=1".into()),
            run(" or ", |_| {}),
            run("the top", |m| m.link = "#start".into()),
            run(" now. ", |_| {}),
            run("한 단어", |m| m.comment = "c1".into()),
            run(" 그리고 ", |_| {}),
            run("고칠 곳", |m| m.comment = "c2".into()),
            run(" end.", |_| {}),
        ];
    }
    let mut q = Block::para("p", "");
    if let Block::Paragraph(q) = &mut q {
        q.inlines = vec![
            run("old", |m| m.del = who("Kim", "2026-12-01T09:30:00Z")),
            run("new", |m| m.ins = who("Kim", "2026-12-01T09:30:00Z")),
            run(" text ", |_| {}),
            run("both", |m| {
                m.ins = who("Lee", "2026-12-02T10:00:00Z");
                m.del = who("Kim", "2026-12-03T11:00:00Z");
            }),
            run(" over ", |_| {}),
            run("two", |m| m.comment = "c3".into()),
        ];
    }
    let mut r = Block::para("p", "");
    if let Block::Paragraph(r) = &mut r {
        r.inlines = vec![run("paragraphs", |m| m.comment = "c3".into()), run(" done", |_| {})];
    }
    doc.blocks = vec![p, q, r];
    let c = |id: &str, author: &str, text: &str| Comment { id: id.into(), author: author.into(), date: "2026-12-19T08:15:30Z".into(), text: text.into(), ..Default::default() };
    let mut first = c("c1", "Kim", "첫 줄\nsecond line");
    first.replies = vec![c("", "Lee", "An answer"), c("", "Park", "Another")];
    first.done = true;
    let mut sign = c("c2", "Lee", "better words");
    sign.sign = "change".into();
    doc.comments = vec![first, sign, c("c3", "Kim", "over two")];
    doc
}

/// What a document says, without the ids the reader gives.
fn told(doc: &Document) -> Vec<String> {
    let mut out = Vec::new();
    let name = |id: &str| doc.comments.iter().position(|c| c.id == id).map_or(String::new(), |k| format!("#{k}"));
    for b in &doc.blocks {
        let Block::Paragraph(p) = b else { continue };
        if !p.bookmark.is_empty() {
            out.push(format!("bookmark {}", p.bookmark));
        }
        for i in &p.inlines {
            if let Inline::Text(r) = i {
                let change = |c: &Option<Change>| c.as_ref().map_or(String::new(), |c| format!("{}@{}", c.author, &c.date[..16]));
                out.push(format!("{}|{}|{}|{}|{}", r.text, r.marks.link, name(&r.marks.comment), change(&r.marks.ins), change(&r.marks.del)));
            }
        }
    }
    for c in &doc.comments {
        out.push(format!("{}|{}|{}|{}|{}", c.author, c.date, c.text, c.done, c.sign));
        out.extend(c.replies.iter().map(|r| format!("  {}|{}|{}", r.author, r.date, r.text)));
    }
    out
}

#[test]
fn everything_over_the_text_is_kept() {
    let doc = sample();
    for format in ["hwpx", "hwp"] {
        let bytes = export(&doc, format).unwrap();
        let back = import(&bytes, format).unwrap();
        assert_eq!(told(&back), told(&doc), "{format}");
        // And once more from what was read.
        let again = import(&export(&back, format).unwrap(), format).unwrap();
        assert_eq!(told(&again), told(&doc), "{format} twice");
    }
}

#[test]
fn comments_in_cells_and_notes_are_kept() {
    let mut doc = sample();
    let mut cell = Cell::default();
    cell.blocks = vec![Block::Paragraph(Paragraph { style: "p".into(), inlines: vec![run("in a cell", |m| m.comment = "c4".into())], ..Default::default() })];
    doc.blocks.push(Block::Table(Table { rows: vec![Row { cells: vec![cell], ..Default::default() }], ..Default::default() }));
    doc.comments.push(Comment { id: "c4".into(), author: "Choi".into(), text: "in the table".into(), ..Default::default() });
    for format in ["hwpx", "hwp"] {
        let back = import(&export(&doc, format).unwrap(), format).unwrap();
        assert_eq!(back.comments.len(), 4, "{format}");
        assert_eq!(back.comments[3].text, "in the table", "{format}");
        let json = serde_json::to_string(&back.blocks).unwrap();
        assert!(json.contains(&format!("\"comment\":\"{}\"", back.comments[3].id)), "{format}: {json}");
    }
}

/// The dates of the older formats have no seconds, and a .doc cannot say that a thread is resolved.
#[test]
fn threads_and_dates_are_kept_in_rtf_and_doc() {
    let mut doc = sample();
    if let Block::Paragraph(p) = &mut doc.blocks[0] {
        p.bookmark.clear();
    }
    for format in ["rtf", "doc"] {
        let back = import(&export(&doc, format).unwrap(), format).unwrap();
        let mut want = told(&doc);
        for w in &mut want {
            *w = w.replace("08:15:30", "08:15:00");
            if format == "doc" {
                *w = w.replace("|true|", "|false|");
            }
        }
        assert_eq!(told(&back), want, "{format}");
    }
}
