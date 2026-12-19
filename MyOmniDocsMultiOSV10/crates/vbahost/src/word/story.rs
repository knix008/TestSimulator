//! A document's text by character positions, as macros count it: every character, picture, note and
//! field is one, a paragraph's end is one, a cell ends with its last paragraph's end and a table's
//! row has one more. Editing keeps the marks and paragraph settings of what is around.

use docscore::model::{Block, Inline, Marks, Paragraph, Table, TextRun};
use std::rc::Rc;

/// The end of a cell or row.
pub const CELL: char = '\u{7}';
pub const PAGE: char = '\u{c}';
pub const COLUMN: char = '\u{e}';
pub const PICTURE: char = '\u{1}';
pub const NOTE: char = '\u{2}';
pub const FIELD: char = '\u{13}';
pub const DRAWING: char = '\u{fffc}';

/// From a container to a block in it: block, row, cell, block…
pub type Path = Rc<[u32]>;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum LeafKind {
    Para,
    /// A page, column or section break, a rule or a table of contents.
    Other,
    RowEnd,
}

#[derive(Clone, Debug)]
pub struct Leaf {
    pub start: usize,
    pub len: usize,
    pub path: Path,
    pub kind: LeafKind,
}

impl Leaf {
    pub fn end(&self) -> usize {
        self.start + self.len
    }
}

#[derive(Default, Debug)]
pub struct Index {
    pub leaves: Vec<Leaf>,
    /// The paragraphs among the leaves.
    pub paras: Vec<u32>,
    pub text: Vec<char>,
}

impl Index {
    pub fn new(blocks: &[Block]) -> Index {
        let mut ix = Index::default();
        ix.walk(blocks, &mut Vec::new(), false);
        ix
    }

    fn walk(&mut self, blocks: &[Block], path: &mut Vec<u32>, cell: bool) {
        for (i, b) in blocks.iter().enumerate() {
            path.push(i as u32);
            let start = self.text.len();
            match b {
                Block::Paragraph(p) => {
                    p.inlines.iter().for_each(|x| push_chars(x, &mut self.text));
                    self.text.push(if cell && i + 1 == blocks.len() { CELL } else { '\r' });
                    self.paras.push(self.leaves.len() as u32);
                    self.leaves.push(Leaf { start, len: self.text.len() - start, path: path.as_slice().into(), kind: LeafKind::Para });
                }
                Block::Table(t) => {
                    for (r, row) in t.rows.iter().enumerate() {
                        path.push(r as u32);
                        for (c, cell) in row.cells.iter().enumerate() {
                            path.push(c as u32);
                            self.walk(&cell.blocks, path, true);
                            path.pop();
                        }
                        self.leaves.push(Leaf { start: self.text.len(), len: 1, path: path.as_slice().into(), kind: LeafKind::RowEnd });
                        self.text.push(CELL);
                        path.pop();
                    }
                }
                other => {
                    self.text.push(match other {
                        Block::PageBreak | Block::SectionBreak { .. } => PAGE,
                        Block::ColumnBreak => COLUMN,
                        _ => '\r',
                    });
                    self.leaves.push(Leaf { start, len: 1, path: path.as_slice().into(), kind: LeafKind::Other });
                }
            }
            path.pop();
        }
    }

    pub fn len(&self) -> usize {
        self.text.len()
    }
    /// The leaf a position is in (the last one at the very end).
    pub fn leaf(&self, at: usize) -> usize {
        self.leaves.partition_point(|l| l.end() <= at).min(self.leaves.len().saturating_sub(1))
    }
    /// The paragraphs a stretch touches, as places in `paras`.
    pub fn paras_in(&self, a: usize, b: usize) -> std::ops::Range<usize> {
        let first = self.paras.partition_point(|&i| self.leaves[i as usize].end() <= a).min(self.paras.len().saturating_sub(1));
        let last = if b > a { b - 1 } else { a };
        let end = self.paras.partition_point(|&i| self.leaves[i as usize].start <= last);
        first..end.max(first + 1).min(self.paras.len())
    }
    pub fn para(&self, i: usize) -> &Leaf {
        &self.leaves[self.paras[i] as usize]
    }
    /// After an edit inside one paragraph: the text from `a` to `b` became `new`.
    pub fn patch(&mut self, leaf: usize, a: usize, b: usize, new: &[char]) {
        self.text.splice(a..b, new.iter().copied());
        let grow = new.len() as isize - (b - a) as isize;
        let l = &mut self.leaves[leaf];
        l.len = (l.len as isize + grow) as usize;
        for l in &mut self.leaves[leaf + 1..] {
            l.start = (l.start as isize + grow) as usize;
        }
    }
}

// ───────────────────────── inlines

pub fn is_mark_field(field: &str) -> bool {
    field.starts_with("bm:") || field.starts_with("bme:")
}

fn push_chars(x: &Inline, out: &mut Vec<char>) {
    match x {
        Inline::Text(r) => out.extend(r.text.chars()),
        Inline::Tab => out.push('\t'),
        Inline::Break => out.push('\u{b}'),
        Inline::Image(_) => out.push(PICTURE),
        Inline::Note { .. } => out.push(NOTE),
        Inline::Field { field } if is_mark_field(field) => {}
        Inline::Field { .. } => out.push(FIELD),
        Inline::Equation { .. } | Inline::Shape(_) => out.push(DRAWING),
    }
}

pub fn inline_len(x: &Inline) -> usize {
    match x {
        Inline::Text(r) => r.text.chars().count(),
        Inline::Field { field } if is_mark_field(field) => 0,
        _ => 1,
    }
}

/// Cuts a paragraph's content at a position; gives the index of what starts there.
pub fn cut(list: &mut Vec<Inline>, at: usize) -> usize {
    let mut left = at;
    for i in 0..list.len() {
        if left == 0 {
            return i;
        }
        let n = inline_len(&list[i]);
        if left < n {
            if let Inline::Text(r) = &mut list[i] {
                let byte = r.text.char_indices().nth(left).map_or(r.text.len(), |(b, _)| b);
                let tail = r.text.split_off(byte);
                let marks = r.marks.clone();
                list.insert(i + 1, Inline::Text(TextRun { text: tail, marks }));
            }
            return i + 1;
        }
        left -= n;
    }
    list.len()
}

/// Joins neighbours that look the same; empty runs go, unless nothing else is there.
pub fn tidy(list: &mut Vec<Inline>) {
    let only = list.iter().all(|x| matches!(x, Inline::Text(r) if r.text.is_empty()));
    if only {
        if list.len() > 1 {
            list.drain(..list.len() - 1);
        }
        return;
    }
    let mut i = 0;
    while i < list.len() {
        if matches!(&list[i], Inline::Text(r) if r.text.is_empty()) {
            list.remove(i);
            continue;
        }
        if i > 0 {
            let (a, b) = list.split_at_mut(i);
            if let (Inline::Text(a), Inline::Text(b)) = (&mut a[i - 1], &b[0]) {
                if a.marks == b.marks {
                    a.text.push_str(&b.text);
                    list.remove(i);
                    continue;
                }
            }
        }
        i += 1;
    }
}

/// Text as a paragraph's content.
pub fn to_inlines(text: &[char], marks: &Marks) -> Vec<Inline> {
    let mut out = Vec::new();
    let mut run = String::new();
    let flush = |run: &mut String, out: &mut Vec<Inline>| {
        if !run.is_empty() {
            out.push(Inline::Text(TextRun { text: std::mem::take(run), marks: marks.clone() }));
        }
    };
    for c in text {
        match c {
            '\t' | '\u{b}' => {
                flush(&mut run, &mut out);
                out.push(if *c == '\t' { Inline::Tab } else { Inline::Break });
            }
            '\u{0}'..='\u{8}' | '\u{f}'..='\u{1d}' => {}
            '\u{1e}' => run.push('\u{2011}'),
            '\u{1f}' => run.push('\u{ad}'),
            c => run.push(*c),
        }
    }
    flush(&mut run, &mut out);
    out
}

/// What new text looks like at a place: an empty run left there for it, or what is before or after.
pub fn marks_at(list: &[Inline], at: usize) -> Marks {
    let mut pos = 0;
    let mut before: Option<&Marks> = None;
    let mut after: Option<&Marks> = None;
    for x in list {
        let n = inline_len(x);
        if let Inline::Text(r) = x {
            if n == 0 && pos == at {
                return r.marks.clone();
            }
            if pos < at && n > 0 {
                before = Some(&r.marks);
            } else if pos >= at && after.is_none() {
                after = Some(&r.marks);
            }
        }
        pos += n;
    }
    let same_link = matches!((before, after), (Some(a), Some(b)) if a.link == b.link && !a.link.is_empty());
    let same_control = matches!((before, after), (Some(a), Some(b)) if a.control == b.control);
    let same_comment = matches!((before, after), (Some(a), Some(b)) if a.comment == b.comment);
    let mut m = before.or(after).cloned().unwrap_or_default();
    if !same_link {
        m.link.clear();
    }
    if !same_control {
        m.control = None;
    }
    if !same_comment {
        m.comment.clear();
    }
    m.ins = None;
    m.del = None;
    m.ruby.clear();
    m
}

// ───────────────────────── blocks

pub fn block_len(b: &Block) -> usize {
    match b {
        Block::Paragraph(p) => p.inlines.iter().map(inline_len).sum::<usize>() + 1,
        Block::Table(t) => table_len(t),
        _ => 1,
    }
}
pub fn table_len(t: &Table) -> usize {
    t.rows.iter().map(|r| r.cells.iter().map(|c| list_len(&c.blocks)).sum::<usize>() + 1).sum()
}
pub fn list_len(blocks: &[Block]) -> usize {
    blocks.iter().map(block_len).sum()
}

/// Every container ends with a paragraph, as positions need it.
pub fn complete(blocks: &mut Vec<Block>) {
    for b in blocks.iter_mut() {
        if let Block::Table(t) = b {
            t.rows.iter_mut().flat_map(|r| r.cells.iter_mut()).for_each(|c| complete(&mut c.blocks));
        }
    }
    if !matches!(blocks.last(), Some(Block::Paragraph(_))) {
        blocks.push(Block::Paragraph(Paragraph { style: "p".into(), ..Default::default() }));
    }
}

pub fn block<'a>(blocks: &'a [Block], path: &[u32]) -> Option<&'a Block> {
    let b = blocks.get(*path.first()? as usize)?;
    match (b, path.len()) {
        (_, 1 | 2) => Some(b),
        (Block::Table(t), _) => block(&t.rows.get(path[1] as usize)?.cells.get(path[2] as usize)?.blocks, &path[3..]),
        _ => None,
    }
}
pub fn block_mut<'a>(blocks: &'a mut [Block], path: &[u32]) -> Option<&'a mut Block> {
    let (list, i) = holder(blocks, path)?;
    list.get_mut(i)
}
fn holder<'a>(blocks: &'a mut [Block], path: &[u32]) -> Option<(&'a mut [Block], usize)> {
    if path.len() <= 2 {
        return Some((blocks, *path.first()? as usize));
    }
    match blocks.get_mut(path[0] as usize)? {
        Block::Table(t) => holder(&mut t.rows.get_mut(path[1] as usize)?.cells.get_mut(path[2] as usize)?.blocks, &path[3..]),
        _ => None,
    }
}
/// The list a block is in and its place there.
pub fn container<'a>(blocks: &'a mut Vec<Block>, path: &[u32]) -> Option<(&'a mut Vec<Block>, usize)> {
    if path.len() <= 2 {
        return Some((blocks, *path.first()? as usize));
    }
    match blocks.get_mut(path[0] as usize)? {
        Block::Table(t) => container(&mut t.rows.get_mut(path[1] as usize)?.cells.get_mut(path[2] as usize)?.blocks, &path[3..]),
        _ => None,
    }
}

pub fn para<'a>(blocks: &'a [Block], path: &[u32]) -> Option<&'a Paragraph> {
    match block(blocks, path)? {
        Block::Paragraph(p) => Some(p),
        _ => None,
    }
}
pub fn para_mut<'a>(blocks: &'a mut [Block], path: &[u32]) -> Option<&'a mut Paragraph> {
    match block_mut(blocks, path)? {
        Block::Paragraph(p) => Some(p),
        _ => None,
    }
}

/// Deletes a stretch. A container's last paragraph end stays, as do the cells of a table the
/// stretch does not hold whole. `gone`: what went, (from, how many) in the old positions.
pub fn delete(blocks: &mut Vec<Block>, base: usize, a: usize, b: usize, gone: &mut Vec<(usize, usize)>) {
    let last = blocks.len().saturating_sub(1);
    let mut kept: Vec<Block> = Vec::with_capacity(blocks.len());
    // A paragraph whose end went: the next paragraph goes on in it.
    let mut open = false;
    let mut at = base;
    for (i, mut blk) in std::mem::take(blocks).into_iter().enumerate() {
        let s = at;
        let e = s + block_len(&blk);
        at = e;
        if open {
            open = false;
            match (&mut blk, kept.last_mut()) {
                (Block::Paragraph(p), Some(Block::Paragraph(to))) if b < e || i == last => {
                    let skip = b.saturating_sub(s).min(e - 1 - s);
                    if skip > 0 {
                        gone.push((s, skip));
                    }
                    let n = cut(&mut p.inlines, skip);
                    to.inlines.extend(p.inlines.drain(n..));
                    tidy(&mut to.inlines);
                    continue;
                }
                (Block::Paragraph(_), _) => {
                    // It goes whole; the one after it may go on.
                    gone.push((s, e - s));
                    open = true;
                    continue;
                }
                (_, _) if b >= e => {
                    gone.push((s, e - s));
                    open = true;
                    continue;
                }
                _ => {
                    // A table cannot go on in a paragraph: the paragraph's end stays.
                    if let Some(g) = gone.iter_mut().rev().find(|g| g.0 + g.1 == s) {
                        g.1 -= 1;
                    }
                }
            }
        }
        if e <= a || s >= b {
            kept.push(blk);
            continue;
        }
        let (x, y) = (a.max(s), b.min(e));
        match &mut blk {
            Block::Paragraph(p) => {
                let whole_end = y == e && i != last;
                if whole_end && x == s {
                    gone.push((s, e - s));
                    continue;
                }
                let y = if y == e { e - 1 } else { y };
                let z = cut(&mut p.inlines, y - s);
                let before = p.inlines.len();
                let f = cut(&mut p.inlines, x - s);
                let z = z + (p.inlines.len() - before);
                let marks = p.inlines[f..z.max(f)].iter().find_map(|x| if let Inline::Text(r) = x { Some(r.marks.clone()) } else { None });
                p.inlines.drain(f..z.max(f));
                if p.inlines.is_empty() {
                    // The place keeps its look for what is typed next.
                    if let Some(m) = marks {
                        p.inlines.push(Inline::Text(TextRun { text: String::new(), marks: m }));
                    }
                }
                tidy(&mut p.inlines);
                let n = y - x + usize::from(whole_end);
                if n > 0 {
                    gone.push((x, n));
                }
                open = whole_end;
            }
            Block::Table(t) => {
                if a <= s && b >= e && (a, b) != (s, e) {
                    gone.push((s, e - s));
                    continue;
                }
                let mut at = s;
                for row in &mut t.rows {
                    for cell in &mut row.cells {
                        let n = list_len(&cell.blocks);
                        if at < b && at + n > a {
                            delete(&mut cell.blocks, at, a, b, gone);
                        }
                        at += n;
                    }
                    at += 1;
                }
            }
            _ => {
                gone.push((s, e - s));
                continue;
            }
        }
        kept.push(blk);
    }
    *blocks = kept;
}

/// Puts text into a container's paragraph `i` at `at`; gives how many positions it took.
pub fn insert(blocks: &mut Vec<Block>, i: usize, at: usize, text: &[char], marks: &Marks) -> usize {
    let Some(Block::Paragraph(p)) = blocks.get_mut(i) else {
        // Before a break or table: a paragraph of its own.
        let mut list = vec![Block::Paragraph(Paragraph { style: "p".into(), ..Default::default() })];
        insert(&mut list, 0, 0, text, marks);
        let n = list_len(&list);
        blocks.splice(i..i, list);
        return n;
    };
    let before = p.inlines.iter().map(inline_len).sum::<usize>() + 1;
    let n = cut(&mut p.inlines, at);
    let tail: Vec<Inline> = p.inlines.split_off(n);
    let shape = Paragraph { inlines: Vec::new(), bookmark: String::new(), drop_cap: 0, page_break_before: false, ..p.clone() };
    let mut out: Vec<Block> = Vec::new();
    let mut now = Paragraph { inlines: std::mem::take(&mut p.inlines), ..p.clone() };
    let empty = || Inline::Text(TextRun { text: String::new(), marks: marks.clone() });
    let close = |now: &mut Paragraph, out: &mut Vec<Block>| {
        if now.inlines.is_empty() {
            now.inlines.push(empty());
        }
        tidy(&mut now.inlines);
        out.push(Block::Paragraph(std::mem::replace(now, shape.clone())));
    };
    let mut from = 0;
    for (k, c) in text.iter().enumerate() {
        if !matches!(c, '\r' | &PAGE | &COLUMN) {
            continue;
        }
        now.inlines.extend(to_inlines(&text[from..k], marks));
        from = k + 1;
        if *c == '\r' {
            close(&mut now, &mut out);
        } else {
            if now.inlines.iter().any(|x| inline_len(x) > 0) {
                close(&mut now, &mut out);
            }
            out.push(if *c == PAGE { Block::PageBreak } else { Block::ColumnBreak });
        }
    }
    now.inlines.extend(to_inlines(&text[from..], marks));
    now.inlines.extend(tail);
    close(&mut now, &mut out);
    let grown = list_len(&out) - before;
    blocks.splice(i..=i, out);
    grown
}

/// A copy of a stretch, and whether its last paragraph came with its end.
pub fn extract(blocks: &[Block], base: usize, a: usize, b: usize) -> (Vec<Block>, bool) {
    let mut out = Vec::new();
    let mut whole = true;
    let mut at = base;
    for blk in blocks {
        let (s, e) = (at, at + block_len(blk));
        at = e;
        if e <= a || s >= b {
            continue;
        }
        match blk {
            Block::Paragraph(p) => {
                let mut p = p.clone();
                let y = b.min(e - 1);
                let n = cut(&mut p.inlines, y - s);
                p.inlines.truncate(n);
                let f = cut(&mut p.inlines, a.max(s) - s);
                p.inlines.drain(..f);
                whole = b >= e;
                out.push(Block::Paragraph(p));
            }
            Block::Table(t) if a <= s && b >= e => {
                whole = true;
                out.push(Block::Table(t.clone()));
            }
            Block::Table(t) => {
                let mut at = s;
                let mut part = Table { rows: Vec::new(), ..t.clone() };
                for row in &t.rows {
                    let start = at;
                    for cell in &row.cells {
                        let n = list_len(&cell.blocks);
                        if a >= at && b <= at + n {
                            return extract(&cell.blocks, at, a, b);
                        }
                        at += n;
                    }
                    at += 1;
                    if start < b && at > a {
                        part.rows.push(row.clone());
                    }
                }
                whole = true;
                out.push(Block::Table(part));
            }
            other => {
                whole = true;
                out.push(other.clone());
            }
        }
    }
    (out, whole)
}

/// Puts copied blocks at a place in a paragraph; gives how many positions they took.
pub fn insert_blocks(blocks: &mut Vec<Block>, i: usize, at: usize, mut list: Vec<Block>, whole: bool) -> usize {
    let before = list_len(blocks);
    if !matches!(blocks.get(i), Some(Block::Paragraph(_))) {
        blocks.splice(i..i, list);
        return list_len(blocks) - before;
    }
    let Some(Block::Paragraph(p)) = blocks.get_mut(i) else { return 0 };
    if let (1, false, Some(Block::Paragraph(q))) = (list.len(), whole, list.first_mut()) {
        let n = cut(&mut p.inlines, at);
        let add = std::mem::take(&mut q.inlines);
        p.inlines.splice(n..n, add);
        tidy(&mut p.inlines);
        return list_len(blocks) - before;
    }
    let n = cut(&mut p.inlines, at);
    let mut tail = Paragraph { inlines: p.inlines.split_off(n), bookmark: String::new(), ..p.clone() };
    let mut head = std::mem::take(&mut p.inlines);
    if !whole {
        if let Some(Block::Paragraph(q)) = list.last_mut() {
            let mut own = std::mem::take(&mut q.inlines);
            own.append(&mut tail.inlines);
            tail.inlines = own;
            list.pop();
        }
    }
    if head.iter().any(|x| inline_len(x) > 0) {
        match list.first_mut() {
            Some(Block::Paragraph(q)) => {
                head.append(&mut q.inlines);
                q.inlines = head;
                tidy(&mut q.inlines);
            }
            _ => {
                let q = Paragraph { inlines: head, ..tail.clone() };
                list.insert(0, Block::Paragraph(q));
            }
        }
    }
    tidy(&mut tail.inlines);
    list.push(Block::Paragraph(tail));
    blocks.splice(i..=i, list);
    list_len(blocks) - before
}

/// Changes the look of the text between two places of a paragraph.
pub fn format(p: &mut Paragraph, a: usize, b: usize, f: &mut dyn FnMut(&mut Marks)) {
    if a >= b {
        // Nothing there yet: what is typed here next looks so.
        let mut m = marks_at(&p.inlines, a);
        f(&mut m);
        let i = cut(&mut p.inlines, a);
        if let Some(Inline::Text(r)) = p.inlines.get_mut(i).filter(|x| matches!(x, Inline::Text(r) if r.text.is_empty())) {
            r.marks = m;
        } else {
            p.inlines.insert(i, Inline::Text(TextRun { text: String::new(), marks: m }));
        }
        return;
    }
    let z = cut(&mut p.inlines, b);
    let n = p.inlines.len();
    let s = cut(&mut p.inlines, a);
    let z = z + (p.inlines.len() - n);
    for x in &mut p.inlines[s..z.max(s)] {
        if let Inline::Text(r) = x {
            f(&mut r.marks);
        }
    }
    tidy(&mut p.inlines);
}

/// The marks of the text between two places (at one place: of what would be typed there).
pub fn marks_in(p: &Paragraph, a: usize, b: usize, out: &mut Vec<Marks>) {
    if a >= b {
        out.push(marks_at(&p.inlines, a));
        return;
    }
    let mut pos = 0;
    let mut any = false;
    for x in &p.inlines {
        let n = inline_len(x);
        if let Inline::Text(r) = x {
            if pos < b && pos + n > a {
                out.push(r.marks.clone());
                any = true;
            }
        }
        pos += n;
    }
    if !any && pos == 0 {
        out.push(marks_at(&p.inlines, 0));
    }
}

// ───────────────────────── bookmarks inside paragraphs

/// The user's selection travels with the document as a bookmark of this name.
pub const SELECTION: &str = "_macro_selection";

/// Takes the bookmark fields out; gives (name, from, to) by position.
pub fn take_marks(blocks: &mut [Block]) -> Vec<(String, usize, usize)> {
    fn walk(blocks: &mut [Block], at: &mut usize, starts: &mut Vec<(String, usize)>, out: &mut Vec<(String, usize, usize)>) {
        for b in blocks {
            match b {
                Block::Paragraph(p) => {
                    let start = *at;
                    p.inlines.retain(|x| {
                        if let Inline::Field { field } = x {
                            if let Some(n) = field.strip_prefix("bm:") {
                                starts.push((n.to_string(), *at));
                                return false;
                            }
                            if let Some(n) = field.strip_prefix("bme:") {
                                if let Some(i) = starts.iter().position(|s| s.0 == n) {
                                    let s = starts.remove(i);
                                    out.push((s.0, s.1, *at));
                                }
                                return false;
                            }
                        }
                        *at += inline_len(x);
                        true
                    });
                    if !p.bookmark.is_empty() {
                        out.push((std::mem::take(&mut p.bookmark), start, *at));
                    }
                    *at += 1;
                }
                Block::Table(t) => {
                    for r in &mut t.rows {
                        for c in &mut r.cells {
                            walk(&mut c.blocks, at, starts, out);
                        }
                        *at += 1;
                    }
                }
                _ => *at += 1,
            }
        }
    }
    let (mut starts, mut out) = (Vec::new(), Vec::new());
    walk(blocks, &mut 0, &mut starts, &mut out);
    out.extend(starts.into_iter().map(|(n, s)| (n, s, s)));
    out
}

/// Puts the bookmarks back: one that holds a paragraph's whole text belongs to the paragraph.
pub fn put_marks(blocks: &mut [Block], marks: &[(String, usize, usize)]) {
    let ix = Index::new(blocks);
    let mut points: Vec<(usize, bool, String)> = Vec::new();
    for (name, a, b) in marks {
        let l = &ix.leaves[ix.leaf(*a)];
        if !name.starts_with("_macro_") && l.kind == LeafKind::Para && *a == l.start && (*b == l.end() - 1 || *b == l.end()) {
            if let Some(p) = para_mut(blocks, &l.path).filter(|p| p.bookmark.is_empty()) {
                p.bookmark = name.clone();
                continue;
            }
        }
        points.push((*a, false, name.clone()));
        points.push((*b, true, name.clone()));
    }
    // From the end, so that the places before stay; at one place ends come before starts.
    points.sort_by(|x, y| x.0.cmp(&y.0).then(y.1.cmp(&x.1)));
    let empty: Vec<String> = marks.iter().filter(|m| m.1 == m.2).map(|m| m.0.clone()).collect();
    for (at, end, name) in points.into_iter().rev() {
        let mut k = ix.leaf(at);
        let mut place = at;
        if ix.leaves[k].kind != LeafKind::Para {
            // Beside a table or break: the paragraph before it, or after.
            match ix.leaves[..k].iter().rposition(|l| l.kind == LeafKind::Para) {
                Some(i) => (k, place) = (i, ix.leaves[i].end() - 1),
                None => continue,
            }
        }
        let l = &ix.leaves[k];
        let Some(p) = para_mut(blocks, &l.path) else { continue };
        let i = cut(&mut p.inlines, place - l.start);
        let field = if end { format!("bme:{name}") } else { format!("bm:{name}") };
        // The start of an empty bookmark goes before its end, which is there already.
        let i = if !end && empty.contains(&name) { p.inlines.iter().position(|x| matches!(x, Inline::Field { field } if *field == format!("bme:{name}"))).unwrap_or(i) } else { i };
        p.inlines.insert(i, Inline::Field { field });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(t: &str) -> Vec<Block> {
        t.split('\r').map(|x| Block::para("p", x)).collect()
    }
    fn text(b: &[Block]) -> String {
        Index::new(b).text.into_iter().collect()
    }
    fn table() -> Block {
        let cell = |t: &str| docscore::model::Cell { blocks: vec![Block::para("p", t)], ..Default::default() };
        Block::Table(Table { rows: vec![docscore::model::Row { cells: vec![cell("a"), cell("bb")], height: 0.0 }, docscore::model::Row { cells: vec![cell("c"), cell("d")], height: 0.0 }], ..Default::default() })
    }

    #[test]
    fn deleting() {
        let mut b = doc("Hello\rWorld\rEnd");
        let mut g = Vec::new();
        delete(&mut b, 0, 3, 8, &mut g);
        assert_eq!((text(&b), g.iter().map(|x| x.1).sum::<usize>()), ("Helrld\rEnd\r".into(), 5));
        delete(&mut b, 0, 0, 7, &mut g);
        assert_eq!(text(&b), "End\r");
        delete(&mut b, 0, 0, 4, &mut g);
        assert_eq!(text(&b), "\r");
        let mut b = vec![Block::para("p", "x"), table(), Block::para("p", "y")];
        assert_eq!(text(&b), "x\ra\u{7}bb\u{7}\u{7}c\u{7}d\u{7}\u{7}y\r");
        let mut g = Vec::new();
        delete(&mut b, 0, 3, 6, &mut g);
        assert_eq!((text(&b), g.clone()), ("x\ra\u{7}\u{7}\u{7}c\u{7}d\u{7}\u{7}y\r".into(), vec![(4, 2)]));
        let mut g = Vec::new();
        delete(&mut b, 0, 1, 11, &mut g);
        assert_eq!(text(&b), "xy\r");
        // The end of a paragraph before a table stays.
        let mut b = vec![Block::para("p", "xx"), table(), Block::para("p", "y")];
        let mut g = Vec::new();
        delete(&mut b, 0, 1, 3, &mut g);
        assert_eq!((text(&b).chars().take(3).collect::<String>(), g), ("x\ra".into(), vec![(1, 1)]));
    }

    #[test]
    fn inserting() {
        let mut b = doc("Hello");
        assert_eq!(insert(&mut b, 0, 2, &"A\rB".chars().collect::<Vec<_>>(), &Marks::default()), 3);
        assert_eq!(text(&b), "HeA\rBllo\r");
        assert_eq!(insert(&mut b, 1, 1, &[PAGE], &Marks::default()), 2);
        assert_eq!(text(&b), "HeA\rB\r\u{c}llo\r");
        let (copy, whole) = extract(&b, 0, 1, 5);
        assert_eq!((text(&copy), whole), ("eA\rB\r".into(), false));
        assert_eq!(insert_blocks(&mut b, 3, 3, copy, whole), 4);
        assert_eq!(text(&b), "HeA\rB\r\u{c}lloeA\rB\r");
    }

    #[test]
    fn bookmarks_go_and_come_back() {
        let mut b = doc("Dear Kim, hello\rWhole");
        put_marks(&mut b, &[("who".into(), 5, 8), ("all".into(), 16, 21), ("here".into(), 3, 3)]);
        assert!(matches!(&b[1], Block::Paragraph(p) if p.bookmark == "all"));
        let mut m = take_marks(&mut b);
        m.sort();
        assert_eq!(m, vec![("all".into(), 16, 21), ("here".into(), 3, 3), ("who".into(), 5, 8)]);
        assert_eq!(text(&b), "Dear Kim, hello\rWhole\r");
    }
}
