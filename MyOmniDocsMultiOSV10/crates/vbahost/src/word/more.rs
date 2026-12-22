//! Laid out lines and pages, undoing, tables of contents, tracked changes one by one, mail merge and
//! other files put into the text.

use super::*;
use base64::Engine;
use docscore::merge;
use docscore::model::{Inline, MailMerge, MergeFilter};

/// Where the lines of the main text are, as the page laid them out: position, page, distance from the page's top (pt).
#[derive(Default, Clone)]
pub struct Layout {
    pub pages: u32,
    pub lines: Vec<(usize, u32, f32)>,
}

impl Layout {
    /// The line a place is in.
    fn line(&self, at: usize) -> Option<usize> {
        self.lines.partition_point(|l| l.0 <= at).checked_sub(1)
    }
}

/// The document at one moment, for Undo.
#[derive(Clone)]
pub struct Moment {
    doc: Document,
    marks: Vec<(String, usize, usize)>,
    at: (StoryId, usize, usize),
}

/// What a macro set for a mail merge and the document does not keep.
#[derive(Clone)]
pub struct MergeRun {
    to: i64,
    first: i64,
    last: i64,
    mail: MailRun,
}
/// How the merged messages are made (MailFormat 0: text alone).
#[derive(Clone)]
pub struct MailRun {
    subject: String,
    field: String,
    attach: bool,
    plain: bool,
}
impl Default for MergeRun {
    fn default() -> Self {
        MergeRun { to: 0, first: 1, last: -16, mail: MailRun { subject: String::new(), field: String::new(), attach: false, plain: false } }
    }
}

const KINDS: [(&str, i64); 4] = [("letters", 0), ("labels", 1), ("envelopes", 2), ("directory", 3)];

fn no_data() -> RtError {
    RtError::say(5852, "The document has no mail merge data yet.", "문서에 아직 메일 병합 데이터가 없습니다.")
}

impl WordHost {
    // ───────────────────────── lines and pages

    /// Whether a member needs to know where lines and pages end.
    fn needs_layout(&self, n: &Node, name: &str, a: &Args) -> bool {
        if !self.live || self.layout.is_some() {
            return false;
        }
        let number = |i: usize, n: &str| a.get(i, n).and_then(|v| v.to_i32().ok());
        let spot = |v: Option<Value>| v.and_then(|v| v.to_text().ok()).is_some_and(|t| matches!(t.to_lowercase().as_str(), "\\page" | "\\line"));
        match n {
            Node::Prop(p) => p == "number of pages" || p == "number of lines",
            Node::Bookmarks(_) => spot(a.get(0, "index")),
            Node::Doc | Node::Range(_) | Node::Selection | Node::App => match name {
                "computestatistics" => matches!(number(0, "statistic"), Some(1 | 2)),
                "information" => matches!(number(0, "type"), Some(1 | 3 | 4 | 10)),
                "goto" => matches!(number(0, "what").unwrap_or(1), 1 | 3) || spot(a.get(3, "name")),
                "bookmarks" => spot(a.get(0, "index")),
                "move" | "movestart" | "moveend" | "expand" | "startof" | "endof" | "next" | "previous" => matches!(number(0, "unit"), Some(5 | 7)),
                "homekey" | "endkey" | "moveup" | "movedown" => matches!(number(0, "unit").unwrap_or(5), 5 | 7),
                _ => false,
            },
            _ => false,
        }
    }

    /// A member for the interpreter: what needs the page's layout waits for it.
    pub(super) fn outer_call(&mut self, n: Node, name: &str, a: Args) -> Run<Outcome> {
        if self.needs_layout(&n, name, &a) {
            return self.ask(json!({ "kind": "layout" }), Pending::Again(n, name.to_string(), a));
        }
        if matches!(n, Node::Range(_) | Node::Selection) && name == "information" {
            let kind = a.need(0, "type")?.to_i32()?;
            if (5..=8).contains(&kind) && self.live {
                let s = if let Node::Range(s) = &n { s.clone() } else { self.selection.clone() };
                if s.story == StoryId::Main {
                    let ix = self.ix(&s.story);
                    let l = ix.para(ix.paras_in(s.a.get(), s.a.get()).start);
                    let at = s.a.get().clamp(l.start, l.end() - 1);
                    let d = self.document_with(&[(story::SELECTION.to_string(), self.selection.a.get(), self.selection.b.get()), ("_macro_spot".to_string(), at, at)]);
                    let model = serde_json::to_value(&d).map_err(|e| RtError::app(e.to_string()))?;
                    return self.ask(json!({ "kind": "placeOf", "model": model }), Pending::Place(kind));
                }
            }
        }
        if self.watch_undo && !(n == Node::Doc && matches!(name, "undo" | "redo")) {
            return self.kept(|h| h.member(&n, name, a));
        }
        self.member(&n, name, a)
    }

    /// The page's answer: `{pages, marks: [[page, top], …], model}` with an empty bookmark in the model
    /// where each line begins, or `{pages, lines: [[paragraph, offset, page, top], …]}`.
    pub(super) fn take_layout(&mut self, v: &Json) {
        let ix = self.ix(&StoryId::Main);
        let mut l = Layout { pages: v["pages"].as_u64().unwrap_or(0) as u32, lines: Vec::new() };
        if let Ok(mut d) = serde_json::from_value::<Document>(v["model"].clone()) {
            story::complete(&mut d.blocks);
            for (name, at, _) in story::take_marks(&mut d.blocks) {
                let Some(m) = name.strip_prefix("_macro_line_").and_then(|n| n.parse::<usize>().ok()).map(|n| &v["marks"][n]) else { continue };
                l.lines.push((at.min(ix.len()), m[0].as_u64().unwrap_or(1) as u32, m[1].as_f64().unwrap_or(0.0) as f32));
            }
        }
        for x in v["lines"].as_array().into_iter().flatten() {
            let n = |i: usize| x[i].as_f64().unwrap_or(0.0);
            let i = n(0) as usize;
            if i < ix.paras.len() {
                let p = ix.para(i);
                l.lines.push((p.start + (n(1) as usize).min(p.len - 1), n(2) as u32, n(3) as f32));
            }
        }
        l.lines.sort_by_key(|x| x.0);
        l.lines.dedup_by_key(|x| x.0);
        if l.pages > 0 {
            self.page_count = l.pages;
        }
        self.layout = Some(l);
    }

    /// The laid out line a place of the main text is in.
    pub(super) fn line_at(&mut self, at: usize) -> Option<(usize, usize)> {
        let l = self.layout.as_ref()?;
        let i = l.line(at)?;
        let (a, b) = (l.lines[i].0, l.lines.get(i + 1).map(|x| x.0));
        let ix = self.ix(&StoryId::Main);
        let leaf = &ix.leaves[ix.leaf(at)];
        Some((a.max(leaf.start), b.unwrap_or(usize::MAX).min(leaf.end())))
    }
    pub(super) fn page_at(&self, at: usize) -> Option<i64> {
        let l = self.layout.as_ref()?;
        l.lines.get(l.line(at).unwrap_or(0)).map(|x| x.1 as i64)
    }
    /// The number of a line on its page.
    pub(super) fn line_number(&self, at: usize) -> Option<i64> {
        let l = self.layout.as_ref()?;
        let i = l.line(at)?;
        // Cells side by side have their lines at one height.
        let mut tops: Vec<i64> = l.lines[..=i].iter().filter(|x| x.1 == l.lines[i].1).map(|x| (x.2 * 2.0).round() as i64).collect();
        tops.sort_unstable();
        tops.dedup();
        Some(tops.len() as i64)
    }
    pub(super) fn lines_between(&self, a: usize, b: usize) -> Option<usize> {
        let l = self.layout.as_ref().filter(|l| !l.lines.is_empty())?;
        let first = l.line(a).unwrap_or(0);
        Some(l.lines[first..].iter().take_while(|x| x.0 < b.max(a + 1)).count())
    }
    pub(super) fn line_starts(&self) -> Option<Vec<usize>> {
        self.layout.as_ref().filter(|l| !l.lines.is_empty()).map(|l| l.lines.iter().map(|x| x.0).collect())
    }
    /// The text of the page or line the selection is in.
    pub(super) fn page_spot(&mut self, page: bool) -> Run<S> {
        let at = self.selection.b.get().max(self.selection.a.get() + 1) - 1;
        let len = self.ix(&StoryId::Main).len();
        if self.selection.story != StoryId::Main {
            return Err(no_item());
        }
        let (a, b) = if page {
            let p = self.page_of(&StoryId::Main, at);
            match self.layout.as_ref().filter(|l| !l.lines.is_empty()) {
                Some(l) => (l.lines.iter().find(|x| x.1 as i64 == p).map_or(0, |x| x.0), l.lines.iter().find(|x| x.1 as i64 > p).map_or(len, |x| x.0)),
                None => {
                    let ix = self.ix(&StoryId::Main);
                    let on: Vec<(usize, usize)> = ix.leaves.iter().map(|l| (l.start, l.end())).filter(|l| self.page_of(&StoryId::Main, l.0) == p).collect();
                    (on.first().map_or(0, |x| x.0), on.last().map_or(len, |x| x.1))
                }
            }
        } else {
            self.unit_at(&StoryId::Main, at, 5)?
        };
        Ok(self.span(&StoryId::Main, a, b))
    }
    // ───────────────────────── Undo

    fn moment(&self) -> Moment {
        let s = &self.selection;
        Moment { doc: self.doc.clone(), marks: self.bookmarks.iter().map(|(n, s)| (n.clone(), s.a.get(), s.b.get())).collect(), at: (s.story.clone(), s.a.get(), s.b.get()) }
    }
    /// Does one thing and keeps what was before it when it changed the document.
    pub(super) fn kept<T>(&mut self, f: impl FnOnce(&mut WordHost) -> T) -> T {
        if self.shadow.is_none() {
            self.shadow = Some(Box::new(self.moment()));
        }
        let was = std::mem::replace(&mut self.changed, false);
        let r = f(self);
        if self.changed {
            let now = Box::new(self.moment());
            let before = self.shadow.replace(now).unwrap_or_else(|| unreachable!());
            if !self.grouped || self.group_empty {
                self.undone.0.push(*before);
                self.group_empty = false;
            }
            self.undone.1.clear();
            if self.undone.0.len() > 100 {
                self.undone.0.remove(0);
            }
        }
        self.changed |= was;
        r
    }
    /// Several steps become one.
    pub(super) fn group(&mut self, on: bool) {
        (self.grouped, self.group_empty) = (on, on);
    }
    pub(super) fn go_back(&mut self, times: i64, on: bool) -> bool {
        let mut any = false;
        for _ in 0..times.max(1) {
            let now = self.moment();
            let (from, to) = if on { (&mut self.undone.1, &mut self.undone.0) } else { (&mut self.undone.0, &mut self.undone.1) };
            let Some(m) = from.pop() else { break };
            to.push(now);
            any = true;
            self.shadow = Some(Box::new(m.clone()));
            self.doc = m.doc;
            self.index.clear();
            self.ready.clear();
            self.touch();
            self.bookmarks = Vec::new();
            for (n, a, b) in m.marks {
                let s = self.span(&StoryId::Main, a, b);
                self.bookmarks.push((n, s));
            }
            for s in self.spans.iter().filter_map(Weak::upgrade).collect::<Vec<_>>() {
                let n = if self.exists(&s.story) { self.ix(&s.story).len() } else { 0 };
                s.set(s.a.get().min(n), s.b.get().min(n));
            }
            let story = if self.exists(&m.at.0) { m.at.0 } else { StoryId::Main };
            self.selection = self.span(&story, m.at.1, m.at.2);
        }
        any
    }

    // ───────────────────────── tracked changes

    /// The tracked changes of a stretch: deleted (or put in), whose, where.
    pub(super) fn changes(&mut self, s: &S) -> Vec<(bool, Change, usize, usize)> {
        let (a, b) = s.at();
        let ix = self.ix(&s.story);
        let blocks = self.blocks(&s.story);
        let mut out: Vec<(bool, Change, usize, usize)> = Vec::new();
        for i in ix.paras_in(a, b) {
            let l = ix.para(i);
            let Some(p) = story::para(blocks, &l.path) else { continue };
            let mut pos = l.start;
            for x in &p.inlines {
                let n = story::inline_len(x);
                if let (Inline::Text(r), true) = (x, n > 0) {
                    for (del, c) in [(false, &r.marks.ins), (true, &r.marks.del)] {
                        let Some(c) = c else { continue };
                        match out.iter_mut().rev().take(2).find(|o| o.0 == del && o.1 == *c && (o.3 == pos || o.3 + 1 == pos && pos == l.start)) {
                            Some(o) => o.3 = pos + n,
                            None => out.push((del, c.clone(), pos, pos + n)),
                        }
                    }
                }
                pos += n;
            }
        }
        out.retain(|c| c.3 > a && c.2 < b.max(a + 1));
        out
    }

    pub(super) fn revisions_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Revisions(s) => {
                let list = self.changes(s);
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let i = item_at(&self.plain(a.need(0, "index")?)?, list.len())?;
                        give(Node::Revision(self.span(&s.story, list[i].2, list[i].3), list[i].0))
                    }
                    "acceptall" | "rejectall" => {
                        for (del, _, x, y) in list.into_iter().rev() {
                            self.settle(&s.story, x, y, del, name == "acceptall")?;
                        }
                        nothing()
                    }
                    _ => Err(RtError::no_member("Revisions", name)),
                }
            }
            Node::Revision(s, del) => {
                let (x, y) = s.at();
                let gone = || RtError::say(5825, "The object has been deleted.", "개체가 삭제되었습니다.");
                let c = self.changes(s).into_iter().find(|c| c.0 == *del && x < y).map(|c| c.1).ok_or_else(gone)?;
                match name {
                    "type" | "" => long(if *del { 2 } else { 1 }),
                    "author" => text(&c.author),
                    "date" => done(vba::run::dates::parse(&c.date.replace('T', " ").replace('Z', ""), 2000, "en").map_or(Value::Empty, Value::Date)),
                    "range" => give(Node::Range(self.span(&s.story, x, y))),
                    "formatdescription" => text(""),
                    "accept" | "reject" => {
                        self.settle(&s.story, x, y, *del, name == "accept")?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("Revision", name)),
                }
            }
            _ => Err(RtError::new(438)),
        }
    }

    /// Takes one change into the text or undoes it.
    fn settle(&mut self, id: &StoryId, a: usize, b: usize, del: bool, accept: bool) -> Run<()> {
        if del == accept {
            let track = std::mem::replace(&mut self.track, false);
            let r = self.erase(id, a, b);
            self.track = track;
            return r;
        }
        self.format_text(id, a, b, &mut |m| if del { m.del = None } else { m.ins = None })
    }

    // ───────────────────────── tables of contents, of figures, indexes

    fn tocs(&mut self, kind: u8) -> Vec<(usize, u8, String)> {
        let ix = self.ix(&StoryId::Main);
        let blocks = self.blocks(&StoryId::Main);
        let mut out = Vec::new();
        for l in ix.leaves.iter().filter(|l| l.kind == LeafKind::Other) {
            if let Some(Block::Toc { levels, label, .. }) = story::block(blocks, &l.path) {
                if kind == if label.is_empty() { 0 } else if label == ":index" { 2 } else { 1 } {
                    out.push((l.start, *levels, label.clone()));
                }
            }
        }
        out
    }

    pub(super) fn toc_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Tocs(kind) => {
                let list = self.tocs(*kind);
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let i = item_at(&self.plain(a.need(0, "index")?)?, list.len())?;
                        give(Node::Toc(self.span(&StoryId::Main, list[i].0, list[i].0 + 1), *kind))
                    }
                    "add" => {
                        let at = self.span_arg(a.need(0, "range")?)?;
                        if at.story != StoryId::Main || self.table_part(&at.story, at.a.get(), 15).is_some() {
                            return Err(not_here(&format!("{}.Add", n.type_name())));
                        }
                        let levels = a.int(3, "lowerheadinglevel")?.unwrap_or(3).clamp(1, 9) as u8;
                        let label = match kind {
                            1 => match a.get(1, "caption") {
                                Some(v) if v.is_numeric() => match v.to_i32()? { -2 => "Table", -3 => "Equation", _ => "Figure" }.to_string(),
                                Some(v) => v.to_text()?.to_string(),
                                None => "Figure".into(),
                            },
                            2 => ":index".into(),
                            _ => String::new(),
                        };
                        let (x, y) = at.at();
                        let y = if y > x && self.ix(&at.story).text[y - 1] == '\r' { y - 1 } else { y };
                        self.erase(&at.story, x, y)?;
                        let (p, q) = self.put_blocks(&at.story, x, vec![Block::Toc { levels, label, x: Default::default() }], true)?;
                        // After the text before it a new paragraph's end came too.
                        let ix = self.ix(&StoryId::Main);
                        let p = ix.leaves.iter().find(|l| l.start >= p && l.start <= q && l.kind == LeafKind::Other).map_or(p, |l| l.start);
                        give(Node::Toc(self.span(&StoryId::Main, p, p + 1), *kind))
                    }
                    "markentry" => {
                        let at = self.span_arg(a.need(0, "range")?)?;
                        let (x, y) = at.at();
                        let entry = match a.text(1, "entry")? {
                            Some(t) if !t.is_empty() => t,
                            _ => self.text_of(&at.story, x, y),
                        };
                        let y = if y > x && matches!(self.ix(&at.story).text[y - 1], '\r' | story::CELL) { y - 1 } else { y };
                        self.put_inline(&at.story, y, Inline::Field { field: format!("xe:{}", entry.trim_end_matches('\r').replace('"', "")) })?;
                        nothing()
                    }
                    "format" => long(0),
                    _ => Err(RtError::no_member(&n.type_name(), name)),
                }
            }
            Node::Toc(s, _) => {
                let at = s.a.get();
                let ix = self.ix(&s.story);
                let path = ix.leaves[ix.leaf(at)].path.clone();
                let Some(Block::Toc { levels, label, .. }) = story::block(self.blocks(&s.story), &path).cloned() else { return Err(no_item()) };
                match name {
                    "range" | "" => give(Node::Range(self.span(&s.story, at, at + 1))),
                    // The app fills it in from the headings itself; its page numbers are those of the print.
                    "update" | "updatepagenumbers" => nothing(),
                    "upperheadinglevel" => long(1),
                    "lowerheadinglevel" => long(levels as i64),
                    "caption" => text(&label),
                    "useheadingstyles" | "includepagenumbers" | "rightalignpagenumbers" | "usehyperlinks" => boolean(true),
                    "usefields" | "hidepagenumbersinweb" => boolean(false),
                    "tableader" => long(1),
                    "delete" => {
                        self.erase(&s.story, at, at + 1)?;
                        nothing()
                    }
                    _ => Err(RtError::no_member(&n.type_name(), name)),
                }
            }
            _ => Err(RtError::new(438)),
        }
    }
    pub(super) fn toc_put(&mut self, s: &S, name: &str, v: Value) -> Run<()> {
        match name {
            "lowerheadinglevel" | "caption" => {
                self.guard()?;
                let ix = self.ix(&s.story);
                let path = ix.leaves[ix.leaf(s.a.get())].path.clone();
                if let Some(Block::Toc { levels, label, .. }) = story::block_mut(self.blocks(&s.story), &path) {
                    if name == "caption" { *label = v.to_text()?.to_string() } else { *levels = v.to_i32()?.clamp(1, 9) as u8 }
                }
                self.touch();
                Ok(())
            }
            "upperheadinglevel" | "useheadingstyles" | "includepagenumbers" | "rightalignpagenumbers" | "usehyperlinks" | "usefields" | "hidepagenumbersinweb" | "tableader" => Ok(()),
            _ => Err(RtError::no_member("TableOfContents", name)),
        }
    }

    /// A field by its number or its code's first word, as the document keeps it.
    pub(super) fn field_of(&self, kind: i64, code: &str) -> Option<Result<String, Block>> {
        let code = code.trim();
        let first = code.split_whitespace().next().unwrap_or("").to_uppercase();
        let word = match kind { 64 => "DOCVARIABLE", 59 => "MERGEFIELD", 13 => "TOC", 8 => "INDEX", 4 => "XE", 44 => "MERGEREC", 41 => "NEXT", _ => first.as_str() };
        let rest = if first == word { code[first.len()..].trim() } else { code };
        let name = || if let Some(q) = rest.strip_prefix('"') { q.split('"').next().unwrap_or("").to_string() } else { rest.split_whitespace().next().unwrap_or("").to_string() };
        Some(Ok(match word {
            "DOCVARIABLE" => format!("var:{}", name()),
            "MERGEFIELD" => format!("merge:{}", name()),
            "MERGEREC" => "mergerec".into(),
            "NEXT" => "mergenext".into(),
            "XE" => format!("xe:{}", name()),
            "INDEX" => return Some(Err(Block::Toc { levels: 3, label: ":index".into(), x: Default::default() })),
            "TOC" => {
                let after = |k: &str| code.split(k).nth(1).map(|t| t.trim().trim_start_matches('"').split('"').next().unwrap_or("").to_string());
                let levels = after("\\o").and_then(|t| t.rsplit('-').next().and_then(|n| n.trim().parse().ok())).unwrap_or(3);
                return Some(Err(Block::Toc { levels, label: after("\\c").unwrap_or_default(), x: Default::default() }));
            }
            _ => return None,
        }))
    }

    // ───────────────────────── mail merge

    fn merging(&mut self) -> &mut MailMerge {
        self.doc.mail_merge.get_or_insert_with(Default::default)
    }
    /// The records as a macro counts them: those that take part, from 1.
    fn active(&self) -> Vec<usize> {
        self.doc.mail_merge.as_ref().map(merge::active_records).unwrap_or_default()
    }

    pub(super) fn merge_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        let mm = self.doc.mail_merge.clone();
        match n {
            Node::Merge => match name {
                "maindocumenttype" => long(mm.map_or(-1, |m| KINDS.iter().find(|k| k.0 == m.kind).map_or(0, |k| k.1))),
                "state" => long(match &mm { None => 0, Some(m) if m.fields.is_empty() => 1, Some(_) => 2 }),
                "datasource" => give(Node::MergeSource),
                "fields" => self.maybe_item(Node::MergeFields, a),
                "destination" => long(self.merge.to),
                "suppressblanklines" => boolean(true),
                "viewmailmergefieldcodes" => long(0),
                "mailsubject" => text(&self.merge.mail.subject.clone()),
                "mailaddressfieldname" => text(&self.merge.mail.field.clone()),
                "mailasattachment" => boolean(self.merge.mail.attach),
                "mailformat" => long(i64::from(!self.merge.mail.plain)),
                "opendatasource" => {
                    self.guard()?;
                    let path = a.need(0, "name")?.to_text()?.to_string();
                    let sql = a.text(12, "sqlstatement")?.unwrap_or_default() + &a.text(13, "sqlstatement1")?.unwrap_or_default();
                    self.ask(json!({ "kind": "bytes", "path": path }), Pending::MergeData(sql))
                }
                "execute" => self.execute_merge(),
                "check" | "editmaindocument" | "editdatasource" | "highlightmergefields" => nothing(),
                "createdatasource" | "createheadersource" | "openheadersource" => Err(not_here(&format!("MailMerge.{name}"))),
                _ => Err(RtError::no_member("MailMerge", name)),
            },
            Node::MergeSource => {
                let m = mm.ok_or_else(no_data)?;
                let active = self.active();
                match name {
                    "" | "name" => text(&m.source),
                    "recordcount" => long(active.len() as i64),
                    "activerecord" => long(active.iter().position(|r| *r == m.current).map_or(-1, |i| i as i64 + 1)),
                    "firstrecord" => long(self.merge.first),
                    "lastrecord" => long(self.merge.last),
                    "datafields" | "fieldnames" => self.maybe_item(Node::MergeData, a),
                    "querystring" | "connectstring" => text(""),
                    "included" => boolean(!m.excluded.contains(&m.current)),
                    "type" => long(0),
                    "findrecord" => {
                        let t = a.need(0, "findtext")?.to_text()?.to_lowercase();
                        let field = a.text(1, "field")?.unwrap_or_default();
                        let found = active.iter().copied().find(|r| if field.is_empty() { m.records[*r].iter().any(|v| v.to_lowercase() == t) } else { merge::value_of(&m, *r, &field).to_lowercase() == t });
                        if let Some(r) = found {
                            self.merging().current = r;
                        }
                        boolean(found.is_some())
                    }
                    "close" => {
                        let m = self.merging();
                        (m.fields, m.records, m.source) = (Vec::new(), Vec::new(), String::new());
                        self.changed = true;
                        nothing()
                    }
                    "seterrorflags" | "setallincludedflags" => {
                        if a.flag(0, "included")?.unwrap_or(true) {
                            self.merging().excluded.clear();
                        } else {
                            let all = (0..m.records.len()).collect();
                            self.merging().excluded = all;
                        }
                        self.changed = true;
                        nothing()
                    }
                    _ => Err(RtError::no_member("MailMergeDataSource", name)),
                }
            }
            Node::MergeData => {
                let m = mm.ok_or_else(no_data)?;
                match name {
                    "count" => long(m.fields.len() as i64),
                    "item" | "" => match which(&self.plain(a.need(0, "index")?)?)? {
                        Which::At(i) => give(Node::MergeField(m.fields.get(i).ok_or_else(no_item)?.clone())),
                        Which::Name(k) => give(Node::MergeField(m.fields.iter().find(|f| f.to_lowercase() == k).ok_or_else(no_item)?.clone())),
                    },
                    _ => Err(RtError::no_member("MailMergeDataFields", name)),
                }
            }
            Node::MergeField(f) => {
                let m = mm.ok_or_else(no_data)?;
                match name {
                    "" | "value" => text(&merge::value_of(&m, m.current, f)),
                    "name" => text(f),
                    "index" => long(m.fields.iter().position(|x| x == f).map_or(0, |i| i as i64 + 1)),
                    _ => Err(RtError::no_member("MailMergeDataField", name)),
                }
            }
            Node::MergeFields => {
                let all = self.content();
                let mut list = self.places(&all, story::FIELD);
                list.retain(|p| matches!(self.inline_at(&StoryId::Main, *p), Some(Inline::Field { field }) if merge::is_merge_field(&field)));
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let i = item_at(&self.plain(a.need(0, "index")?)?, list.len())?;
                        give(Node::Field(self.span(&StoryId::Main, list[i], list[i] + 1)))
                    }
                    "add" | "addnext" | "addmergerec" | "addmergeseq" | "addif" => {
                        let at = self.span_arg(a.need(0, "range")?)?;
                        let field = match name {
                            "add" => format!("merge:{}", a.need(1, "name")?.to_text()?),
                            "addnext" => "mergenext".into(),
                            "addif" => {
                                let op = match a.int(2, "comparison")?.unwrap_or(0) { 0 => "=", 1 => "<>", 2 => "<", 3 => ">", 4 => "<=", 5 => ">=", 6 => "empty", _ => "notEmpty" };
                                merge::IfField { field: a.need(1, "mergefield")?.to_text()?.to_string(), op: op.into(), value: a.text(3, "compareto")?.unwrap_or_default(), then: a.text(5, "truetext")?.unwrap_or_default(), otherwise: a.text(7, "falsetext")?.unwrap_or_default() }.code()
                            }
                            _ => "mergerec".into(),
                        };
                        let (x, y) = at.at();
                        self.erase(&at.story, x, y)?;
                        let (x, y) = self.put_inline(&at.story, x, Inline::Field { field })?;
                        at.set(x, y);
                        self.merging();
                        give(Node::Field(self.span(&at.story, x, y)))
                    }
                    _ => Err(RtError::no_member("MailMergeFields", name)),
                }
            }
            _ => Err(RtError::new(438)),
        }
    }

    pub(super) fn merge_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        match (n, name) {
            (Node::Merge, "maindocumenttype") => {
                let k = v.to_i32()? as i64;
                self.guard()?;
                match KINDS.iter().find(|x| x.1 == k) {
                    Some(x) => self.merging().kind = x.0.into(),
                    None => self.doc.mail_merge = None,
                }
                self.changed = true;
            }
            (Node::Merge, "destination") => {
                let k = v.to_i32()? as i64;
                // 0 a new document, 1 the printer, 2 messages.
                if !(0..=2).contains(&k) {
                    return Err(not_here("MailMerge.Destination"));
                }
                self.merge.to = k;
            }
            (Node::Merge, "suppressblanklines" | "viewmailmergefieldcodes" | "highlightmergefields" | "showwizard") => {}
            (Node::Merge, "mailasattachment") => self.merge.mail.attach = v.to_bool()?,
            (Node::Merge, "mailformat") => self.merge.mail.plain = v.to_i32()? == 0,
            (Node::Merge, "mailsubject") => self.merge.mail.subject = v.to_text()?.to_string(),
            (Node::Merge, "mailaddressfieldname") => self.merge.mail.field = v.to_text()?.to_string(),
            (Node::MergeSource, "firstrecord") => self.merge.first = v.to_i32()? as i64,
            (Node::MergeSource, "lastrecord") => self.merge.last = v.to_i32()? as i64,
            (Node::MergeSource, "activerecord") => {
                let active = self.active();
                let m = self.merging();
                let here = active.iter().position(|r| *r == m.current).unwrap_or(0);
                // -1 none, -2 next, -3 previous, -4 first, -5 last.
                let i = match v.to_i32()? { -2 => here + 1, -3 => here.saturating_sub(1), -4 => 0, -5 => active.len().saturating_sub(1), k if k >= 1 => k as usize - 1, _ => return Ok(()) };
                if let Some(r) = active.get(i.min(active.len().saturating_sub(1))) {
                    m.current = *r;
                }
            }
            (Node::MergeSource, "included") => {
                let on = v.to_bool()?;
                let m = self.merging();
                let r = m.current;
                m.excluded.retain(|x| *x != r);
                if !on {
                    m.excluded.push(r);
                }
                self.changed = true;
            }
            (Node::MergeSource, "querystring") => {
                let t = v.to_text()?.to_string();
                let filters = where_of(&t)?;
                self.merging().filters = filters;
                self.changed = true;
            }
            _ => return Err(RtError::no_member(&n.type_name(), name)),
        }
        Ok(())
    }

    fn execute_merge(&mut self) -> Run<Outcome> {
        let active = self.active();
        if active.is_empty() {
            return Err(no_data());
        }
        let mut d = WordHost::document(self);
        // (The last record: -5 or -16 mean all.)
        let first = self.merge.first.max(1) as usize - 1;
        let last = if self.merge.last < 1 { active.len() } else { self.merge.last as usize };
        if let Some(m) = &mut d.mail_merge {
            m.excluded = (0..m.records.len()).filter(|r| !active.iter().enumerate().any(|(i, x)| x == r && i >= first && i < last)).collect();
        }
        if self.merge.to == 2 {
            return self.merge_messages(&d);
        }
        let merged = merge::merge(&d).map_err(|e| RtError::app(e.to_string()))?;
        let model = serde_json::to_value(&merged).map_err(|e| RtError::app(e.to_string()))?;
        if self.merge.to == 1 {
            return self.ask(json!({ "kind": "printModel", "model": model }), Pending::Nothing);
        }
        self.ask(json!({ "kind": "newDoc", "model": model }), Pending::Nothing)
    }

    /// One message for each record that takes part, to the address in its field.
    fn merge_messages(&mut self, d: &docscore::model::Document) -> Run<Outcome> {
        let app = |e: String| RtError::app(e);
        let Some(m) = &d.mail_merge else { return Err(no_data()) };
        let o = self.merge.mail.clone();
        if !m.fields.iter().any(|f| f.eq_ignore_ascii_case(&o.field)) {
            return Err(RtError::say(5, "MailAddressFieldName does not name a field of the data.", "MailAddressFieldName 이(가) 데이터의 필드 이름이 아닙니다."));
        }
        let records = merge::active_records(m);
        let mut messages = Vec::new();
        for r in records {
            let to = merge::value_of(m, r, &o.field);
            if to.trim().is_empty() {
                continue;
            }
            let mut one = d.clone();
            if let Some(m) = &mut one.mail_merge {
                m.excluded = (0..m.records.len()).filter(|x| *x != r).collect();
            }
            let one = merge::merge(&one).map_err(app)?;
            let mut x = json!({ "to": to.split([';', ',']).map(str::trim).filter(|t| !t.is_empty()).collect::<Vec<_>>(), "subject": o.subject });
            if o.attach {
                let data = docscore::export(&one, "docx").map_err(app)?;
                x["attachments"] = json!([{ "name": format!("{}.docx", if o.subject.is_empty() { "document" } else { &o.subject }), "data": base64::engine::general_purpose::STANDARD.encode(data) }]);
            } else {
                x["text"] = json!(one.plain_text());
                if !o.plain {
                    x["html"] = json!(docscore::to_html(&one));
                }
            }
            messages.push(x);
        }
        if messages.is_empty() {
            return Err(no_data());
        }
        self.ask(json!({ "kind": "mail", "messages": messages }), Pending::Nothing)
    }

    // ───────────────────────── other files

    pub(super) fn file_answer(answer: &Json) -> Run<(String, Vec<u8>)> {
        let data = answer["data"].as_str().and_then(|t| base64::engine::general_purpose::STANDARD.decode(t).ok());
        let data = data.ok_or_else(|| match answer["error"].as_str() {
            Some(e) => RtError::app(e.to_string()),
            None => RtError::say(5174, "The file could not be found.", "파일을 찾을 수 없습니다."),
        })?;
        Ok((answer["name"].as_str().unwrap_or("").to_string(), data))
    }

    pub(super) fn take_merge_data(&mut self, sql: &str, answer: &Json) -> Run<Outcome> {
        let (name, data) = Self::file_answer(answer)?;
        let quoted = sql.find(['`', '[']).and_then(|i| sql[i + 1..].split(['`', ']']).next()).map(|t| t.trim_end_matches('$').trim_matches('\'').trim_end_matches('$').to_string());
        let d = merge::read_data(&name, &data, quoted.as_deref()).map_err(|e| RtError::app(e.to_string()))?;
        let filters = where_of(sql)?;
        let m = self.merging();
        if m.kind.is_empty() {
            m.kind = "letters".into();
        }
        (m.source, m.fields, m.records, m.excluded, m.filters, m.current) = (name, d.fields, d.records, Vec::new(), filters, 0);
        self.merge = MergeRun { to: self.merge.to, mail: self.merge.mail.clone(), ..Default::default() };
        self.changed = true;
        nothing()
    }

    pub(super) fn take_file(&mut self, s: &S, sel: bool, part: &str, answer: &Json) -> Run<Outcome> {
        let (name, data) = Self::file_answer(answer)?;
        let mut other = docscore::import_with_password(&name, &data, "").map_err(|e| RtError::app(e.to_string()))?;
        let mut marks = story::take_marks(&mut other.blocks);
        let mut whole = true;
        if !part.is_empty() {
            // Only what a bookmark of the file holds.
            let (_, a, b) = marks.iter().find(|m| m.0.eq_ignore_ascii_case(part)).cloned().ok_or_else(no_item)?;
            (other.blocks, whole) = story::extract(&other.blocks, 0, a, b);
            marks.clear();
        }
        // Its notes and comments get names that are free here.
        let free = |taken: &dyn Fn(&str) -> bool, old: &str| if taken(old) { (2..).map(|n| format!("{old}-{n}")).find(|t| !taken(t)).unwrap_or_default() } else { old.to_string() };
        let mut names: HashMap<(u8, String), String> = HashMap::new();
        for n in &mut other.footnotes {
            let id = free(&|t| self.doc.footnotes.iter().any(|x| x.id == t), &n.id);
            names.insert((0, std::mem::replace(&mut n.id, id.clone())), id);
        }
        for n in &mut other.endnotes {
            let id = free(&|t| self.doc.endnotes.iter().any(|x| x.id == t), &n.id);
            names.insert((1, std::mem::replace(&mut n.id, id.clone())), id);
        }
        for c in &mut other.comments {
            let id = free(&|t| self.doc.comments.iter().any(|x| x.id == t), &c.id);
            names.insert((2, std::mem::replace(&mut c.id, id.clone())), id);
        }
        docscore::model::for_each_inline_mut(&mut other.blocks, &mut |x| match x {
            Inline::Note { id, endnote } => if let Some(n) = names.get(&(u8::from(*endnote), id.clone())) {
                *id = n.clone();
            },
            Inline::Text(r) if !r.marks.comment.is_empty() => if let Some(n) = names.get(&(2, r.marks.comment.clone())) {
                r.marks.comment = n.clone();
            },
            _ => {}
        });
        self.guard()?;
        // The sections of a file put into another text take the pages of this one.
        if s.story != StoryId::Main || self.table_part(&s.story, s.a.get(), 15).is_some() {
            other.blocks.retain(|b| !matches!(b, Block::SectionBreak { .. } | Block::PageBreak));
        }
        let (a, b) = s.at();
        self.erase(&s.story, a, b)?;
        let (x, y) = self.put_blocks(&s.story, a, other.blocks, whole)?;
        for style in other.styles {
            if !self.doc.styles.iter().any(|t| t.id == style.id) {
                self.doc.styles.push(style);
            }
        }
        self.doc.footnotes.append(&mut other.footnotes);
        self.doc.endnotes.append(&mut other.endnotes);
        self.doc.comments.append(&mut other.comments);
        if s.story == StoryId::Main {
            for (n, p, q) in marks {
                if !self.bookmarks.iter().any(|m| m.0.eq_ignore_ascii_case(&n)) {
                    let r = self.span(&StoryId::Main, (x + p).min(y), (x + q).min(y));
                    self.bookmarks.push((n, r));
                }
            }
        }
        s.set(if sel { y } else { x }, y);
        nothing()
    }
}

/// The rules of a query: … WHERE `City` = 'Seoul' AND Age > 20.
fn where_of(sql: &str) -> Run<Vec<MergeFilter>> {
    let Some(i) = sql.to_uppercase().find(" WHERE ") else { return Ok(Vec::new()) };
    let rest = &sql[i + 7..];
    let end = rest.to_uppercase().find(" ORDER BY ").unwrap_or(rest.len());
    let rest = rest[..end].replace(" and ", " AND ");
    if rest.to_uppercase().contains(" OR ") {
        return Err(not_here("OR"));
    }
    let bare = |t: &str| t.trim().trim_matches(['(', ')', ' ']).trim_matches(['`', '[', ']', '\'', '"']).to_string();
    rest.split(" AND ").map(|one| {
        let (op, at) = ["<>", "<=", ">=", "=", "<", ">"].iter().filter_map(|o| one.find(o).map(|p| (*o, p))).min_by_key(|x| (x.1, 2 - x.0.len())).ok_or_else(|| not_here(one))?;
        Ok(MergeFilter { field: bare(&one[..at]), op: op.into(), value: bare(&one[at + op.len()..]), ..Default::default() })
    }).collect()
}
