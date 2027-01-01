//! Compare and combine: two versions of a document become one with the differences as tracked
//! changes (insertions and deletions by the reviser), paragraph by paragraph and, inside a paragraph
//! that changed, word by word.

use crate::model::*;

/// The revised document with what differs from the original marked: deleted text (from the original)
/// as deletions and new text as insertions, by `author` at `date`.
pub fn compare(original: &Document, revised: &Document, author: &str, date: &str) -> Document {
    let change = Change { author: author.to_string(), date: date.to_string(), ..Default::default() };
    let mut out = revised.clone();
    out.blocks = diff_blocks(&original.blocks, &revised.blocks, &change, false);
    // Notes that only the original had stay with their deleted references.
    for note in &original.footnotes {
        if !out.footnotes.iter().any(|n| n.id == note.id) {
            out.footnotes.push(note.clone());
        }
    }
    out
}

/// Combines a reviser's copy into a document that may already have tracked changes: what is the same
/// keeps the first document's paragraphs (and their changes), what differs is marked as `author`'s.
pub fn combine(original: &Document, revised: &Document, author: &str, date: &str) -> Document {
    let change = Change { author: author.to_string(), date: date.to_string(), ..Default::default() };
    let mut out = original.clone();
    out.blocks = diff_blocks(&original.blocks, &revised.blocks, &change, true);
    for comment in &revised.comments {
        if !out.comments.iter().any(|c| c.id == comment.id) {
            out.comments.push(comment.clone());
        }
    }
    out
}

/// How a block compares: its text (tables cell by cell) and kind.
fn key(block: &Block) -> String {
    match block {
        Block::Paragraph(p) => format!("p:{}:{}", p.style, p.plain()),
        Block::Table(t) => {
            let mut out = String::from("t:");
            for row in &t.rows {
                for cell in &row.cells {
                    for b in &cell.blocks {
                        out.push_str(&key(b));
                        out.push('\u{1f}');
                    }
                    out.push('\u{1e}');
                }
                out.push('\u{1d}');
            }
            out
        }
        other => format!("{other:?}"),
    }
}

/// The longest common subsequence of two lists: the pairs of indices that match.
fn lcs<T: PartialEq>(a: &[T], b: &[T]) -> Vec<(usize, usize)> {
    let (n, m) = (a.len(), b.len());
    // Common start and end first (the usual case), the middle by the table.
    let mut start = 0;
    while start < n && start < m && a[start] == b[start] {
        start += 1;
    }
    let mut end = 0;
    while end < n - start && end < m - start && a[n - 1 - end] == b[m - 1 - end] {
        end += 1;
    }
    let (a_mid, b_mid) = (&a[start..n - end], &b[start..m - end]);
    let mut pairs: Vec<(usize, usize)> = (0..start).map(|i| (i, i)).collect();
    let (rn, rm) = (a_mid.len(), b_mid.len());
    if rn > 0 && rm > 0 {
        if rn.saturating_mul(rm) > 25_000_000 {
            // Too big for the table: match greedily in order.
            let mut j = 0;
            for (i, x) in a_mid.iter().enumerate() {
                if let Some(k) = b_mid[j..].iter().position(|y| y == x) {
                    pairs.push((start + i, start + j + k));
                    j += k + 1;
                }
            }
        } else {
            let mut table = vec![0u32; (rn + 1) * (rm + 1)];
            let at = |i: usize, j: usize| i * (rm + 1) + j;
            for i in (0..rn).rev() {
                for j in (0..rm).rev() {
                    table[at(i, j)] = if a_mid[i] == b_mid[j] { table[at(i + 1, j + 1)] + 1 } else { table[at(i + 1, j)].max(table[at(i, j + 1)]) };
                }
            }
            let (mut i, mut j) = (0, 0);
            while i < rn && j < rm {
                if a_mid[i] == b_mid[j] {
                    pairs.push((start + i, start + j));
                    i += 1;
                    j += 1;
                } else if table[at(i + 1, j)] >= table[at(i, j + 1)] {
                    i += 1;
                } else {
                    j += 1;
                }
            }
        }
    }
    pairs.extend((0..end).map(|k| (n - end + k, m - end + k)));
    pairs
}

fn diff_blocks(a: &[Block], b: &[Block], change: &Change, keep_first: bool) -> Vec<Block> {
    let ka: Vec<String> = a.iter().map(key).collect();
    let kb: Vec<String> = b.iter().map(key).collect();
    let pairs = lcs(&ka, &kb);
    let mut out = Vec::new();
    let (mut i, mut j) = (0, 0);
    let emit_gap = |out: &mut Vec<Block>, a_gap: &[Block], b_gap: &[Block]| {
        // Changed blocks pair up in order; the rest are wholly deleted or inserted.
        let pairs = a_gap.len().min(b_gap.len());
        for k in 0..pairs {
            match (&a_gap[k], &b_gap[k]) {
                (Block::Paragraph(pa), Block::Paragraph(pb)) => out.push(Block::Paragraph(diff_paragraph(pa, pb, change))),
                (Block::Table(ta), Block::Table(tb)) if same_grid(ta, tb) => {
                    let mut t = tb.clone();
                    for (r, row) in t.rows.iter_mut().enumerate() {
                        for (c, cell) in row.cells.iter_mut().enumerate() {
                            cell.blocks = diff_blocks(&ta.rows[r].cells[c].blocks, &tb.rows[r].cells[c].blocks, change, keep_first);
                        }
                    }
                    out.push(Block::Table(t));
                }
                (x, y) => {
                    out.push(mark_block(x, change, false));
                    out.push(mark_block(y, change, true));
                }
            }
        }
        for x in &a_gap[pairs..] {
            out.push(mark_block(x, change, false));
        }
        for y in &b_gap[pairs..] {
            out.push(mark_block(y, change, true));
        }
    };
    for (pi, pj) in pairs {
        emit_gap(&mut out, &a[i..pi], &b[j..pj]);
        out.push(if keep_first { a[pi].clone() } else { b[pj].clone() });
        i = pi + 1;
        j = pj + 1;
    }
    emit_gap(&mut out, &a[i..], &b[j..]);
    out
}

fn same_grid(a: &Table, b: &Table) -> bool {
    a.rows.len() == b.rows.len() && a.rows.iter().zip(&b.rows).all(|(x, y)| x.cells.len() == y.cells.len())
}

/// A whole block as inserted (`ins`) or deleted. A deleted block that is not text goes.
fn mark_block(block: &Block, change: &Change, ins: bool) -> Block {
    match block {
        Block::Paragraph(p) => {
            let mut p = p.clone();
            for inline in &mut p.inlines {
                if let Inline::Text(run) = inline {
                    if ins {
                        run.marks.ins = Some(change.clone());
                    } else if run.marks.ins.is_none() {
                        run.marks.del = Some(change.clone());
                    }
                }
            }
            if !ins {
                p.inlines.retain(|i| matches!(i, Inline::Text(_) | Inline::Tab | Inline::Break));
            }
            Block::Paragraph(p)
        }
        Block::Table(t) => {
            let mut t = t.clone();
            for row in &mut t.rows {
                for cell in &mut row.cells {
                    cell.blocks = cell.blocks.iter().map(|b| mark_block(b, change, ins)).collect();
                }
            }
            Block::Table(t)
        }
        other if ins => other.clone(),
        _ => Block::Paragraph(Paragraph::default()),
    }
}

/// A token of a paragraph: a word, a run of spaces or punctuation, or an object (its debug form).
#[derive(Clone)]
struct Token {
    key: String,
    inline: Inline,
}

fn tokens(p: &Paragraph) -> Vec<Token> {
    let mut out = Vec::new();
    for inline in &p.inlines {
        match inline {
            Inline::Text(run) if run.marks.del.is_some() => {}
            Inline::Text(run) => {
                let mut word = String::new();
                let flush = |word: &mut String, out: &mut Vec<Token>| {
                    if !word.is_empty() {
                        out.push(Token { key: word.clone(), inline: Inline::Text(TextRun { text: std::mem::take(word), marks: run.marks.clone() }) });
                    }
                };
                for c in run.text.chars() {
                    if c.is_alphanumeric() {
                        word.push(c);
                    } else {
                        flush(&mut word, &mut out);
                        out.push(Token { key: c.to_string(), inline: Inline::Text(TextRun { text: c.to_string(), marks: run.marks.clone() }) });
                    }
                }
                flush(&mut word, &mut out);
            }
            other => out.push(Token { key: format!("\u{fffc}{other:?}"), inline: other.clone() }),
        }
    }
    out
}

fn diff_paragraph(a: &Paragraph, b: &Paragraph, change: &Change) -> Paragraph {
    let ta = tokens(a);
    let tb = tokens(b);
    let ka: Vec<&str> = ta.iter().map(|t| t.key.as_str()).collect();
    let kb: Vec<&str> = tb.iter().map(|t| t.key.as_str()).collect();
    let pairs = lcs(&ka, &kb);
    let mut out = b.clone();
    out.inlines.clear();
    let (mut i, mut j) = (0, 0);
    let push = |out: &mut Vec<Inline>, token: &Token, mark: Option<bool>| {
        let mut inline = token.inline.clone();
        if let Inline::Text(run) = &mut inline {
            match mark {
                Some(true) => run.marks.ins = Some(change.clone()),
                Some(false) => run.marks.del = Some(change.clone()),
                None => {}
            }
            crate::import::push_text(out, &run.text, &run.marks);
        } else if mark != Some(false) {
            out.push(inline);
        }
    };
    for (pi, pj) in pairs.into_iter().chain(std::iter::once((ta.len(), tb.len()))) {
        for t in &ta[i..pi] {
            push(&mut out.inlines, t, Some(false));
        }
        for t in &tb[j..pj] {
            push(&mut out.inlines, t, Some(true));
        }
        if pj < tb.len() {
            push(&mut out.inlines, &tb[pj], None);
        }
        i = pi + 1;
        j = pj + 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(paras: &[&str]) -> Document {
        let mut d = Document::new();
        d.blocks = paras.iter().map(|t| Block::para("p", t)).collect();
        d
    }

    fn marked(d: &Document, ins: bool) -> String {
        d.blocks
            .iter()
            .filter_map(|b| if let Block::Paragraph(p) = b { Some(p) } else { None })
            .flat_map(|p| p.inlines.iter())
            .filter_map(|i| if let Inline::Text(r) = i { Some(r) } else { None })
            .filter(|r| if ins { r.marks.ins.is_some() } else { r.marks.del.is_some() })
            .map(|r| r.text.clone())
            .collect::<Vec<_>>()
            .join("|")
    }

    #[test]
    fn marks_words_and_paragraphs() {
        let a = doc(&["The quick brown fox.", "Unchanged line.", "Removed paragraph."]);
        let b = doc(&["The slow brown fox jumps.", "Unchanged line.", "Added paragraph here."]);
        let c = compare(&a, &b, "Kim", "2026-12-18T00:00:00Z");
        assert_eq!(marked(&c, false), "quick|Removed");
        assert_eq!(marked(&c, true), "slow| jumps|Added| here");
        let Block::Paragraph(p) = &c.blocks[1] else { panic!() };
        assert!(p.inlines.iter().all(|i| matches!(i, Inline::Text(r) if r.marks.ins.is_none() && r.marks.del.is_none())));
        // The deleted and inserted words are by the reviser.
        let first = &c.blocks[0];
        assert!(format!("{first:?}").contains("Kim"));
    }

    #[test]
    fn combine_keeps_earlier_changes_and_inserts_paragraphs() {
        let mut a = doc(&["One.", "Two."]);
        if let Block::Paragraph(p) = &mut a.blocks[0] {
            if let Inline::Text(r) = &mut p.inlines[0] {
                r.marks.ins = Some(Change { author: "Lee".into(), date: String::new(), ..Default::default() });
            }
        }
        let b = doc(&["One.", "Two.", "Three."]);
        let c = combine(&a, &b, "Park", "");
        assert_eq!(c.blocks.len(), 3);
        assert!(format!("{:?}", c.blocks[0]).contains("Lee"));
        assert!(format!("{:?}", c.blocks[2]).contains("Park"));
    }
}
