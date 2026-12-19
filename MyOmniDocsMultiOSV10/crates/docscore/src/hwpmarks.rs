//! What stands over a stretch of text in the two Korean word processor formats (HWP 5.0 and HWPX):
//! links, comments ("memos") with their replies, proofreading signs, and tracked insertions and
//! deletions. Both formats have fields with a beginning and an end for the first three, and a list
//! of changes in their header for the last.
//!
//! A reply is a comment of its own over the same text; a separate list says which comment it answers.

use crate::model::*;
use std::collections::{HashMap, HashSet};

// ───────────────────────── times

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, doy - (153 * mp + 2) / 5 + 1)
}

/// The parts of "2026-12-19T10:20:30Z" (missing ones: the first of January, midnight).
pub fn date_parts(date: &str) -> Option<[u16; 6]> {
    let mut n = date.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty()).map(|p| p.parse::<u16>().unwrap_or(0));
    let year = n.next().filter(|y| *y >= 1601)?;
    let mut at = |usual: u16| n.next().unwrap_or(usual);
    Some([year, at(1).clamp(1, 12), at(1).clamp(1, 31), at(0).min(23), at(0).min(59), at(0).min(59)])
}

pub fn date_text(p: [u16; 6]) -> String {
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z", p[0], p[1], p[2], p[3], p[4], p[5])
}

/// The seconds between 1601 and 1970, and how many parts of 100 ns a second has.
const EPOCH: i64 = 11_644_473_600;
const TICKS: i64 = 10_000_000;

/// The time a comment's command holds: 100 ns since 1601 (0: none).
pub fn file_time(date: &str) -> u64 {
    let Some([y, m, d, h, min, s]) = date_parts(date) else { return 0 };
    let seconds = days_from_civil(y.into(), m.into(), d.into()) * 86_400 + i64::from(h) * 3600 + i64::from(min) * 60 + i64::from(s);
    ((seconds + EPOCH) * TICKS).max(0) as u64
}

pub fn date_of(time: u64) -> String {
    if time == 0 {
        return String::new();
    }
    let seconds = (time / TICKS as u64) as i64 - EPOCH;
    let (y, m, d) = civil_from_days(seconds.div_euclid(86_400));
    let rest = seconds.rem_euclid(86_400);
    if !(1601..10_000).contains(&y) {
        return String::new();
    }
    date_text([y as u16, m as u16, d as u16, (rest / 3600) as u16, (rest / 60 % 60) as u16, (rest % 60) as u16])
}

// ───────────────────────── the commands of the fields

/// The command of a link ("https\://a.b/c;1;0;0;"; one inside the document: "?name;0;0;0;").
pub fn link_command(link: &str) -> String {
    let (target, kind) = match link.strip_prefix('#') {
        Some(name) => (format!("?{name}"), 0),
        None => (link.to_string(), 1),
    };
    let mut out = String::new();
    for c in target.chars() {
        if matches!(c, ':' | ';' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    format!("{out};{kind};0;0;")
}

/// The command of a comment: the section's look, its number, its time and its author.
pub fn memo_command(m: &Memo) -> String {
    let time = file_time(&m.date);
    format!("MEMO/65535/{}/{}/{}/{}/\\;;", m.number, time as u32, time >> 32, m.author.replace('/', " "))
}

/// A comment's number, time and author from its command.
pub fn read_memo_command(command: &str) -> (u32, String, String) {
    let mut p = command.split('/').skip(2);
    let mut n = || p.next().and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
    let (number, low, high) = (n(), n(), n());
    (number as u32, date_of(high << 32 | (low & 0xFFFF_FFFF)), p.next().unwrap_or("").to_string())
}

/// Proofreading marks of the formats themselves: our sign, the beginning of the field's command, and
/// the package format's name of the field.
const PROOFS: [(&str, &str, &str); 14] = [
    ("delete", "$RevisionDelete", "PROOFREADING_MARKS_DELETE"),
    ("change", "$RevisionSimpleChange", "PROOFREADING_MARKS_SIMPLECHANGE"),
    ("close", "$RevisionAttach", "PROOFREADING_MARKS_ATTACH"),
    ("space", "$RevisionSplit", "PROOFREADING_MARKS_SPLIT"),
    ("insert", "$RevisionSimpleInsert", "PROOFREADING_MARKS_SIMPLEINSERT"),
    ("join", "$RevisionLineLink", "PROOFREADING_MARKS_LINELINK"),
    ("blank", "$RevisionLineAttach", "PROOFREADING_MARKS_LINEATTACH"),
    ("break", "$RevisionLineSplit", "PROOFREADING_MARKS_LINESPLIT"),
    ("swap", "$RevisionTransfer", "PROOFREADING_MARKS_TRANSFER"),
    ("indent", "$RevisionRightMove", "PROOFREADING_MARKS_RIGHTMOVE"),
    ("outdent", "$RevisionLeftMove", "PROOFREADING_MARKS_LEFTMOVE"),
    ("up", "$RevisionLineTransfer", "PROOFREADING_MARKS_LINETRANSFER"),
    ("good", "$RevisionPraise", "PROOFREADING_MARKS_PRAISE"),
    ("ask", "$RevisionThink", "PROOFREADING_MARKS_THINKING"),
];

/// The signs written as marks of the formats' own too (the ones whose fields were seen in documents).
fn proof_command(sign: &str, text: &str) -> Option<(String, &'static str)> {
    let (_, command, name) = PROOFS[..3].iter().find(|p| p.0 == sign)?;
    let text = text.lines().next().unwrap_or("").replace([';', '?'], " ");
    Some((if sign == "change" { format!("{command}?{text};") } else { format!("{command};") }, name))
}

/// The sign and the text of a proofreading field: by its command, or by its name.
pub fn read_proof(command: &str, name: &str) -> Option<(&'static str, String)> {
    let command = command.trim();
    if !command.starts_with("$Revision") && !name.starts_with("PROOFREADING_MARKS") {
        return None;
    }
    let sign = PROOFS.iter().find(|p| command.strip_prefix(p.1).is_some_and(|r| r.starts_with([';', '?']) || r.is_empty()) || p.2 == name).map_or("ask", |p| p.0);
    let text = command.split_once('?').map_or("", |(_, t)| t).trim_end_matches(';').to_string();
    Some((sign, text))
}

// ───────────────────────── writing

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Memo {
    /// Its number in the document (from 1), and the field's id.
    pub number: u32,
    pub id: u32,
    /// The id of the comment it answers.
    pub parent: Option<u32>,
    pub author: String,
    pub date: String,
    pub text: String,
    pub done: bool,
}

impl Memo {
    /// Its text as the blocks of a list.
    pub fn blocks(&self) -> Vec<Block> {
        self.text.split('\n').map(|line| Block::para("p", line)).collect()
    }
}

/// What begins or ends before a piece of text.
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    Link(String),
    LinkEnd,
    Memo(Box<Memo>),
    MemoEnd(u32, u32),
    /// The command and the package format's name of a proofreading field.
    Proof(String, &'static str),
    ProofEnd(&'static str),
}

struct Open {
    comment: String,
    /// The list of blocks it was begun in.
    level: usize,
    /// Its fields: number and id (the thread's first, then its replies).
    fields: Vec<(u32, u32)>,
    proof: Option<&'static str>,
}

struct Level {
    /// The last paragraph of the list that has text of a comment.
    last: HashMap<String, usize>,
    at: usize,
    link: String,
}

/// The fields round the text of a document being written, and its changes.
#[derive(Default)]
pub struct Around {
    levels: Vec<Level>,
    open: Vec<Open>,
    begun: HashSet<String>,
    /// The comments written so far.
    pub memos: Vec<Memo>,
    pub authors: Vec<String>,
    /// Insertions (true) and deletions: author (from 0) and date.
    pub changes: Vec<(bool, usize, String)>,
}

fn comment_at(p: &Paragraph, i: usize) -> Option<&str> {
    match &p.inlines[i] {
        Inline::Text(run) => Some(run.marks.comment.as_str()),
        _ => None,
    }
}

impl Around {
    /// A list of blocks begins: `next` before each of its blocks, `leave` after the last.
    pub fn enter(&mut self, blocks: &[Block]) {
        let mut last = HashMap::new();
        for (k, block) in blocks.iter().enumerate() {
            if let Block::Paragraph(p) = block {
                for i in 0..p.inlines.len() {
                    if let Some(id) = comment_at(p, i).filter(|c| !c.is_empty()) {
                        last.insert(id.to_string(), k);
                    }
                }
            }
        }
        self.levels.push(Level { last, at: usize::MAX, link: String::new() });
    }
    pub fn next(&mut self) {
        if let Some(l) = self.levels.last_mut() {
            l.at = l.at.wrapping_add(1);
        }
    }
    pub fn leave(&mut self) {
        self.levels.pop();
    }

    /// What ends and begins before inline `i` of `p` (after the last one: at the paragraph's end).
    pub fn step(&mut self, doc: &Document, p: &Paragraph, i: usize) -> Vec<Event> {
        let mut out = Vec::new();
        let depth = self.levels.len();
        let Some(level) = self.levels.last_mut() else { return out };
        // Between two pieces of text of one link (or comment) a tab or a picture belongs to it too.
        let next = p.inlines[i.min(p.inlines.len())..].iter().find_map(|k| if let Inline::Text(r) = k { Some(&r.marks) } else { None });
        let here = matches!(p.inlines.get(i), Some(Inline::Text(_)));
        let mut link = next.map(|m| m.link.clone()).unwrap_or_default();
        if !here && link != level.link {
            link.clear();
        }
        let at = level.at;
        let open = self.open.last().filter(|o| o.level == depth);
        let now = open.map(|o| o.comment.clone()).unwrap_or_default();
        let comment = match next {
            Some(m) if here || m.comment == now => m.comment.clone(),
            Some(_) => String::new(),
            // At the end of the paragraph: it goes on where a later paragraph of the list has it too.
            None if !now.is_empty() && level.last.get(&now).is_some_and(|last| *last > at && at != usize::MAX) => now.clone(),
            None => String::new(),
        };
        let wanted = if comment != now && (self.begun.contains(&comment) || !doc.comments.iter().any(|c| c.id == comment)) { String::new() } else { comment };
        if !level.link.is_empty() && (level.link != link || wanted != now) {
            out.push(Event::LinkEnd);
            level.link.clear();
        }
        if wanted != now {
            if !now.is_empty() {
                let open = self.open.pop().unwrap();
                if let Some(name) = open.proof {
                    out.push(Event::ProofEnd(name));
                }
                out.extend(open.fields.iter().rev().map(|(number, id)| Event::MemoEnd(*number, *id)));
            }
            if let Some(c) = doc.comments.iter().find(|c| c.id == wanted && !wanted.is_empty()) {
                self.begun.insert(wanted.clone());
                let mut open = Open { comment: wanted, level: depth, fields: Vec::new(), proof: None };
                let mut parent = None;
                for (k, c) in std::iter::once(c).chain(&c.replies).enumerate() {
                    let number = self.memos.len() as u32 + 1;
                    let memo = Memo { number, id: 0x6100_0000 + number, parent, author: c.author.clone(), date: c.date.clone(), text: crate::commentx::signed_text(c), done: c.done && k == 0 };
                    parent = parent.or(Some(memo.id));
                    open.fields.push((number, memo.id));
                    self.memos.push(memo.clone());
                    out.push(Event::Memo(Box::new(memo)));
                }
                if let Some((command, name)) = proof_command(&c.sign, &c.text) {
                    open.proof = Some(name);
                    out.push(Event::Proof(command, name));
                }
                self.open.push(open);
            }
        }
        if !link.is_empty() && self.levels.last().is_some_and(|l| l.link.is_empty()) {
            out.push(Event::Link(link.clone()));
            if let Some(l) = self.levels.last_mut() {
                l.link = link;
            }
        }
        out
    }

    /// The number (from 1) of a tracked change in the file's list.
    pub fn change(&mut self, inserted: bool, c: &Change) -> u32 {
        let author = self.authors.iter().position(|a| *a == c.author).unwrap_or_else(|| {
            self.authors.push(c.author.clone());
            self.authors.len() - 1
        });
        let one = (inserted, author, c.date.clone());
        let k = self.changes.iter().position(|x| *x == one).unwrap_or_else(|| {
            self.changes.push(one);
            self.changes.len() - 1
        });
        k as u32 + 1
    }

    /// The replies: their ids with the ids of the comments they answer.
    pub fn replies(&self) -> Vec<(u32, u32)> {
        self.memos.iter().filter_map(|m| m.parent.map(|p| (m.id, p))).collect()
    }
}

// ───────────────────────── reading

/// The kinds of fields the readers keep track of.
#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    /// The id of the comment.
    Memo(String),
    Other,
}

#[derive(Debug, Clone, Default)]
struct Found {
    comment: Comment,
    number: u32,
    id: u32,
    /// The comment it was begun in.
    inside: String,
    read: bool,
    proof: bool,
}

/// The comments and changes of a document being read.
#[derive(Default)]
pub struct Inside {
    fields: Vec<(Kind, String)>,
    found: Vec<Found>,
    pub ins: Option<Change>,
    pub del: Option<Change>,
    /// The changes of the file's header by their id.
    pub changes: HashMap<String, (bool, Change)>,
}

/// The marks the text of a paragraph gets at the place that is being read.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Over {
    pub comment: String,
    pub ins: Option<Change>,
    pub del: Option<Change>,
}

impl Over {
    pub fn is_empty(&self) -> bool {
        self.comment.is_empty() && self.ins.is_none() && self.del.is_none()
    }
    pub fn on(&self, marks: &Marks) -> Marks {
        let mut m = marks.clone();
        if m.comment.is_empty() {
            m.comment.clone_from(&self.comment);
        }
        m.ins = m.ins.or_else(|| self.ins.clone());
        m.del = m.del.or_else(|| self.del.clone());
        m
    }
}

impl Inside {
    /// A field begins (`key`: what its end names it by, or nothing).
    pub fn begin(&mut self, kind: Kind, key: &str) {
        self.fields.push((kind, key.to_string()));
    }

    /// A field that is a comment or a proofreading sign begins: false where it is neither.
    /// `name`: the field's kind in the package format or its given name.
    pub fn field(&mut self, command: &str, name: &str, id: u32, number: u32, key: &str) -> bool {
        if command.starts_with("MEMO/") || name == "MEMO" {
            let (own, date, author) = read_memo_command(command);
            let number = if number > 0 { number } else { own };
            let inside = self.comment();
            let c = Comment { id: format!("m{}", self.found.len() + 1), author, date, ..Default::default() };
            self.begin(Kind::Memo(c.id.clone()), key);
            self.found.push(Found { comment: c, number, id, inside, ..Default::default() });
            return true;
        }
        let Some((sign, text)) = read_proof(command, name) else { return false };
        // (One of our own files: the comment round it says the same.)
        let known = self.found.iter().rev().find(|f| f.comment.id == self.comment()).is_some_and(|f| !f.proof);
        if known {
            self.begin(Kind::Other, key);
            return true;
        }
        let c = Comment { id: format!("m{}", self.found.len() + 1), sign: sign.into(), text, ..Default::default() };
        self.begin(Kind::Memo(c.id.clone()), key);
        self.found.push(Found { comment: c, id, read: true, proof: true, ..Default::default() });
        true
    }

    /// A hidden explanation: a comment on the letter before it.
    pub fn explain(&mut self, blocks: &[Block], inlines: &mut Vec<Inline>) {
        let c = Comment { id: format!("m{}", self.found.len() + 1), text: plain(blocks), ..Default::default() };
        if c.text.trim().is_empty() {
            return;
        }
        // (With nothing before it, it has a place of its own.)
        if !matches!(inlines.last(), Some(Inline::Text(r)) if r.marks.comment.is_empty()) {
            inlines.push(Inline::Text(TextRun { text: "\u{200b}".into(), marks: Marks::default() }));
        }
        Self::anchor(&c.id, inlines);
        self.found.push(Found { comment: c, read: true, ..Default::default() });
    }

    /// More that a comment's field says itself.
    pub fn say(&mut self, change: impl FnOnce(&mut Comment)) {
        if let Some(f) = self.found.last_mut() {
            change(&mut f.comment);
        }
    }

    /// A field ends. `key`: the beginning it names; `memo`: it is a comment's.
    pub fn end(&mut self, key: &str, memo: bool) -> Option<Kind> {
        let at = if memo {
            self.fields.iter().rposition(|f| f.1 == "memo").or_else(|| self.fields.iter().rposition(|f| matches!(f.0, Kind::Memo(_))))
        } else {
            self.fields.iter().rposition(|f| f.1 == key).or_else(|| self.fields.iter().rposition(|f| f.1.is_empty()))
        };
        at.map(|k| self.fields.remove(k).0)
    }

    /// The comment the text stands in now.
    pub fn comment(&self) -> String {
        self.fields.iter().rev().find_map(|f| if let Kind::Memo(id) = &f.0 { Some(id.clone()) } else { None }).unwrap_or_default()
    }
    pub fn over(&self) -> Over {
        Over { comment: self.comment(), ins: self.ins.clone(), del: self.del.clone() }
    }

    /// The text of comment `number`: of the first one that has none yet.
    pub fn text(&mut self, number: u32, blocks: &[Block]) {
        if let Some(f) = self.found.iter_mut().find(|f| f.number == number && !f.read) {
            f.comment.text = plain(blocks);
            f.read = true;
        }
    }
    pub fn own_text(&mut self, blocks: &[Block]) {
        if let Some(f) = self.found.last_mut() {
            f.comment.text = plain(blocks);
            f.read = true;
        }
    }

    /// A comment without text: it goes to the letter before it.
    pub fn anchor(id: &str, inlines: &mut Vec<Inline>) {
        if id.is_empty() || inlines.iter().any(|i| matches!(i, Inline::Text(r) if r.marks.comment == id)) {
            return;
        }
        if let Some(Inline::Text(run)) = inlines.last_mut() {
            if !run.marks.comment.is_empty() {
                return;
            }
            if let Some(letter) = run.text.pop() {
                let marks = Marks { comment: id.to_string(), ..run.marks.clone() };
                if run.text.is_empty() {
                    inlines.pop();
                }
                inlines.push(Inline::Text(TextRun { text: letter.into(), marks }));
            }
        }
    }

    /// The comments go into the document. `replies`: pairs of a comment's id and the one it answers.
    pub fn finish(self, doc: &mut Document, replies: &[(u32, u32)]) {
        if self.found.is_empty() {
            return;
        }
        let mut used = HashSet::new();
        doc.for_each_inline_mut(&mut |i| {
            if let Inline::Text(r) = i {
                if !r.marks.comment.is_empty() && !used.contains(&r.marks.comment) {
                    used.insert(r.marks.comment.clone());
                }
            }
        });
        let by_id: HashMap<u32, String> = self.found.iter().filter(|f| f.id != 0).map(|f| (f.id, f.comment.id.clone())).collect();
        let parents: HashMap<u32, u32> = replies.iter().copied().collect();
        // Over the same text as another one: its innermost has the text, the outermost is the thread.
        let mut inner: HashMap<String, String> = HashMap::new();
        let mut threads: Vec<Comment> = Vec::new();
        for f in &self.found {
            let mut to = parents.get(&f.id).and_then(|p| by_id.get(p)).cloned();
            if to.is_none() && !f.inside.is_empty() && !used.contains(&f.inside) {
                to = Some(f.inside.clone());
            }
            // (An answer to an answer belongs to the same thread.)
            let to = to.map(|t| inner.get(&t).cloned().unwrap_or(t));
            match to.and_then(|t| threads.iter_mut().find(|c| c.id == t)) {
                Some(thread) => {
                    inner.insert(f.comment.id.clone(), thread.id.clone());
                    thread.replies.push(f.comment.clone());
                }
                None => threads.push(f.comment.clone()),
            }
        }
        doc.for_each_inline_mut(&mut |i| {
            if let Inline::Text(r) = i {
                if let Some(thread) = inner.get(&r.marks.comment) {
                    r.marks.comment.clone_from(thread);
                }
            }
        });
        doc.comments.extend(threads);
    }
}

fn plain(blocks: &[Block]) -> String {
    let lines: Vec<String> = blocks
        .iter()
        .filter_map(|b| if let Block::Paragraph(p) = b { Some(p.inlines.iter().map(|i| match i { Inline::Text(r) => r.text.as_str(), Inline::Tab => "\t", Inline::Break => "\n", _ => "" }).collect::<String>()) } else { None })
        .collect();
    lines.join("\n").trim_end().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_and_commands_read_back() {
        for date in ["2026-04-14T21:36:44Z", "1999-12-31T23:59:59Z", "2024-02-29T00:00:00Z"] {
            assert_eq!(date_of(file_time(date)), date);
        }
        assert_eq!(read_memo_command("MEMO/65535/1/3778516224/30984381/CDC/\\;;").2, "CDC");
        assert!(read_memo_command("MEMO/65535/1/3778516224/30984381/CDC/\\;;").1.starts_with("2022-"), "{:?}", read_memo_command("MEMO/65535/1/3778516224/30984381/CDC/\\;;"));
        assert_eq!(link_command("https://a.b/c"), "https\\://a.b/c;1;0;0;");
        assert_eq!(link_command("#here"), "?here;0;0;0;");
        assert_eq!(read_proof("$RevisionSimpleChange?new words;", ""), Some(("change", "new words".into())));
        assert_eq!(read_proof("$RevisionAttach;", "PROOFREADING_MARKS_ATTACH").map(|p| p.0), Some("close"));
        assert_eq!(read_proof("MEMO/1", "MEMO"), None);
    }
}
