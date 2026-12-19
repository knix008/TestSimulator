//! Range: its text, moving it, putting things in, and the collections of paragraphs, words…

use super::*;
use crate::textrange;
use docscore::model::{Inline, PageSetup};

/// Line and screen movement go by paragraphs and manual line breaks: there are no laid out lines here.
const SCREEN: i64 = 20;
const FORWARD: i64 = 1_073_741_823;

impl WordHost {
    // ───────────────────────── units

    /// The table part a place is in: the stretch of the whole table (15), the row (10) or the cell (12).
    pub(super) fn table_part(&mut self, id: &StoryId, at: usize, unit: i64) -> Option<(usize, usize)> {
        let ix = self.ix(id);
        let k = ix.leaf(at);
        let path = ix.leaves[k].path.clone();
        // A paragraph in a cell: table, row, cell, block; a row's end: table, row.
        let deep = match path.len() {
            0 | 1 => return None,
            n if n % 3 == 2 => n - 2,
            n => n - 4,
        };
        let part: &[u32] = match unit {
            15 => &path[..deep + 1],
            10 => &path[..deep + 2],
            _ if path.len() < deep + 3 => return None,
            _ => &path[..deep + 3],
        };
        let first = ix.leaves[..=k].iter().rposition(|l| !l.path.starts_with(part)).map_or(0, |i| i + 1);
        let last = ix.leaves[k..].iter().position(|l| !l.path.starts_with(part)).map_or(ix.leaves.len(), |i| k + i);
        Some((ix.leaves[first].start, ix.leaves[last - 1].end()))
    }

    /// The unit a place is in.
    pub(super) fn unit_at(&mut self, id: &StoryId, at: usize, unit: i64) -> Run<(usize, usize)> {
        let ix = self.ix(id);
        let at = at.min(ix.len() - 1);
        let l = ix.leaves[ix.leaf(at)].clone();
        let inside = |list: Vec<(usize, usize)>| list.into_iter().map(|(a, b)| (l.start + a, l.start + b)).find(|(_, b)| at < *b).unwrap_or((l.start, l.end()));
        Ok(match unit {
            1 => (at, at + 1),
            2 => inside(textrange::words(&ix.text[l.start..l.end()])),
            3 => inside(textrange::sentences(&ix.text[l.start..l.end()])),
            4 => (l.start, l.end()),
            5 if *id == StoryId::Main && self.layout.as_ref().is_some_and(|l| !l.lines.is_empty()) => self.line_at(at).unwrap_or((l.start, l.end())),
            5 => {
                let a = ix.text[l.start..at].iter().rposition(|c| *c == '\u{b}').map_or(l.start, |i| l.start + i + 1);
                let b = ix.text[at..l.end()].iter().position(|c| *c == '\u{b}').map_or(l.end(), |i| at + i + 1);
                (a, b)
            }
            6 => (0, ix.len()),
            8 => {
                let b = self.section_starts();
                let i = b.partition_point(|s| *s <= at) - 1;
                (b[i], b.get(i + 1).copied().unwrap_or(ix.len()))
            }
            10 | 12 | 15 => self.table_part(id, at, unit).ok_or_else(no_table)?,
            _ => return Err(RtError::say(4120, "This unit does not work here.", "이 단위는 여기서 쓸 수 없습니다.")),
        })
    }

    /// Where each section begins.
    pub(super) fn section_starts(&mut self) -> Vec<usize> {
        let ix = self.ix(&StoryId::Main);
        let blocks = &self.doc.blocks;
        let mut out = vec![0];
        out.extend(ix.leaves.iter().filter(|l| l.path.len() == 1 && l.kind == LeafKind::Other && matches!(blocks.get(l.path[0] as usize), Some(Block::SectionBreak { .. }))).map(|l| l.end()));
        out
    }
    pub(super) fn section_of(&mut self, at: usize) -> usize {
        self.section_starts().partition_point(|x| *x <= at) - 1
    }

    /// Goes `n` units on or back; gives the place and how many it went.
    pub(super) fn travel(&mut self, id: &StoryId, mut at: usize, unit: i64, n: i64, limit: usize) -> Run<(usize, i64)> {
        let (unit, n) = if unit == 7 { (5, n * SCREEN) } else { (unit, n) };
        let mut went = 0;
        while went < n.abs() {
            let to = if n > 0 {
                if at >= limit {
                    break;
                }
                self.unit_at(id, at, unit)?.1.min(limit)
            } else {
                if at == 0 {
                    break;
                }
                let (a, _) = self.unit_at(id, at, unit)?;
                if a < at { a } else { self.unit_at(id, at - 1, unit)?.0 }
            };
            if to == at {
                break;
            }
            at = to;
            went += 1;
        }
        Ok((at, if n < 0 { -went } else { went }))
    }

    /// The words, sentences or characters of a stretch.
    pub(super) fn pieces_of(&mut self, s: &S, unit: Unit) -> Rc<Vec<(usize, usize)>> {
        let (a, b) = s.at();
        if let Some((v, id, x, y, u, list)) = &self.pieces {
            if (*v, *x, *y, *u) == (self.version, a, b, unit) && *id == s.story {
                return list.clone();
            }
        }
        let ix = self.ix(&s.story);
        let t = &ix.text[a.min(ix.len())..b.min(ix.len())];
        let moved = |list: Vec<(usize, usize)>| list.into_iter().map(|(x, y)| (a + x, a + y)).collect::<Vec<_>>();
        let list = Rc::new(match unit {
            Unit::Char => (0..t.len().max(1)).map(|i| (a + i, a + i + 1)).collect(),
            Unit::Word => moved(textrange::words(t)),
            Unit::Sentence => moved(textrange::sentences(t)),
        });
        self.pieces = Some((self.version, s.story.clone(), a, b, unit, list.clone()));
        list
    }

    pub(super) fn page_of(&mut self, id: &StoryId, at: usize) -> i64 {
        if *id != StoryId::Main {
            return 1;
        }
        if let Some(p) = self.page_at(at) {
            return p;
        }
        let ix = self.ix(id);
        let block = ix.leaves[ix.leaf(at)].path[0] as usize;
        match self.pages.get(block).or(self.pages.last()) {
            Some(p) => *p as i64,
            // Never laid out: by the page breaks.
            None => 1 + self.doc.blocks[..block].iter().filter(|b| matches!(b, Block::PageBreak) || matches!(b, Block::SectionBreak { .. })).count() as i64,
        }
    }

    // ───────────────────────── Range

    pub(super) fn range_call(&mut self, s: &S, sel: bool, name: &str, a: Args) -> Run<Outcome> {
        let (from, to) = s.at();
        let id = s.story.clone();
        let look = Look::Span(s.clone());
        match name {
            "" | "text" => text(&self.text_of(&id, from, to)),
            "start" => long(from as i64),
            "end" => long(to as i64),
            "storylength" => long(self.ix(&id).len() as i64),
            "storytype" => long(match &id {
                StoryId::Main => 1,
                StoryId::Box(_) => 5,
                StoryId::Foot(_) => 2,
                StoryId::End(_) => 3,
                StoryId::Header(k) => [7, 10, 6][(*k).clamp(1, 3) as usize - 1],
                StoryId::Own(_, false, k) => [7, 10, 6][(*k).clamp(1, 3) as usize - 1],
                StoryId::Own(_, true, k) => [9, 11, 8][(*k).clamp(1, 3) as usize - 1],
                StoryId::Footer(k) => [9, 11, 8][(*k).clamp(1, 3) as usize - 1],
            }),
            "duplicate" | "formattedtext" => give(Node::Range(self.span(&id, from, to))),
            "range" if sel => give(Node::Range(self.span(&id, from, to))),
            "characters" => self.maybe_item(Node::Units(s.clone(), Unit::Char), a),
            "words" => self.maybe_item(Node::Units(s.clone(), Unit::Word), a),
            "sentences" => self.maybe_item(Node::Units(s.clone(), Unit::Sentence), a),
            "listparagraphs" => self.lists(s, false, a),
            "paragraphs" => self.maybe_item(Node::Paras(s.clone()), a),
            "tables" => self.maybe_item(Node::Tables(s.clone()), a),
            "bookmarks" => self.maybe_item(Node::Bookmarks(Some(s.clone())), a),
            "fields" => self.maybe_item(Node::Fields(s.clone()), a),
            "hyperlinks" => self.maybe_item(Node::Links(s.clone()), a),
            "inlineshapes" => self.maybe_item(Node::Pictures(s.clone()), a),
            "footnotes" | "endnotes" => self.maybe_item(Node::Notes(s.clone(), name == "endnotes"), a),
            "contentcontrols" => self.maybe_item(Node::Controls(s.clone()), a),
            "comments" => self.maybe_item(Node::Comments, a),
            "revisions" => self.maybe_item(Node::Revisions(s.clone()), a),
            "sections" => {
                if a.is_empty() {
                    return give(Node::Sections);
                }
                let i = self.plain(a.need(0, "index")?)?.to_i32()? - 1 + self.section_of(from) as i32;
                self.part_call(&Node::Sections, "item", Args::of(vec![Value::Long(i + 1)]))
            }
            "pagesetup" => give(Node::PageSetup(Some(self.section_of(from)))),
            "font" => give(Node::Font(look)),
            "paragraphformat" => give(Node::ParaFormat(look)),
            "listformat" => give(Node::ListFormat(s.clone())),
            "style" | "paragraphstyle" => self.look_call(&Node::ParaFormat(look), "style", a),
            "bold" | "italic" | "underline" => self.look_call(&Node::Font(look), name, a),
            "highlightcolorindex" => {
                let m = self.marks_of(&id, from, to);
                let same = m.iter().all(|x| x.highlight == m[0].highlight);
                long(if same { look::highlight_index(&m[0].highlight) } else { UNDEFINED })
            }
            "shading" => give(Node::Shading(Frame::Text(s.clone()))),
            "borders" => self.maybe_item(Node::Borders(Frame::Text(s.clone())), a),
            "find" => {
                if s.find.get() == usize::MAX {
                    s.find.set(self.finds.len());
                    self.finds.push(Finder::default());
                }
                give(Node::Find(s.clone(), if sel { 0 } else { s.find.get() }))
            }
            "cells" | "rows" | "columns" => {
                let Some((x, y)) = self.table_part(&id, from, 15) else { return Err(no_table()) };
                let t = self.span(&id, x, y);
                let (r, c) = self.cell_of(&t, from).unwrap_or((0, 0));
                let inside = |p: Option<(usize, usize)>| p.is_some_and(|(x, y)| from >= x && to <= y);
                let one = inside(self.table_part(&id, from, 12));
                let row = one || inside(self.table_part(&id, from, 10));
                self.maybe_item(
                    match name {
                        "rows" if row => Node::Row(t, r),
                        "rows" => Node::Rows(t),
                        "columns" if one => Node::Col(t, c),
                        "columns" => Node::Cols(t),
                        _ => Node::Cells(t, row.then_some(r), one.then_some(c)),
                    },
                    a,
                )
            }
            "insertafter" => {
                // After a cell's end means before it; after the last end of the text too.
                let ix = self.ix(&id);
                let closed = to > from && ix.text.get(to - 1) == Some(&story::CELL) || to >= ix.len();
                let at = if closed { to.max(1) - 1 } else { to };
                drop(ix);
                let like = (at > from).then(|| self.marks_of(&id, at - 1, at).into_iter().next()).flatten();
                let t = self.plain(a.need(0, "text")?)?.to_text()?;
                let (x, y) = self.put_in(&id, at, &t, like)?;
                s.set(from.min(x), if closed { to + (y - x) } else { y });
                nothing()
            }
            "insertbefore" => {
                let t = self.plain(a.need(0, "text")?)?.to_text()?;
                let (x, y) = self.put_in(&id, from, &t, None)?;
                s.set(x, (y - x) + to.max(x));
                nothing()
            }
            "insertparagraphafter" => {
                let ix = self.ix(&id);
                let at = if to > from && matches!(ix.text[to - 1], '\r' | story::CELL) { to - 1 } else { to };
                drop(ix);
                let (x, y) = self.put_in(&id, at, "\r", None)?;
                s.set(from, to.max(x) + (y - x));
                nothing()
            }
            "insertparagraphbefore" => {
                let (x, y) = self.put_in(&id, from, "\r", None)?;
                s.set(x, to.max(x) + (y - x));
                nothing()
            }
            "insertparagraph" => {
                self.put_text(s, "\r")?;
                self.after(s, sel);
                nothing()
            }
            "insertbreak" => {
                let kind = a.int(0, "type")?.unwrap_or(7);
                self.erase(&id, from, to)?;
                let (_, y) = self.break_at(&id, from, kind)?;
                s.set(y, y);
                nothing()
            }
            "insertsymbol" => {
                let n = a.need(0, "characternumber")?.to_i32()?;
                let c = char::from_u32(if n < 0 { (n + 65536) as u32 } else { n as u32 }).ok_or_else(|| RtError::new(5))?;
                let font = a.text(1, "font")?;
                self.put_text(s, &c.to_string())?;
                if let Some(f) = font {
                    let (x, y) = s.at();
                    self.format_text(&id, x, y, &mut |m| m.font = f.clone())?;
                }
                self.after(s, sel);
                nothing()
            }
            "insertdatetime" => {
                let korean = vba::run::korean();
                let pattern = a.text(0, "datetimeformat")?;
                if a.flag(1, "insertasfield")?.unwrap_or(false) && pattern.is_none() {
                    self.erase(&id, from, to)?;
                    let (x, y) = self.put_inline(&id, from, Inline::Field { field: "date".into() })?;
                    s.set(if sel { y } else { x }, y);
                    return nothing();
                }
                // These patterns write months as M and minutes as m.
                let pattern = pattern.map(|p| p.replace('m', "n").replace('M', "m")).unwrap_or_else(|| if korean { "yyyy-mm-dd" } else { "m/d/yyyy" }.into());
                let t = vba::run::format::format(&Value::Date(vba::run::clock()), &pattern, if korean { "ko" } else { "en" }, 1, 1)?;
                self.put_text(s, &t)?;
                self.after(s, sel);
                nothing()
            }
            "insertfile" => {
                self.guard()?;
                let path = a.need(0, "filename")?.to_text()?.to_string();
                let part = a.text(1, "range")?.unwrap_or_default();
                let at = if sel { self.selection.clone() } else { s.clone() };
                self.ask(json!({ "kind": "bytes", "path": path }), Pending::File(at, sel, part))
            }
            "insertcaption" => {
                let label = match a.get(0, "label") {
                    Some(v) if v.is_numeric() => match v.to_i32()? { -2 => "Table", -3 => "Equation", _ => "Figure" }.to_string(),
                    Some(v) => v.to_text()?.to_string(),
                    None => "Figure".into(),
                };
                let title = a.text(1, "title")?.unwrap_or_default();
                let ix = self.ix(&id);
                let at = ix.leaves[ix.leaf(from)].end() - 1;
                drop(ix);
                let (x, _) = self.put_in(&id, at, "\r", None)?;
                self.put_in(&id, x + 1, &title, None)?;
                self.put_inline(&id, x + 1, Inline::Field { field: format!("seq:{label}:1") })?;
                self.put_in(&id, x + 1, &format!("{label} "), None)?;
                self.format_paras(&id, x + 1, x + 1, &mut |p| {
                    p.style = "caption".into();
                    p.list = None;
                })?;
                let counted = match docscore::export::number_captions(&self.doc) {
                    std::borrow::Cow::Owned(d) => Some(d.blocks),
                    _ => None,
                };
                if let Some(b) = counted {
                    self.doc.blocks = b;
                }
                nothing()
            }
            "delete" => {
                let n = a.int(1, "count")?.unwrap_or(1);
                let (x, y) = if from < to {
                    (from, to)
                } else if n == 0 {
                    return long(0);
                } else {
                    let len = self.ix(&id).len();
                    let (p, _) = self.travel(&id, from, a.int(0, "unit")?.unwrap_or(1), n, len)?;
                    (p.min(from), p.max(from))
                };
                self.erase(&id, x, y)?;
                let x = x.min(self.ix(&id).len() - 1);
                s.set(x, x);
                long(n)
            }
            "copy" | "cut" => {
                if from == to {
                    return Err(RtError::say(4605, "There is no text to copy.", "복사할 텍스트가 없습니다."));
                }
                self.copied = Some(story::extract(self.blocks(&id), 0, from, to));
                if name == "cut" {
                    self.erase(&id, from, to)?;
                    s.set(from, from);
                }
                nothing()
            }
            "paste" | "pasteandformat" | "pastespecial" | "pasteappendtable" => {
                let Some((list, whole)) = self.copied.clone() else {
                    return Err(RtError::say(4605, "The macro has not copied anything yet: there is nothing to paste.", "매크로에서 아직 복사한 것이 없어 붙여 넣을 내용이 없습니다."));
                };
                let plain = (name == "pasteandformat" && a.int(0, "type")? == Some(22)) || (name == "pastespecial" && matches!(a.int(4, "datatype")?, Some(2 | 22)));
                self.erase(&id, from, to)?;
                let (x, y) = if plain {
                    let ix = Index::new(&list);
                    let t: String = ix.text[..ix.len() - usize::from(!whole)].iter().map(|c| if *c == story::CELL { '\t' } else { *c }).collect();
                    self.put_in(&id, from, &t, None)?
                } else {
                    self.put_blocks(&id, from, list, whole)?
                };
                s.set(if sel { y } else { x }, y);
                nothing()
            }
            "select" => {
                self.selection = self.span(&id, from, to);
                self.from_end = false;
                nothing()
            }
            "collapse" => {
                let last = self.ix(&id).len() - 1;
                let p = if a.int(0, "direction")?.unwrap_or(1) == 1 { from } else if sel { to.min(last) } else { to };
                s.set(p, p);
                nothing()
            }
            "expand" => {
                let unit = a.int(0, "unit")?.unwrap_or(2);
                let (x, _) = self.unit_at(&id, from, unit)?;
                let (_, y) = self.unit_at(&id, to.max(from + 1) - 1, unit)?;
                let (x, y) = (x.min(from), y.max(to));
                s.set(x, y);
                long((from - x + y - to) as i64)
            }
            "wholestory" => {
                let n = self.ix(&id).len();
                s.set(0, n);
                nothing()
            }
            "move" | "movestart" | "moveend" => {
                let unit = a.int(0, "unit")?.unwrap_or(1);
                let n = a.int(1, "count")?.unwrap_or(1);
                let len = self.ix(&id).len();
                let (x, y, went) = match name {
                    "movestart" => {
                        let (p, w) = self.travel(&id, from, unit, n, len)?;
                        (p, to.max(p), w)
                    }
                    "moveend" => {
                        let (p, w) = self.travel(&id, to, unit, n, len)?;
                        (from.min(p), p, w)
                    }
                    _ => {
                        let start = if n > 0 { to } else { from };
                        // From a stretch that ends with a unit, its end is the first step.
                        let edge = n > 0 && from < to && self.unit_at(&id, start - 1, unit)?.1 == start;
                        let (p, w) = self.travel(&id, start, unit, n - i64::from(edge), len - 1)?;
                        (p, p, w + i64::from(edge))
                    }
                };
                s.set(x, y);
                long(went)
            }
            "startof" | "endof" => {
                let unit = a.int(0, "unit")?.unwrap_or(2);
                let extend = a.int(1, "extend")?.unwrap_or(0) == 1;
                if name == "startof" {
                    let (x, _) = self.unit_at(&id, from, unit)?;
                    s.set(x, if extend { to } else { x });
                    long(x as i64 - from as i64)
                } else {
                    let (_, y) = self.unit_at(&id, to.max(from + 1) - 1, unit)?;
                    s.set(if extend { from } else { y }, y);
                    long(y as i64 - to as i64)
                }
            }
            "movewhile" | "moveuntil" | "movestartwhile" | "movestartuntil" | "moveendwhile" | "moveenduntil" => {
                let set = a.need(0, "cset")?.to_text()?.to_string();
                let n = a.int(1, "count")?.unwrap_or(FORWARD);
                let until = name.ends_with("until");
                let ix = self.ix(&id);
                let has = |p: usize| ix.text.get(p).is_some_and(|c| set.contains(*c));
                let start = if name.starts_with("moveend") || (n > 0 && !name.starts_with("movestart")) { to } else { from };
                let mut p = start;
                let mut left = n.unsigned_abs();
                while left > 0 && (if n > 0 { p < ix.len() } else { p > 0 }) && has(if n > 0 { p } else { p - 1 }) != until {
                    p = if n > 0 { p + 1 } else { p - 1 };
                    left -= 1;
                }
                // Until a character that is not there: nothing moves.
                let p = if until && left > 0 && (if n > 0 { p >= ix.len() } else { p == 0 }) { start } else { p };
                if name.starts_with("movestart") {
                    s.set(p, to.max(p));
                } else if name.starts_with("moveend") {
                    s.set(from.min(p), p);
                } else {
                    s.set(p, p);
                }
                long(p as i64 - start as i64)
            }
            "setrange" => {
                let len = self.ix(&id).len() as i64;
                let x = a.int(0, "start")?.ok_or_else(|| RtError::new(449))?.clamp(0, len) as usize;
                let y = a.int(1, "end")?.ok_or_else(|| RtError::new(449))?.clamp(0, len) as usize;
                s.set(x.min(y), x.max(y));
                nothing()
            }
            "next" | "previous" => {
                let unit = a.int(0, "unit")?.unwrap_or(1);
                let len = self.ix(&id).len();
                let on = name == "next";
                let mut cur = if on { self.unit_at(&id, to.max(from + 1) - 1, unit)? } else { self.unit_at(&id, from, unit)? };
                for _ in 0..a.int(1, "count")?.unwrap_or(1).max(1) {
                    if if on { cur.1 >= len } else { cur.0 == 0 } {
                        return done(Value::Object(None));
                    }
                    cur = self.unit_at(&id, if on { cur.1 } else { cur.0 - 1 }, unit)?;
                }
                give(Node::Range(self.span(&id, cur.0, cur.1)))
            }
            "goto" => {
                let r = self.go_to(s, &a)?;
                if sel {
                    let (x, y) = r.at();
                    self.selection = self.span(&r.story, x, y);
                }
                give(Node::Range(r))
            }
            "inrange" => {
                let o = self.span_arg(a.need(0, "range")?)?;
                boolean(o.story == id && o.a.get() <= from && to <= o.b.get())
            }
            "isequal" => {
                let o = self.span_arg(a.need(0, "range")?)?;
                boolean(o.story == id && o.at() == (from, to))
            }
            "instory" => {
                let o = self.span_arg(a.need(0, "range")?)?;
                boolean(o.story == id)
            }
            "isendofrowmark" => {
                let ix = self.ix(&id);
                boolean(ix.leaves[ix.leaf(from)].kind == LeafKind::RowEnd)
            }
            "information" => self.information(s, a.need(0, "type")?.to_i32()?),
            "computestatistics" => {
                self.statistic_of(s, a.need(0, "statistic")?.to_i32()?)
            }
            "case" => long(UNDEFINED),
            "converttotable" => self.to_table(s, &a),
            "sort" | "sortascending" | "sortdescending" => {
                let down = name == "sortdescending" || a.int(3, "sortorder")? == Some(1);
                let header = a.flag(0, "excludeheader")?.unwrap_or(false);
                let field = a.get(1, "fieldnumber").map(|v| field_number(&v)).transpose()?.unwrap_or(1);
                let kind = a.int(2, "sortfieldtype")?.unwrap_or(0);
                match self.table_part(&id, from, 15) {
                    Some((x, y)) => {
                        let t = self.span(&id, x, y);
                        self.sort_table(&t, header, &[(field, kind, down)])?;
                    }
                    None => self.sort_paras(&id, from, to, header, kind, down)?,
                }
                nothing()
            }
            "languageid" | "languageidfareast" => long(match self.doc.meta.language.get(..2) {
                Some("ko") => 1042,
                Some("ja") => 1041,
                Some("zh") => 2052,
                Some("de") => 1031,
                Some("fr") => 1036,
                _ => 1033,
            }),
            "noproofing" => long(0),
            "spellingchecked" | "grammarchecked" => boolean(true),
            "clearformatting" | "clearcharacterdirectformatting" | "clearcharacterallformatting" | "clearcharacterstyle" | "clearparagraphdirectformatting" | "clearparagraphallformatting" => {
                if !name.contains("paragraph") {
                    self.format_text(&id, from, to, &mut look::clear_marks)?;
                }
                if name == "clearformatting" || name.contains("paragraph") {
                    let all = name != "clearparagraphdirectformatting";
                    self.format_paras(&id, from, to, &mut |p| look::clear_para(p, all))?;
                }
                nothing()
            }
            "printout" => self.ask(json!({ "kind": "print" }), Pending::Nothing),
            _ => Err(RtError::no_member(if sel { "Selection" } else { "Range" }, name)),
        }
    }

    /// The selection stands after what it put in; a range holds it.
    fn after(&self, s: &S, sel: bool) {
        if sel {
            s.set(s.b.get(), s.b.get());
        }
    }

    pub(super) fn range_put(&mut self, s: &S, name: &str, v: Value) -> Run<()> {
        let (from, to) = s.at();
        let id = s.story.clone();
        match name {
            "" | "text" => {
                let t = self.plain(v)?.to_text()?;
                self.put_text(s, &t)
            }
            "start" | "end" => {
                let p = v.to_i32()?.clamp(0, self.ix(&id).len() as i32) as usize;
                if name == "start" {
                    s.set(p, to.max(p));
                } else {
                    s.set(from.min(p), p);
                }
                Ok(())
            }
            "font" => self.copy_look(&Node::Font(Look::Span(s.clone())), v),
            "paragraphformat" => self.copy_look(&Node::ParaFormat(Look::Span(s.clone())), v),
            "style" => self.look_put(&Node::ParaFormat(Look::Span(s.clone())), "style", v),
            "bold" | "italic" | "underline" => self.look_put(&Node::Font(Look::Span(s.clone())), name, v),
            "highlightcolorindex" => {
                let c = look::highlight_color(v.to_i32()? as i64)?;
                self.format_text(&id, from, to, &mut |m| m.highlight = c.clone())
            }
            "case" => {
                let kind = match v.to_i32()? { 0 => 2, 1 => 3, 2 => 4, 4 => 1, _ => 5 };
                let ix = self.ix(&id);
                let t: String = ix.text[from..to].iter().collect();
                drop(ix);
                let changed: Vec<char> = textrange::change_case(&t, kind).chars().collect();
                if changed.len() != to - from {
                    return Err(not_here("Case"));
                }
                self.recase(&id, from, &changed)
            }
            "formattedtext" => {
                let o = self.span_arg(v)?;
                let (x, y) = o.at();
                let (list, whole) = story::extract(self.blocks(&o.story), 0, x, y);
                self.erase(&id, from, to)?;
                let (x, y) = self.put_blocks(&id, from, list, whole)?;
                s.set(x, y);
                Ok(())
            }
            "languageid" | "languageidfareast" | "noproofing" | "spellingchecked" | "grammarchecked" | "showall" => Ok(()),
            _ => Err(RtError::no_member("Range", name)),
        }
    }

    /// The same number of letters in their place: their looks stay.
    fn recase(&mut self, id: &StoryId, from: usize, t: &[char]) -> Run<()> {
        self.guard()?;
        let ix = self.ix(id);
        let to = from + t.len();
        let blocks = self.blocks(id);
        for i in ix.paras_in(from, to) {
            let l = ix.para(i);
            let Some(p) = story::para_mut(blocks, &l.path) else { continue };
            let mut pos = l.start;
            for x in &mut p.inlines {
                let n = story::inline_len(x);
                if let Inline::Text(r) = x {
                    r.text = r.text.chars().enumerate().map(|(k, c)| if (from..to).contains(&(pos + k)) { t[pos + k - from] } else { c }).collect();
                }
                pos += n;
            }
        }
        self.index.remove(id);
        self.touch();
        Ok(())
    }

    /// A break at a place: 6 line, 7 page, 8 column, 2‥5 a section.
    pub(super) fn break_at(&mut self, id: &StoryId, at: usize, kind: i64) -> Run<(usize, usize)> {
        match kind {
            6 | 9..=11 => self.put_in(id, at, "\u{b}", None),
            7 => self.put_in(id, at, "\u{c}", None),
            8 => self.put_in(id, at, "\u{e}", None),
            2..=5 => {
                if *id != StoryId::Main || self.table_part(id, at, 15).is_some() {
                    return Err(RtError::say(4605, "A section break cannot stand here.", "여기에는 구역 나누기를 넣을 수 없습니다."));
                }
                let i = self.section_of(at);
                let page = self.page_setup(i).clone();
                let r = self.put_blocks(id, at, vec![Block::SectionBreak { page }], true)?;
                self.page_setup(i + 1).continuous = kind == 3;
                Ok(r)
            }
            _ => Err(RtError::new(5)),
        }
    }
    /// The page setup of a section: each break holds that of the section before it.
    pub(super) fn page_setup(&mut self, i: usize) -> &mut PageSetup {
        let at = self.doc.blocks.iter().enumerate().filter(|(_, b)| matches!(b, Block::SectionBreak { .. })).nth(i).map(|(k, _)| k);
        match at.map(|k| &mut self.doc.blocks[k]) {
            Some(Block::SectionBreak { page }) => page,
            _ => &mut self.doc.page,
        }
    }

    /// A number about a stretch: words, lines, pages…
    pub(super) fn statistic_of(&mut self, s: &S, kind: i32) -> Run<Outcome> {
        let (from, to) = s.at();
        if matches!(kind, 1 | 2) && s.story == StoryId::Main {
            let whole = from == 0 && to >= self.ix(&s.story).len();
            if kind == 1 {
                let n = match self.lines_between(from, to) {
                    Some(n) => n,
                    // Never laid out: paragraphs and manual line ends.
                    None => self.ix(&s.story).text[from..to].iter().filter(|c| matches!(**c, '\r' | '\u{b}' | story::CELL)).count(),
                };
                return long(n as i64);
            }
            if !whole {
                return long(self.page_of(&s.story, to.max(from + 1) - 1) - self.page_of(&s.story, from) + 1);
            }
        }
        let (blocks, _) = story::extract(self.blocks(&s.story), 0, from, to);
        self.statistic(&blocks, kind)
    }

    pub(super) fn statistic(&mut self, blocks: &[Block], kind: i32) -> Run<Outcome> {
        let d = Document { blocks: blocks.to_vec(), ..Default::default() };
        let st = docscore::model::stats(&d);
        long(match kind {
            0 => st.words,
            2 => self.page_count.max(1) as usize,
            3 => st.characters_no_spaces,
            4 => st.paragraphs,
            5 => st.characters,
            _ => return Err(not_here("wdStatisticLines")),
        } as i64)
    }

    fn information(&mut self, s: &S, kind: i32) -> Run<Outcome> {
        let (from, to) = s.at();
        let id = s.story.clone();
        let end = to.max(from + 1) - 1;
        let cell = |h: &mut WordHost, at: usize| {
            let (x, y) = h.table_part(&id, at, 15)?;
            let t = h.span(&id, x, y);
            h.cell_of(&t, at).map(|(r, c)| (t, r, c))
        };
        match kind {
            1 => {
                let first = self.page_setup(0).start_number.max(1) as i64;
                long(self.page_of(&id, end) + first - 1)
            }
            3 => long(self.page_of(&id, end)),
            10 => match self.line_number(from).filter(|_| id == StoryId::Main) {
                Some(n) => long(n),
                None => long(-1),
            },
            19 => long(100),
            20..=23 | 27 => long(0),
            24 => boolean(self.track),
            25 | 35 | 36 => boolean(match &id { StoryId::Foot(_) => kind != 36, StoryId::End(_) => kind != 35, _ => false }),
            26 | 34 | 37 => boolean(false),
            28 => boolean(matches!(id, StoryId::Header(_) | StoryId::Footer(_) | StoryId::Own(..))),
            31 => {
                let ix = self.ix(&id);
                boolean(ix.leaves[ix.leaf(from)].kind == LeafKind::RowEnd)
            }
            38 => boolean(false),
            2 => long(self.section_of(end) as i64 + 1),
            4 => long(self.page_count.max(1) as i64),
            9 => {
                let (a, _) = self.unit_at(&id, from, 5)?;
                long((from - a) as i64 + 1)
            }
            12 => boolean(self.table_part(&id, from, 15).is_some()),
            13 | 14 => long(cell(self, if kind == 13 { from } else { end }).map_or(-1, |c| c.1 as i64 + 1)),
            16 | 17 => long(cell(self, if kind == 16 { from } else { end }).map_or(-1, |c| c.2 as i64 + 1)),
            15 | 18 => match cell(self, from) {
                Some((t, ..)) => {
                    let (r, c) = self.table_size(&t)?;
                    long(if kind == 15 { r } else { c } as i64)
                }
                None => long(-1),
            },
            _ => Err(not_here(&format!("Information({kind})"))),
        }
    }

    /// GoTo: a bookmark, page, section, table, heading, note, field or picture.
    pub(super) fn go_to(&mut self, s: &S, a: &Args) -> Run<S> {
        let what = a.int(0, "what")?.unwrap_or(1);
        let which = a.int(1, "which")?;
        let count = (a.int(2, "count")?.unwrap_or(1) - 1).max(0) as usize;
        let name = a.get(3, "name").map(|v| v.to_text()).transpose()?;
        let main = StoryId::Main;
        if what == -1 {
            return self.bookmark(&name.ok_or_else(|| RtError::new(449))?);
        }
        let here = s.a.get();
        let ix = self.ix(&main);
        let of = |c: char| ix.text.iter().enumerate().filter(|(_, x)| **x == c).map(|(i, _)| i).collect::<Vec<usize>>();
        let list: Vec<usize> = match what {
            0 => self.section_starts(),
            1 => {
                let (mut last, mut out) = (0, Vec::new());
                // Where they begin as laid out, else the paragraphs that begin on another page.
                for p in self.line_starts().unwrap_or_default() {
                    let n = self.page_of(&main, p);
                    if n > last {
                        out.push(p);
                        last = n;
                    }
                }
                let plain = last == 0;
                for l in ix.leaves.iter().filter(|_| plain) {
                    let p = self.page_of(&main, l.start);
                    if p != last {
                        out.push(l.start);
                        last = p;
                    }
                }
                out
            }
            2 => self.tables_in(&main, 0, ix.len()).into_iter().map(|t| t.0).collect(),
            3 => self.line_starts().unwrap_or_else(|| (0..ix.paras.len()).map(|i| ix.para(i).start).collect()),
            4 | 5 => of(story::NOTE),
            7 => of(story::FIELD),
            8 => of(story::PICTURE),
            11 => {
                let b = self.blocks(&main);
                (0..ix.paras.len()).filter(|&i| story::para(b, &ix.para(i).path).is_some_and(|p| p.heading_level().is_some())).map(|i| ix.para(i).start).collect()
            }
            _ => return Err(not_here("GoTo")),
        };
        let number = name.as_ref().and_then(|n| n.trim().parse::<i64>().ok());
        let at = match (which, number) {
            (_, Some(n)) => list.get((n - 1).max(0) as usize).copied(),
            (Some(-1), _) => list.last().copied(),
            (Some(2), _) => list.iter().copied().filter(|p| *p > here).nth(count),
            (Some(3), _) => list.iter().rev().copied().filter(|p| *p < here).nth(count),
            _ => list.get(count).copied(),
        };
        let at = at.or(if what == 1 { list.last().copied() } else { None }).unwrap_or(here);
        Ok(self.span(&main, at, at))
    }

    fn sort_paras(&mut self, id: &StoryId, from: usize, to: usize, header: bool, kind: i64, down: bool) -> Run<()> {
        let ix = self.ix(id);
        let range = ix.paras_in(from, to);
        let paths: Vec<story::Path> = range.skip(usize::from(header)).map(|i| ix.para(i).path.clone()).collect();
        let (Some(first), Some(last)) = (paths.first().cloned(), paths.last().cloned()) else { return Ok(()) };
        let near = ix.leaves.iter().find(|l| l.path == first).map_or(0, |l| l.start);
        drop(ix);
        if first.len() != last.len() || first[..first.len() - 1] != last[..last.len() - 1] {
            return Err(not_here("Sort"));
        }
        let end = last[last.len() - 1] as usize;
        self.alter(id, near, |h| {
            let (list, i) = story::container(h.blocks(id), &first).ok_or_else(|| RtError::new(51))?;
            if !list[i..=end].iter().all(|b| matches!(b, Block::Paragraph(_))) {
                return Err(not_here("Sort"));
            }
            list[i..=end].sort_by(|a, b| {
                let t = |b: &Block| if let Block::Paragraph(p) = b { p.plain() } else { String::new() };
                let o = table::compare(&t(a), &t(b), kind);
                if down { o.reverse() } else { o }
            });
            Ok(())
        })
    }

    // ───────────────────────── Paragraphs, Words…

    /// A collection, or one of its items when an index is given.
    /// The paragraphs of a stretch that stand in a list, or the lists themselves (as ranges).
    pub(super) fn lists(&mut self, s: &S, whole: bool, a: Args) -> Run<Outcome> {
        let (from, to) = s.at();
        let ix = self.ix(&s.story);
        let range = ix.paras_in(from, to);
        let mut found: Vec<(usize, usize)> = Vec::new();
        let mut near = false;
        for i in range {
            let l = ix.para(i);
            let listed = story::para(self.blocks(&s.story), &l.path).is_some_and(|p| p.list.is_some());
            match found.last_mut() {
                Some(x) if listed && whole && near => x.1 = l.end(),
                _ if listed => found.push((l.start, l.end())),
                _ => {}
            }
            near = listed;
        }
        let items: Vec<Value> = found.into_iter().map(|(x, y)| {
            let r = self.span(&s.story, x, y);
            wrap(if whole { Node::Range(r) } else { Node::Para(r) })
        }).collect();
        if a.is_empty() {
            let c = vba::run::objects::Collection { items: items.into_iter().map(|v| (None, v)).collect() };
            return done(Value::obj(Obj::Collection(Rc::new(std::cell::RefCell::new(c)))));
        }
        let i = item_at(&self.plain(a.need(0, "index")?)?, items.len())?;
        done(items[i].clone())
    }

    pub(super) fn maybe_item(&mut self, n: Node, a: Args) -> Run<Outcome> {
        if a.is_empty() { give(n) } else { self.member(&n, "item", a) }
    }

    /// The paragraph an object stands for, as it is now.
    fn paragraph(&mut self, s: &S) -> (usize, S) {
        let ix = self.ix(&s.story);
        let i = ix.paras_in(s.a.get(), s.a.get()).start;
        let (x, y) = (ix.para(i).start, ix.para(i).end());
        (i, self.span(&s.story, x, y))
    }

    pub(super) fn units_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Units(s, unit) => {
                let list = self.pieces_of(s, *unit);
                let i = match name {
                    "count" => return long(list.len() as i64),
                    "item" | "" => item_at(&self.plain(a.need(0, "index")?)?, list.len())?,
                    "first" if !list.is_empty() => 0,
                    "last" if !list.is_empty() => list.len() - 1,
                    _ => return Err(RtError::no_member(&n.type_name(), name)),
                };
                give(Node::Range(self.span(&s.story, list[i].0, list[i].1)))
            }
            Node::Paras(s) => {
                let ix = self.ix(&s.story);
                let range = ix.paras_in(s.a.get(), s.b.get());
                let i = match name {
                    "count" => return long(range.len() as i64),
                    "item" | "" => item_at(&self.plain(a.need(0, "index")?)?, range.len())?,
                    "first" => 0,
                    "last" => range.len() - 1,
                    "add" => {
                        // Before the given range, or at the end.
                        let (at, last) = match a.get(0, "range") {
                            Some(v) => (self.span_arg(v)?.a.get(), false),
                            None => (ix.len() - 1, true),
                        };
                        drop(ix);
                        let (x, y) = self.put_in(&s.story, at, "\r", None)?;
                        return give(Node::Para(if last { self.span(&s.story, y, y + 1) } else { self.span(&s.story, x, y) }));
                    }
                    _ => return self.look_call(&Node::ParaFormat(Look::Span(s.clone())), name, a),
                };
                let l = ix.para(range.start + i);
                give(Node::Para(self.span(&s.story, l.start, l.end())))
            }
            Node::Para(s) => {
                let (i, one) = self.paragraph(s);
                match name {
                    "range" | "" => give(Node::Range(one)),
                    "next" | "previous" => {
                        let n = a.int(0, "count")?.unwrap_or(1).max(1) as usize;
                        let ix = self.ix(&s.story);
                        let to = if name == "next" { Some(i + n).filter(|k| *k < ix.paras.len()) } else { i.checked_sub(n) };
                        match to {
                            Some(k) => give(Node::Para(self.span(&s.story, ix.para(k).start, ix.para(k).end()))),
                            None => done(Value::Object(None)),
                        }
                    }
                    "format" => give(Node::ParaFormat(Look::Span(one))),
                    "isstyleseparator" => boolean(false),
                    _ => self.look_call(&Node::ParaFormat(Look::Span(one)), name, a),
                }
            }
            _ => Err(RtError::new(438)),
        }
    }

    pub(super) fn units_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        let s = match n {
            Node::Paras(s) => s.clone(),
            Node::Para(s) => self.paragraph(s).1,
            _ => return Err(RtError::no_member(&n.type_name(), name)),
        };
        let f = Node::ParaFormat(Look::Span(s));
        if name == "format" { self.copy_look(&f, v) } else { self.look_put(&f, name, v) }
    }
}

fn no_table() -> RtError {
    RtError::say(5907, "There is no table at this place.", "이 위치에는 표가 없습니다.")
}

/// "Column 2", 2 → 2.
pub(super) fn field_number(v: &Value) -> Run<usize> {
    Ok(v.to_text()?.chars().filter(char::is_ascii_digit).collect::<String>().parse().unwrap_or(1))
}
