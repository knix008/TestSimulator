//! Tables: rows, columns, cells, borders and shading.

use super::*;
use docscore::cellborders::{line, parts, BOTTOM, LEFT, RIGHT, TOP};
use docscore::model::{Cell as TCell, Inline, Row, Table};
use std::cmp::Ordering;

/// A cell on the grid: its row, its place in the row's list, its first column, how many columns and rows.
#[derive(Clone, Copy, Debug)]
struct Spot {
    r: usize,
    i: usize,
    c: usize,
    w: usize,
    h: usize,
}

/// Every cell by its place on the grid.
fn spots(t: &Table) -> Vec<Spot> {
    let mut busy: Vec<usize> = Vec::new();
    let mut out = Vec::new();
    for (r, row) in t.rows.iter().enumerate() {
        let mut c = 0;
        let mut next: Vec<usize> = busy.iter().map(|n| n.saturating_sub(1)).collect();
        for (i, cell) in row.cells.iter().enumerate() {
            while busy.get(c).copied().unwrap_or(0) > 0 {
                c += 1;
            }
            let (w, h) = (cell.colspan.max(1) as usize, (cell.rowspan.max(1) as usize).min(t.rows.len() - r));
            if next.len() < c + w {
                next.resize(c + w, 0);
                busy.resize(c + w, 0);
            }
            next[c..c + w].iter_mut().for_each(|x| *x = h - 1);
            out.push(Spot { r, i, c, w, h });
            c += w;
        }
        busy = next;
    }
    out
}
fn columns(t: &Table) -> usize {
    spots(t).iter().map(|s| s.c + s.w).max().unwrap_or(0)
}
/// The cells of a row as macros number them: a cell covered from above counts too (None).
fn numbered(t: &Table, r: usize) -> Vec<Option<Spot>> {
    let mut list: Vec<(usize, Option<Spot>)> = spots(t).into_iter().filter(|s| s.r <= r && r < s.r + s.h).map(|s| (s.c, (s.r == r).then_some(s))).collect();
    list.sort_by_key(|x| x.0);
    list.into_iter().map(|x| x.1).collect()
}

fn blank(like: Option<&TCell>) -> TCell {
    let mut p = Paragraph { style: "p".into(), ..Default::default() };
    if let Some(Block::Paragraph(q)) = like.and_then(|c| c.blocks.last()) {
        p = Paragraph { inlines: vec![Inline::Text(docscore::model::TextRun { text: String::new(), marks: story::marks_at(&q.inlines, 0) })], bookmark: String::new(), ..q.clone() };
    }
    TCell { blocks: vec![Block::Paragraph(p)], shading: like.map_or(String::new(), |c| c.shading.clone()), valign: like.map_or(String::new(), |c| c.valign.clone()), borders: like.map_or(Vec::new(), |c| c.borders.clone()), ..Default::default() }
}

/// Order of two texts: 0 alphabetic, 1 by number, 2 by date.
pub fn compare(a: &str, b: &str, kind: i64) -> Ordering {
    let num = |t: &str| vba::run::value::parse_number(t.trim().trim_start_matches(['$', '€', '₩', '£']).trim_end_matches('%'));
    let date = |t: &str| vba::run::dates::parse(t.trim(), vba::run::dates::this_year(), "en");
    let by = |x: Option<f64>, y: Option<f64>| match (x, y) {
        (Some(x), Some(y)) => x.total_cmp(&y),
        (None, None) => Ordering::Equal,
        (None, _) => Ordering::Less,
        _ => Ordering::Greater,
    };
    match kind {
        1 => by(num(a), num(b)),
        2 => by(date(a), date(b)),
        _ => a.trim().to_lowercase().cmp(&b.trim().to_lowercase()),
    }
}

fn plain_cell(c: &TCell) -> String {
    c.blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p.plain()) } else { None }).collect::<Vec<_>>().join("\n")
}

/// Puts another table's or cell's paragraphs behind those there; empty ones on either side go.
fn join(a: &mut TCell, mut b: TCell) {
    let empty = |c: &TCell| c.blocks.len() == 1 && matches!(&c.blocks[0], Block::Paragraph(p) if p.inlines.iter().all(|x| story::inline_len(x) == 0));
    if empty(&b) {
        return;
    }
    if empty(a) {
        a.blocks.clear();
    }
    a.blocks.append(&mut b.blocks);
}

impl WordHost {
    /// The outermost tables in a stretch; inside one cell, those in that cell.
    pub(super) fn tables_in(&mut self, id: &StoryId, a: usize, b: usize) -> Vec<(usize, usize)> {
        let ix = self.ix(id);
        // How deep the stretch is: both ends in the same cell.
        let (p, q) = (ix.leaves[ix.leaf(a)].path.clone(), ix.leaves[ix.leaf(b.max(a + 1) - 1)].path.clone());
        let mut deep = 0;
        while p.len() > deep + 3 && q.len() > deep + 3 && p[..deep + 3] == q[..deep + 3] {
            deep += 3;
        }
        // A stretch that is a whole table is that table.
        if let (true, Some(t)) = (deep > 0, self.table_part(id, a, 15)) {
            if t == (a, b) {
                deep -= 3;
            }
        }
        let mut out: Vec<(usize, usize)> = Vec::new();
        let mut last: Option<&[u32]> = None;
        for l in ix.leaves.iter().filter(|l| l.end() > a && l.start < b.max(a + 1)) {
            if l.path.len() <= deep + 1 || l.path[..deep] != p[..deep] {
                last = None;
                continue;
            }
            let t = &l.path[..deep + 1];
            if last != Some(t) {
                let first = ix.leaves.partition_point(|x| x.start < l.start);
                let s = ix.leaves[..=first].iter().rposition(|x| !x.path.starts_with(t)).map_or(0, |i| i + 1);
                let e = ix.leaves[first..].iter().position(|x| !x.path.starts_with(t)).map_or(ix.len(), |i| ix.leaves[first + i].start);
                out.push((ix.leaves[s].start, e));
                last = Some(t);
            }
        }
        out
    }

    /// The path of the table an object stands for.
    fn table_path(&mut self, s: &S) -> Run<Vec<u32>> {
        let gone = || RtError::say(5825, "The object has been deleted.", "개체가 삭제되었습니다.");
        let (a, b) = s.at();
        let ix = self.ix(&s.story);
        let k = ix.leaf(a);
        for l in ix.leaves[k..].iter().take_while(|l| l.start < b.max(a + 1)) {
            let mut deep = 0;
            while l.path.len() > deep + 1 {
                let t = &l.path[..deep + 1];
                let first = ix.leaves.iter().take(k + 1).rposition(|x| !x.path.starts_with(t)).map_or(0, |i| i + 1);
                let starts = ix.leaves[first].start >= a;
                let ends = ix.leaves.iter().rev().find(|x| x.path.starts_with(t)).is_some_and(|x| x.end() <= b);
                if starts && ends {
                    return Ok(t.to_vec());
                }
                deep += 3;
            }
        }
        Err(gone())
    }
    fn table(&mut self, s: &S) -> Run<&Table> {
        let p = self.table_path(s)?;
        match story::block(self.blocks(&s.story), &p) {
            Some(Block::Table(t)) => Ok(t),
            _ => Err(RtError::new(424)),
        }
    }
    /// Changes a table's look; its text stays.
    pub(super) fn on_table(&mut self, s: &S, f: impl FnOnce(&mut Table)) -> Run<()> {
        self.guard()?;
        let p = self.table_path(s)?;
        if let Some(Block::Table(t)) = story::block_mut(self.blocks(&s.story), &p) {
            f(t);
        }
        self.changed = true;
        self.saved = false;
        Ok(())
    }
    /// Changes a table's cells; `row`: the first one changed.
    fn rebuild(&mut self, s: &S, row: usize, f: impl FnOnce(&mut Table) -> Run<()>) -> Run<()> {
        let p = self.table_path(s)?;
        let near = self.row_start(s, row)?;
        let id = s.story.clone();
        // What stands for this table, and what begins right behind it.
        let (from, end) = s.at();
        let mut same = vec![s.clone()];
        let mut below = Vec::new();
        for x in self.spans.iter().filter_map(std::rc::Weak::upgrade).filter(|x| x.story == id) {
            let (a, b) = x.at();
            if (a, b) == (from, end) {
                same.push(x);
            } else if a == end && b > a {
                below.push(x);
            }
        }
        let path = p.clone();
        self.alter(&id, near, |h| {
            let Some(Block::Table(t)) = story::block_mut(h.blocks(&id), &p) else { return Err(RtError::new(424)) };
            let was = t.clone();
            let r = f(t);
            if r.is_err() {
                *t = was;
            }
            r
        })?;
        let ix = self.ix(&id);
        let first = ix.leaves.iter().find(|l| l.path.starts_with(&path)).map(|l| l.start);
        let last = ix.leaves.iter().rev().find(|l| l.path.starts_with(&path)).map(|l| l.end());
        if let (Some(a), Some(b)) = (first, last) {
            same.iter().for_each(|x| x.set(a, b));
            below.iter().for_each(|x| x.set(b, x.at().1.max(b)));
        }
        Ok(())
    }
    fn row_start(&mut self, s: &S, row: usize) -> Run<usize> {
        let mut p = self.table_path(s)?;
        p.push(row as u32);
        let ix = self.ix(&s.story);
        let end = ix.leaves.iter().find(|l| l.path.starts_with(&p)).map(|l| l.start);
        Ok(end.unwrap_or(s.b.get()))
    }

    pub(super) fn table_size(&mut self, s: &S) -> Run<(usize, usize)> {
        let t = self.table(s)?;
        Ok((t.rows.len(), columns(t)))
    }
    /// The row and the column's number of the cell a place is in.
    pub(super) fn cell_of(&mut self, s: &S, at: usize) -> Option<(usize, usize)> {
        let p = self.table_path(s).ok()?;
        let ix = self.ix(&s.story);
        let path = ix.leaves[ix.leaf(at)].path.clone();
        if !path.starts_with(&p) || path.len() < p.len() + 1 {
            return None;
        }
        let r = path[p.len()] as usize;
        let Some(i) = path.get(p.len() + 1) else { return Some((r, 0)) };
        let t = self.table(s).ok()?;
        let c = numbered(t, r).iter().position(|x| x.is_some_and(|x| x.i == *i as usize))?;
        Some((r, c))
    }
    fn spot(&mut self, s: &S, r: usize, c: usize) -> Run<Spot> {
        let t = self.table(s)?;
        if r >= t.rows.len() {
            return Err(no_item());
        }
        numbered(t, r).get(c).copied().flatten().ok_or_else(no_item)
    }
    /// The cells of a row, a column or all: row and number.
    fn cells(&mut self, s: &S, row: Option<usize>, col: Option<usize>) -> Run<Vec<(usize, usize)>> {
        if let (Some(r), Some(c)) = (row, col) {
            self.spot(s, r, c)?;
            return Ok(vec![(r, c)]);
        }
        let t = self.table(s)?;
        let mut out = Vec::new();
        for r in 0..t.rows.len() {
            if row.is_some_and(|x| x != r) {
                continue;
            }
            for (c, x) in numbered(t, r).iter().enumerate() {
                if let Some(x) = x {
                    if col.is_none_or(|k| x.c <= k && k < x.c + x.w) {
                        out.push((r, c));
                    }
                }
            }
        }
        if out.is_empty() {
            return Err(no_item());
        }
        Ok(out)
    }
    fn cell_span(&mut self, s: &S, r: usize, c: usize) -> Run<S> {
        let x = self.spot(s, r, c)?;
        let mut p = self.table_path(s)?;
        p.extend([r as u32, x.i as u32]);
        let ix = self.ix(&s.story);
        let first = ix.leaves.iter().position(|l| l.path.starts_with(&p)).ok_or_else(no_item)?;
        let last = ix.leaves[first..].iter().position(|l| !l.path.starts_with(&p)).map_or(ix.leaves.len(), |i| first + i) - 1;
        Ok(self.span(&s.story, ix.leaves[first].start, ix.leaves[last].end()))
    }
    fn row_span(&mut self, s: &S, r: usize) -> Run<S> {
        let a = self.row_start(s, r)?;
        let (n, _) = self.table_size(s)?;
        if r >= n {
            return Err(no_item());
        }
        let b = if r + 1 < n { self.row_start(s, r + 1)? } else { self.table_end(s)? };
        Ok(self.span(&s.story, a, b))
    }
    fn table_end(&mut self, s: &S) -> Run<usize> {
        let p = self.table_path(s)?;
        let ix = self.ix(&s.story);
        Ok(ix.leaves.iter().rev().find(|l| l.path.starts_with(&p)).map_or(0, |l| l.end()))
    }
    /// Changes the cells of a row, a column or all without touching their text.
    fn on_cells(&mut self, s: &S, row: Option<usize>, col: Option<usize>, mut f: impl FnMut(&mut TCell)) -> Run<()> {
        let mut list = Vec::new();
        for (r, c) in self.cells(s, row, col)? {
            list.push((r, self.spot(s, r, c)?.i));
        }
        self.on_table(s, |t| list.into_iter().for_each(|(r, i)| f(&mut t.rows[r].cells[i])))
    }

    // ───────────────────────── rows and columns

    pub(super) fn add_rows(&mut self, s: &S, at: usize, n: usize) -> Run<()> {
        self.rebuild(s, at, |t| {
            let at = at.min(t.rows.len());
            let all = spots(t);
            let like = if at < t.rows.len() { at } else { at - 1 };
            // Cells that reach over the new rows grow; the others get a new one in each row.
            let over: Vec<Spot> = all.iter().copied().filter(|x| x.r < at && x.r + x.h > at).collect();
            for x in &over {
                t.rows[x.r].cells[x.i].rowspan += n as u32;
            }
            let mut model: Vec<&Spot> = all.iter().filter(|x| x.r <= like && like < x.r + x.h && !over.iter().any(|o| (o.r, o.i) == (x.r, x.i))).collect();
            model.sort_by_key(|x| x.c);
            let cells: Vec<TCell> = model.iter().map(|x| TCell { colspan: x.w as u32, ..blank(Some(&t.rows[x.r].cells[x.i])) }).collect();
            let row = Row { cells, height: t.rows[like].height };
            for _ in 0..n {
                t.rows.insert(at, row.clone());
            }
            Ok(())
        })
    }
    fn delete_row(&mut self, s: &S, r: usize) -> Run<()> {
        let (n, _) = self.table_size(s)?;
        if n == 1 && r == 0 {
            return self.delete_table(s);
        }
        self.rebuild(s, r, |t| {
            if r >= t.rows.len() {
                return Err(no_item());
            }
            let all = spots(t);
            for x in all.iter().filter(|x| x.r < r && x.r + x.h > r) {
                t.rows[x.r].cells[x.i].rowspan -= 1;
            }
            // A cell that goes on below moves down.
            let mut down: Vec<(Spot, TCell)> = all.iter().filter(|x| x.r == r && x.h > 1).map(|x| (*x, t.rows[r].cells[x.i].clone())).collect();
            down.sort_by_key(|x| x.0.c);
            for (x, mut cell) in down {
                cell.rowspan -= 1;
                let at = all.iter().filter(|y| y.r == r + 1 && y.c < x.c).count() + all.iter().filter(|y| y.r == r && y.h > 1 && y.c < x.c).count();
                let row = &mut t.rows[r + 1].cells;
                row.insert(at.min(row.len()), cell);
            }
            t.rows.remove(r);
            t.header_rows = t.header_rows.min(t.rows.len() as u32);
            Ok(())
        })
    }
    pub(super) fn add_column(&mut self, s: &S, at: usize) -> Run<()> {
        let page = self.text_width(s);
        self.rebuild(s, 0, |t| {
            let n = columns(t);
            let at = at.min(n);
            let all = spots(t);
            widths(t, page);
            for r in (0..t.rows.len()).rev() {
                if let Some(x) = all.iter().find(|x| x.r <= r && r < x.r + x.h && x.c < at && at < x.c + x.w) {
                    if x.r == r {
                        t.rows[r].cells[x.i].colspan += 1;
                    }
                    continue;
                }
                let k = all.iter().filter(|x| x.r == r && x.c < at).count();
                let like = blank(t.rows[r].cells.get(k.min(t.rows[r].cells.len().saturating_sub(1))));
                t.rows[r].cells.insert(k, like);
            }
            let w = t.widths[at.min(n - 1)];
            t.widths.insert(at, w);
            let k = page.min(t.widths.iter().sum::<f32>()) / t.widths.iter().sum::<f32>();
            t.widths.iter_mut().for_each(|w| *w *= k);
            Ok(())
        })
    }
    fn delete_column(&mut self, s: &S, c: usize) -> Run<()> {
        let (_, n) = self.table_size(s)?;
        if n == 1 && c == 0 {
            return self.delete_table(s);
        }
        if c >= n {
            return Err(no_item());
        }
        self.rebuild(s, 0, |t| {
            let mut hit: Vec<Spot> = spots(t).into_iter().filter(|x| x.c <= c && c < x.c + x.w).collect();
            hit.sort_by_key(|x| std::cmp::Reverse((x.r, x.i)));
            for x in hit {
                if x.w > 1 {
                    t.rows[x.r].cells[x.i].colspan -= 1;
                } else {
                    t.rows[x.r].cells.remove(x.i);
                }
            }
            if c < t.widths.len() {
                t.widths.remove(c);
            }
            Ok(())
        })
    }
    fn delete_table(&mut self, s: &S) -> Run<()> {
        let p = self.table_path(s)?;
        let near = self.row_start(s, 0)?;
        let id = s.story.clone();
        self.alter(&id, near, |h| {
            let (list, i) = story::container(h.blocks(&id), &p).ok_or_else(|| RtError::new(424))?;
            list.remove(i);
            Ok(())
        })
    }
    /// The width of the text column a table stands in.
    fn text_width(&mut self, s: &S) -> f32 {
        let i = if s.story == StoryId::Main { self.section_of(s.a.get()) } else { 0 };
        let p = self.page_setup(i);
        docscore::util::mm_to_pt(p.width - p.margin_left - p.margin_right).max(36.0)
    }

    pub(super) fn sort_table(&mut self, s: &S, header: bool, keys: &[(usize, i64, bool)]) -> Run<()> {
        let keys = keys.to_vec();
        self.rebuild(s, 0, |t| {
            if spots(t).iter().any(|x| x.h > 1) {
                return Err(RtError::say(5992, "A table with merged rows cannot be sorted.", "행이 병합된 표는 정렬할 수 없습니다."));
            }
            let from = usize::from(header).max(t.header_rows as usize).min(t.rows.len());
            t.rows[from..].sort_by(|a, b| {
                keys.iter().map(|(c, kind, down)| {
                    let cell = |r: &Row| r.cells.get(c - 1).map(plain_cell).unwrap_or_default();
                    let o = compare(&cell(a), &cell(b), *kind);
                    if *down { o.reverse() } else { o }
                }).find(|o| *o != Ordering::Equal).unwrap_or(Ordering::Equal)
            });
            Ok(())
        })
    }

    fn merge(&mut self, s: &S, a: (usize, usize), b: (usize, usize)) -> Run<()> {
        let (x, y) = (self.spot(s, a.0, a.1)?, self.spot(s, b.0, b.1)?);
        let (r1, c1) = (x.r.min(y.r), x.c.min(y.c));
        let (r2, c2) = ((x.r + x.h).max(y.r + y.h), (x.c + x.w).max(y.c + y.w));
        self.rebuild(s, r1, |t| {
            let inside: Vec<Spot> = spots(t).into_iter().filter(|s| s.r < r2 && s.r + s.h > r1 && s.c < c2 && s.c + s.w > c1).collect();
            if inside.iter().any(|s| s.r < r1 || s.c < c1 || s.r + s.h > r2 || s.c + s.w > c2) {
                return Err(RtError::say(5941, "These cells do not form a rectangle.", "병합할 셀이 사각형을 이루지 않습니다."));
            }
            let first = inside[0];
            let mut list = inside[1..].to_vec();
            let more: Vec<TCell> = list.iter().map(|s| t.rows[s.r].cells[s.i].clone()).collect();
            list.sort_by_key(|s| std::cmp::Reverse((s.r, s.i)));
            for s in list {
                t.rows[s.r].cells.remove(s.i);
            }
            let to = &mut t.rows[first.r].cells[first.i];
            (to.colspan, to.rowspan) = ((c2 - c1) as u32, (r2 - r1) as u32);
            more.into_iter().for_each(|c| join(to, c));
            Ok(())
        })
    }
    fn split(&mut self, s: &S, r: usize, c: usize, rows: usize, cols: usize) -> Run<()> {
        let x = self.spot(s, r, c)?;
        let page = self.text_width(s);
        self.rebuild(s, r, |t| {
            widths(t, page);
            let like = blank(Some(&t.rows[x.r].cells[x.i]));
            if cols > 1 {
                // Columns the cell has already are shared out first.
                let (mut have, mut w) = (x.w, vec![1; cols]);
                if have < cols {
                    let grow = cols - have;
                    let edge = x.c + x.w - 1;
                    let others: Vec<Spot> = spots(t).into_iter().filter(|s| (s.r, s.i) != (x.r, x.i) && s.c <= edge && edge < s.c + s.w).collect();
                    others.iter().for_each(|s| t.rows[s.r].cells[s.i].colspan += grow as u32);
                    let part = t.widths[edge] / (grow + 1) as f32;
                    t.widths.splice(edge..=edge, vec![part; grow + 1]);
                    have = cols;
                }
                w[cols - 1] += have - cols;
                let row = &mut t.rows[x.r].cells;
                row[x.i].colspan = w[0] as u32;
                for (k, w) in w.iter().enumerate().skip(1) {
                    row.insert(x.i + k, TCell { colspan: *w as u32, rowspan: x.h as u32, ..like.clone() });
                }
            }
            if rows > 1 {
                let made: Vec<Spot> = spots(t).into_iter().filter(|s| s.r == x.r && s.c >= x.c && s.i < x.i + cols.max(1) && s.i >= x.i).collect();
                let grow = rows.saturating_sub(x.h);
                if grow > 0 {
                    let edge = x.r + x.h - 1;
                    for s in spots(t).into_iter().filter(|s| s.r <= edge && edge < s.r + s.h && !made.iter().any(|m| (m.r, m.i) == (s.r, s.i))) {
                        t.rows[s.r].cells[s.i].rowspan += grow as u32;
                    }
                    let height = t.rows[edge].height;
                    for _ in 0..grow {
                        t.rows.insert(edge + 1, Row { cells: Vec::new(), height });
                    }
                }
                for m in &made {
                    t.rows[m.r].cells[m.i].rowspan = 1;
                }
                let total = x.h.max(rows);
                for k in 1..rows {
                    let tall = if k + 1 == rows { total - rows + 1 } else { 1 };
                    let at = spots(t).iter().filter(|s| s.r == x.r + k && s.c < x.c).count();
                    for (j, m) in made.iter().enumerate() {
                        t.rows[x.r + k].cells.insert(at + j, TCell { colspan: m.w as u32, rowspan: tall as u32, ..like.clone() });
                    }
                }
            }
            Ok(())
        })
    }

    /// Range.ConvertToTable: paragraphs become rows, cut at a separator.
    pub(super) fn to_table(&mut self, s: &S, a: &Args) -> Run<Outcome> {
        let sep = match a.get(0, "separator") {
            Some(Value::Str(t)) => t.chars().next().unwrap_or('\t'),
            Some(v) => match v.to_i32()? { 0 => '\r', 2 => ',', _ => '\t' },
            None => '\t',
        };
        let cols = a.int(2, "numcolumns")?.map(|n| n.max(1) as usize);
        let (from, to) = s.at();
        let id = s.story.clone();
        let ix = self.ix(&id);
        let range = ix.paras_in(from, to);
        let (first, last) = (ix.para(range.start).path.clone(), ix.para(range.end - 1).path.clone());
        let near = ix.para(range.start).start;
        if first.len() != last.len() || first[..first.len() - 1] != last[..last.len() - 1] {
            return Err(not_here("ConvertToTable"));
        }
        let mut cells: Vec<Vec<TCell>> = Vec::new();
        {
            let blocks = self.blocks(&id);
            for i in range {
                let Some(p) = story::para(blocks, &ix.para(i).path) else { continue };
                let l = ix.para(i);
                let t = &ix.text[l.start..l.end() - 1];
                let mut row = Vec::new();
                let mut rest = Paragraph { bookmark: String::new(), ..p.clone() };
                let mut done = 0;
                for k in t.iter().enumerate().filter(|(_, c)| **c == sep).map(|(k, _)| k).chain([t.len()]) {
                    let n = story::cut(&mut rest.inlines, k - done);
                    let tail = rest.inlines.split_off(n);
                    row.push(TCell { blocks: vec![Block::Paragraph(std::mem::replace(&mut rest, Paragraph { inlines: tail, ..p.clone() }))], ..Default::default() });
                    let skip = usize::from(k < t.len());
                    let n = story::cut(&mut rest.inlines, skip);
                    rest.inlines.drain(..n);
                    done = k + skip;
                }
                cells.push(row);
            }
        }
        if let Some(n) = cols.filter(|_| sep == '\r') {
            let flat: Vec<TCell> = cells.into_iter().flatten().collect();
            cells = flat.chunks(n).map(<[TCell]>::to_vec).collect();
        }
        let n = cells.iter().map(Vec::len).max().unwrap_or(1).max(cols.unwrap_or(1));
        cells.iter_mut().for_each(|r| r.resize_with(n, || blank(None)));
        let borders = if a.flag(6, "applyborders")?.unwrap_or(true) && a.int(15, "defaulttablebehavior")?.unwrap_or(1) != 0 { "grid" } else { "none" };
        let t = Table { rows: cells.into_iter().map(|cells| Row { cells, height: 0.0 }).collect(), borders: borders.into(), ..Default::default() };
        let size = story::table_len(&t);
        let (x, y) = (first[first.len() - 1] as usize, last[last.len() - 1] as usize);
        drop(ix);
        self.alter(&id, near, |h| {
            let (list, _) = story::container(h.blocks(&id), &first).ok_or_else(|| RtError::new(51))?;
            list.splice(x..=y, [Block::Table(t)]);
            story::complete(list);
            Ok(())
        })?;
        give(Node::Table(self.span(&id, near, near + size)))
    }

    fn to_text(&mut self, s: &S, sep: char) -> Run<S> {
        let p = self.table_path(s)?;
        let near = self.row_start(s, 0)?;
        let id = s.story.clone();
        let mut size = 0;
        self.alter(&id, near, |h| {
            let (list, i) = story::container(h.blocks(&id), &p).ok_or_else(|| RtError::new(51))?;
            let Block::Table(t) = list.remove(i) else { return Err(RtError::new(51)) };
            let mut out = Vec::new();
            for row in t.rows {
                let mut line: Option<Paragraph> = None;
                for cell in row.cells {
                    for b in cell.blocks {
                        match (b, &mut line) {
                            (Block::Paragraph(q), Some(to)) if sep != '\r' => {
                                to.inlines.extend(story::to_inlines(&[sep], &Marks::default()));
                                to.inlines.extend(q.inlines);
                                story::tidy(&mut to.inlines);
                            }
                            (Block::Paragraph(q), line) => {
                                out.extend(line.take().map(Block::Paragraph));
                                *line = Some(q);
                            }
                            (other, line) => {
                                out.extend(line.take().map(Block::Paragraph));
                                out.push(other);
                            }
                        }
                    }
                }
                out.extend(line.map(Block::Paragraph));
            }
            size = story::list_len(&out);
            list.splice(i..i, out);
            Ok(())
        })?;
        Ok(self.span(&s.story, near, near + size))
    }

    /// A table style by name: lines and the header's colours come nearest to it.
    fn style_table(&mut self, s: &S, v: &Value) -> Run<()> {
        let name = match v {
            Value::Object(_) => {
                let id = self.style_arg(v)?;
                self.style_label(&id)
            }
            v => v.to_text()?.to_string(),
        };
        let n = name.to_lowercase();
        let accent = ["#4472c4", "#ed7d31", "#a5a5a5", "#ffc000", "#5b9bd5", "#70ad47"];
        let color = n.rsplit(' ').next().and_then(|d| d.parse::<usize>().ok()).filter(|_| n.contains("accent") || n.contains("강조색")).and_then(|d| accent.get(d.wrapping_sub(1))).copied();
        let strong = ["medium", "dark", "colorful", "grid table 4", "grid table 5", "list table 3", "눈금 표 4", "눈금 표 5", "목록 표 3"].iter().any(|k| n.contains(k));
        let grid = n.contains("grid") || n.contains("눈금") || n.contains("구분선");
        let none = n.contains("normal") || n.contains("plain") || n == "표준 표" || n.contains("일반 표");
        self.on_table(s, |t| {
            t.borders = if none { "none" } else if grid { "grid" } else { "horizontal" }.into();
            t.style = String::new();
            if strong || color.is_some() {
                let fill = color.unwrap_or("#000000");
                for cell in t.rows.first_mut().into_iter().flat_map(|r| r.cells.iter_mut()) {
                    if strong {
                        cell.shading = fill.into();
                    }
                    for b in &mut cell.blocks {
                        if let Block::Paragraph(p) = b {
                            let n = p.inlines.iter().map(story::inline_len).sum();
                            story::format(p, 0, n, &mut |m| {
                                m.bold = true;
                                if strong {
                                    m.color = "#ffffff".into();
                                }
                            });
                        }
                    }
                }
            }
        })
    }

    // ───────────────────────── borders

    /// The line on a side: 0 top, 1 right, 2 bottom, 3 left. What the table gives when the cell has none.
    fn edge(&mut self, f: &Frame, side: i64) -> Run<String> {
        match f {
            Frame::Text(s) => {
                let p = self.para_at(&s.story.clone(), s.a.get());
                let k = match side { -1 => TOP, -2 => LEFT, -4 => RIGHT, -3 => BOTTOM, _ => return Ok(String::new()) };
                let one = p.x.borders.get(k).cloned().unwrap_or_default();
                Ok(if !p.x.has_borders() { p.border } else if one == "none" { String::new() } else { one })
            }
            Frame::Cells(s, r, c) => {
                let list = self.cells(s, *r, *c)?;
                let at = match side { -3 => list[list.len() - 1], -4 => *list.iter().rfind(|x| x.0 == list[0].0).unwrap_or(&list[0]), _ => list[0] };
                let x = self.spot(s, at.0, at.1)?;
                let t = self.table(s)?;
                let k = match side { -1 => TOP, -2 => LEFT, -4 | -6 => RIGHT, _ => BOTTOM };
                let own = t.rows[x.r].cells[x.i].borders.get(k).cloned().unwrap_or_default();
                Ok(if own.is_empty() && matches!(t.borders.as_str(), "" | "grid") { line(0.5, "solid", "#000000") } else if own == "none" { String::new() } else { own })
            }
        }
    }
    fn set_edge(&mut self, f: &Frame, side: i64, value: &str) -> Run<()> {
        let value = if value.is_empty() { "none" } else { value };
        match f {
            Frame::Text(s) => {
                let (a, b) = s.at();
                let v = if value == "none" { String::new() } else { value.to_string() };
                let k = match side { -1 => TOP, -2 => LEFT, -4 => RIGHT, -3 => BOTTOM, _ => return Ok(()) };
                self.format_paras(&s.story, a, b, &mut |p| {
                    let mut all = if p.x.has_borders() { std::mem::take(&mut p.x.borders) } else { vec![p.border.clone(); 4] };
                    all.resize(4, String::new());
                    all[k] = v.clone();
                    // Four alike are one box.
                    (p.border, p.x.borders) = if all.iter().all(|x| *x == all[0]) { (all[0].clone(), Vec::new()) } else { (String::new(), all) };
                })
            }
            Frame::Cells(s, r, c) => {
                let mut set: Vec<Spot> = Vec::new();
                for (r, c) in self.cells(s, *r, *c)? {
                    set.push(self.spot(s, r, c)?);
                }
                let (r1, r2) = (set.iter().map(|x| x.r).min().unwrap_or(0), set.iter().map(|x| x.r + x.h).max().unwrap_or(0));
                let (c1, c2) = (set.iter().map(|x| x.c).min().unwrap_or(0), set.iter().map(|x| x.c + x.w).max().unwrap_or(0));
                self.on_table(s, |t| {
                    let all = spots(t);
                    let mut put = |x: &Spot, k: usize| {
                        let b = &mut t.rows[x.r].cells[x.i].borders;
                        b.resize(4, String::new());
                        b[k] = value.into();
                    };
                    // A line belongs to both cells beside it.
                    let mut pair = |x: &Spot, k: usize| {
                        put(x, k);
                        for y in &all {
                            let rows = y.r < x.r + x.h && x.r < y.r + y.h;
                            let cols = y.c < x.c + x.w && x.c < y.c + y.w;
                            match k {
                                TOP if cols && y.r + y.h == x.r => put(y, BOTTOM),
                                BOTTOM if cols && y.r == x.r + x.h => put(y, TOP),
                                LEFT if rows && y.c + y.w == x.c => put(y, RIGHT),
                                RIGHT if rows && y.c == x.c + x.w => put(y, LEFT),
                                _ => {}
                            }
                        }
                    };
                    for x in &set {
                        match side {
                            -1 if x.r == r1 => pair(x, TOP),
                            -3 if x.r + x.h == r2 => pair(x, BOTTOM),
                            -2 if x.c == c1 => pair(x, LEFT),
                            -4 if x.c + x.w == c2 => pair(x, RIGHT),
                            -5 if x.r + x.h < r2 => pair(x, BOTTOM),
                            -6 if x.c + x.w < c2 => pair(x, RIGHT),
                            _ => {}
                        }
                    }
                })
            }
        }
    }

    pub(super) fn table_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        let node_of = n;
        match n {
            Node::Tables(s) => {
                let (x, y) = s.at();
                let list = self.tables_in(&s.story, x, y);
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let v = self.plain(a.need(0, "index")?)?;
                        let (x, y) = list[item_at(&v, list.len())?];
                        give(Node::Table(self.span(&s.story, x, y)))
                    }
                    "add" => {
                        let at = self.span_arg(a.need(0, "range")?)?;
                        let (r, c) = (a.int(1, "numrows")?.ok_or_else(|| RtError::new(449))?, a.int(2, "numcolumns")?.ok_or_else(|| RtError::new(449))?);
                        if !(1..=32767).contains(&r) || !(1..=63).contains(&c) {
                            return Err(RtError::say(5148, "The number of rows or columns is out of range.", "행 또는 열 개수가 범위를 벗어났습니다."));
                        }
                        let t = Table { rows: vec![Row { cells: (0..c).map(|_| blank(None)).collect(), height: 0.0 }; r as usize], borders: if a.int(3, "defaulttablebehavior")?.unwrap_or(0) == 1 { "grid" } else { "none" }.into(), ..Default::default() };
                        let size = story::table_len(&t);
                        let (x, y) = at.at();
                        // The paragraph's end stays below the table.
                        let last = y > x && self.ix(&at.story).text.get(y - 1) == Some(&'\r');
                        self.erase(&at.story, x, if last { y - 1 } else { y })?;
                        let head = self.para_at(&at.story, x);
                        let ix = self.ix(&at.story);
                        let l = ix.leaves[ix.leaf(self.place(&at.story, x))].clone();
                        drop(ix);
                        let mid = x > l.start && !head.inlines.is_empty();
                        let (p, _) = self.put_blocks(&at.story, x, vec![Block::Table(t)], true)?;
                        let start = p + usize::from(mid);
                        at.set(start, start + size);
                        give(Node::Table(self.span(&at.story, start, start + size)))
                    }
                    _ => Err(RtError::no_member("Tables", name)),
                }
            }
            Node::Table(s) => {
                let all = Frame::Cells(s.clone(), None, None);
                match name {
                    "range" => {
                        let (x, y) = (self.row_start(s, 0)?, self.table_end(s)?);
                        give(Node::Range(self.span(&s.story, x, y)))
                    }
                    "rows" => self.maybe_item(Node::Rows(s.clone()), a),
                    "columns" => self.maybe_item(Node::Cols(s.clone()), a),
                    "cell" => {
                        let r = self.plain(a.need(0, "row")?)?.to_i32()?;
                        let c = self.plain(a.need(1, "column")?)?.to_i32()?;
                        if r < 1 || c < 1 {
                            return Err(no_item());
                        }
                        self.spot(s, r as usize - 1, c as usize - 1)?;
                        give(Node::Cell(s.clone(), r as usize - 1, c as usize - 1))
                    }
                    "borders" => self.maybe_item(Node::Borders(all), a),
                    "shading" => give(Node::Shading(all)),
                    "style" => {
                        let b = self.table(s)?.borders.clone();
                        give(Node::Style(if matches!(b.as_str(), "" | "grid") { "#grid" } else { "#plain" }.into()))
                    }
                    "title" => text(&self.table(s)?.caption.clone()),
                    "descr" => text(""),
                    "uniform" => {
                        let t = self.table(s)?;
                        boolean(spots(t).iter().all(|x| x.w == 1 && x.h == 1))
                    }
                    "nestinglevel" => long(self.table_path(s)?.len() as i64 / 3 + 1),
                    "preferredwidth" => double(self.table(s)?.widths.iter().sum::<f32>() as f64),
                    "preferredwidthtype" => long(if self.table(s)?.widths.is_empty() { 1 } else { 3 }),
                    "allowautofit" => boolean(self.table(s)?.widths.is_empty()),
                    "applystyleheadingrows" | "applystylerowbands" | "applystylefirstcolumn" => boolean(true),
                    "applystylelastrow" | "applystylelastcolumn" | "applystylecolumnbands" => boolean(false),
                    "tables" => {
                        let (x, y) = (self.row_start(s, 0)? + 1, self.table_end(s)? - 1);
                        let inner = self.span(&s.story, x, y);
                        self.maybe_item(Node::Tables(inner), a)
                    }
                    "delete" => {
                        self.delete_table(s)?;
                        nothing()
                    }
                    "select" => {
                        let (x, y) = (self.row_start(s, 0)?, self.table_end(s)?);
                        self.selection = self.span(&s.story, x, y);
                        nothing()
                    }
                    "split" => {
                        let r = match a.need(0, "beforerow")? {
                            Value::Object(Some(Obj::Host(h))) => match node::<Node>(&h)? { Node::Row(_, r) => r, _ => return Err(RtError::new(13)) },
                            v => v.to_i32()? as usize - 1,
                        };
                        let p = self.table_path(s)?;
                        let near = self.row_start(s, r)?;
                        let (n, _) = self.table_size(s)?;
                        if r == 0 || r >= n {
                            return Err(no_item());
                        }
                        let id = s.story.clone();
                        self.alter(&id, near, |h| {
                            let (list, i) = story::container(h.blocks(&id), &p).ok_or_else(|| RtError::new(51))?;
                            let Block::Table(t) = &mut list[i] else { return Err(RtError::new(51)) };
                            let second = Table { rows: t.rows.split_off(r), header_rows: 0, ..t.clone() };
                            list.splice(i + 1..i + 1, [Block::para("p", ""), Block::Table(second)]);
                            Ok(())
                        })?;
                        s.set(s.a.get(), near);
                        let end = self.ix(&id).len();
                        let (x, y) = self.tables_in(&id, near + 1, end).first().copied().ok_or_else(no_item)?;
                        give(Node::Table(self.span(&id, x, y)))
                    }
                    "sort" | "sortascending" | "sortdescending" => {
                        let header = a.flag(0, "excludeheader")?.unwrap_or(false);
                        let mut keys = Vec::new();
                        for (k, tag) in ["", "2", "3"].iter().enumerate() {
                            let Some(v) = a.get(1 + k * 3, &format!("fieldnumber{tag}")) else { continue };
                            let c = range::field_number(&v)?;
                            keys.push((c.max(1), a.int(2 + k * 3, &format!("sortfieldtype{tag}"))?.unwrap_or(0), a.int(3 + k * 3, &format!("sortorder{tag}"))? == Some(1)));
                        }
                        if keys.is_empty() {
                            keys.push((1, 0, name == "sortdescending"));
                        }
                        self.sort_table(s, header, &keys)?;
                        nothing()
                    }
                    "converttotext" => {
                        let sep = match a.get(0, "separator") {
                            Some(Value::Str(t)) => t.chars().next().unwrap_or('\t'),
                            Some(v) => match v.to_i32()? { 0 => '\r', 2 => ',', _ => '\t' },
                            None => '\t',
                        };
                        give(Node::Range(self.to_text(s, sep)?))
                    }
                    "autofitbehavior" => {
                        let k = a.need(0, "behavior")?.to_i32()?;
                        let page = self.text_width(s);
                        self.on_table(s, |t| if k == 0 { widths(t, page) } else { t.widths.clear() })?;
                        nothing()
                    }
                    "autoformat" | "updateautoformat" | "applystyledirectformatting" => {
                        self.style_table(s, &Value::str("Table Grid"))?;
                        nothing()
                    }
                    "toppadding" | "bottompadding" => double(0.0),
                    "leftpadding" | "rightpadding" => double(5.4),
                    "spacing" => double(0.0),
                    _ => Err(RtError::no_member("Table", name)),
                }
            }
            Node::Rows(s) => {
                let (n, _) = self.table_size(s)?;
                match name {
                    "count" => long(n as i64),
                    "item" | "" => {
                        let v = self.plain(a.need(0, "index")?)?;
                        give(Node::Row(s.clone(), item_at(&v, n)?))
                    }
                    "first" => give(Node::Row(s.clone(), 0)),
                    "last" => give(Node::Row(s.clone(), n - 1)),
                    "add" => {
                        let at = match a.get(0, "beforerow") {
                            Some(Value::Object(Some(Obj::Host(h)))) => match node::<Node>(&h)? { Node::Row(_, r) => r, _ => return Err(RtError::new(13)) },
                            Some(Value::Object(None)) | None => n,
                            Some(v) => v.to_i32()?.max(1) as usize - 1,
                        };
                        self.add_rows(s, at, 1)?;
                        give(Node::Row(s.clone(), at))
                    }
                    "delete" => {
                        self.delete_table(s)?;
                        nothing()
                    }
                    "alignment" => long(match self.table(s)?.align.as_str() { "center" => 1, "right" => 2, _ => 0 }),
                    "headingformat" => long(if self.table(s)?.header_rows as usize >= n { -1 } else if self.table(s)?.header_rows > 0 { UNDEFINED } else { 0 }),
                    "height" => double(self.table(s)?.rows[0].height as f64),
                    "heightrule" => long(i64::from(self.table(s)?.rows[0].height > 0.0)),
                    "leftindent" => double(0.0),
                    "wraparoundtext" => boolean(self.table(s)?.wrap == "square"),
                    "setheight" => {
                        let h = a.need(0, "rowheight")?.to_f64()? as f32;
                        self.on_table(s, |t| t.rows.iter_mut().for_each(|r| r.height = h))?;
                        nothing()
                    }
                    "distributeheight" => {
                        self.on_table(s, |t| {
                            let h = t.rows.iter().map(|r| r.height).fold(0.0, f32::max);
                            t.rows.iter_mut().for_each(|r| r.height = h);
                        })?;
                        nothing()
                    }
                    "borders" | "shading" | "select" | "range" | "converttotext" => self.table_call(&Node::Table(s.clone()), name, a),
                    "allowbreakacrosspages" => long(-1),
                    _ => Err(RtError::no_member("Rows", name)),
                }
            }
            Node::Row(s, r) => {
                let (n, _) = self.table_size(s)?;
                if *r >= n {
                    return Err(no_item());
                }
                match name {
                    // Selection.Rows of one row stands for the collection too.
                    "item" | "first" | "last" => give(Node::Row(s.clone(), *r)),
                    "count" => long(1),
                    "add" => {
                        self.add_rows(s, *r, 1)?;
                        give(Node::Row(s.clone(), *r))
                    }
                    "cells" => self.maybe_item(Node::Cells(s.clone(), Some(*r), None), a),
                    "range" => give(Node::Range(self.row_span(s, *r)?)),
                    "index" => long(*r as i64 + 1),
                    "isfirst" => boolean(*r == 0),
                    "islast" => boolean(*r + 1 == n),
                    "next" | "previous" => match if name == "next" { Some(r + 1).filter(|k| *k < n) } else { r.checked_sub(1) } {
                        Some(k) => give(Node::Row(s.clone(), k)),
                        None => done(Value::Object(None)),
                    },
                    "delete" => {
                        self.delete_row(s, *r)?;
                        nothing()
                    }
                    "select" => {
                        self.selection = self.row_span(s, *r)?;
                        nothing()
                    }
                    "height" => double(self.table(s)?.rows[*r].height as f64),
                    "heightrule" => long(i64::from(self.table(s)?.rows[*r].height > 0.0)),
                    "setheight" => {
                        let h = a.need(0, "rowheight")?.to_f64()? as f32;
                        self.on_table(s, |t| t.rows[*r].height = h)?;
                        nothing()
                    }
                    "headingformat" => long(if (self.table(s)?.header_rows as usize) > *r { -1 } else { 0 }),
                    "alignment" => self.table_call(&Node::Rows(s.clone()), name, a),
                    "allowbreakacrosspages" => long(-1),
                    "borders" => self.maybe_item(Node::Borders(Frame::Cells(s.clone(), Some(*r), None)), a),
                    "shading" => give(Node::Shading(Frame::Cells(s.clone(), Some(*r), None))),
                    _ => Err(RtError::no_member("Row", name)),
                }
            }
            Node::Cols(s) => {
                let (_, n) = self.table_size(s)?;
                match name {
                    "count" => long(n as i64),
                    "item" | "" => {
                        let v = self.plain(a.need(0, "index")?)?;
                        give(Node::Col(s.clone(), item_at(&v, n)?))
                    }
                    "first" => give(Node::Col(s.clone(), 0)),
                    "last" => give(Node::Col(s.clone(), n - 1)),
                    "add" => {
                        let at = match a.get(0, "beforecolumn") {
                            Some(Value::Object(Some(Obj::Host(h)))) => match node::<Node>(&h)? { Node::Col(_, c) => c, _ => return Err(RtError::new(13)) },
                            Some(Value::Object(None)) | None => n,
                            Some(v) => v.to_i32()?.max(1) as usize - 1,
                        };
                        self.add_column(s, at)?;
                        give(Node::Col(s.clone(), at))
                    }
                    "delete" => {
                        self.delete_table(s)?;
                        nothing()
                    }
                    "autofit" => {
                        self.on_table(s, |t| t.widths.clear())?;
                        nothing()
                    }
                    "distributewidth" => {
                        let page = self.text_width(s);
                        self.on_table(s, |t| {
                            widths(t, page);
                            let w = t.widths.iter().sum::<f32>() / t.widths.len() as f32;
                            t.widths.iter_mut().for_each(|x| *x = w);
                        })?;
                        nothing()
                    }
                    "setwidth" => {
                        let w = a.need(0, "columnwidth")?;
                        self.table_put(&Node::Cols(s.clone()), "width", w)?;
                        nothing()
                    }
                    "width" | "preferredwidth" => self.table_call(&Node::Col(s.clone(), 0), name, a),
                    "borders" | "shading" | "select" => self.table_call(&Node::Table(s.clone()), name, a),
                    _ => Err(RtError::no_member("Columns", name)),
                }
            }
            Node::Col(s, c) => {
                let (_, n) = self.table_size(s)?;
                if *c >= n {
                    return Err(no_item());
                }
                match name {
                    "item" | "first" | "last" => give(Node::Col(s.clone(), *c)),
                    "count" => long(1),
                    "add" => {
                        self.add_column(s, *c)?;
                        give(Node::Col(s.clone(), *c))
                    }
                    "cells" => self.maybe_item(Node::Cells(s.clone(), None, Some(*c)), a),
                    "index" => long(*c as i64 + 1),
                    "isfirst" => boolean(*c == 0),
                    "islast" => boolean(*c + 1 == n),
                    "next" | "previous" => match if name == "next" { Some(c + 1).filter(|k| *k < n) } else { c.checked_sub(1) } {
                        Some(k) => give(Node::Col(s.clone(), k)),
                        None => done(Value::Object(None)),
                    },
                    "delete" => {
                        self.delete_column(s, *c)?;
                        nothing()
                    }
                    "width" | "preferredwidth" => {
                        let page = self.text_width(s);
                        let w = self.table(s)?.widths.get(*c).copied().unwrap_or(page / n as f32);
                        double(w as f64)
                    }
                    "preferredwidthtype" => long(3),
                    "setwidth" => {
                        let w = a.need(0, "columnwidth")?;
                        self.table_put(node_of, "width", w)?;
                        nothing()
                    }
                    "autofit" => self.table_call(&Node::Cols(s.clone()), name, a),
                    "borders" => self.maybe_item(Node::Borders(Frame::Cells(s.clone(), None, Some(*c))), a),
                    "shading" => give(Node::Shading(Frame::Cells(s.clone(), None, Some(*c)))),
                    "select" => Err(not_here("Column.Select")),
                    "sort" => {
                        let header = a.flag(0, "excludeheader")?.unwrap_or(false);
                        let key = (*c + 1, a.int(1, "sortfieldtype")?.unwrap_or(0), a.int(2, "sortorder")? == Some(1));
                        self.sort_table(s, header, &[key])?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("Column", name)),
                }
            }
            Node::Cells(s, r, c) => {
                let list = self.cells(s, *r, *c)?;
                match name {
                    "count" => long(list.len() as i64),
                    "item" | "" => {
                        let v = self.plain(a.need(0, "index")?)?;
                        let (r, c) = list[item_at(&v, list.len())?];
                        give(Node::Cell(s.clone(), r, c))
                    }
                    "merge" => {
                        self.merge(s, list[0], list[list.len() - 1])?;
                        nothing()
                    }
                    "split" => {
                        for (r, c) in list.into_iter().rev() {
                            self.split(s, r, c, a.int(0, "numrows")?.unwrap_or(1).max(1) as usize, a.int(1, "numcolumns")?.unwrap_or(1).max(1) as usize)?;
                        }
                        nothing()
                    }
                    "delete" => match (a.int(0, "shiftcells")?, r, c) {
                        (Some(3), ..) => self.delete_column(s, list[0].1).and_then(|_| nothing()),
                        (Some(2), ..) | (_, Some(_), None) => self.delete_row(s, list[0].0).and_then(|_| nothing()),
                        _ => Err(not_here("Cells.Delete")),
                    },
                    "borders" => self.maybe_item(Node::Borders(Frame::Cells(s.clone(), *r, *c)), a),
                    "shading" => give(Node::Shading(Frame::Cells(s.clone(), *r, *c))),
                    "verticalalignment" | "width" | "height" => self.table_call(&Node::Cell(s.clone(), list[0].0, list[0].1), name, a),
                    "distributewidth" | "autofit" | "setwidth" => self.table_call(&Node::Cols(s.clone()), name, a),
                    _ => Err(RtError::no_member("Cells", name)),
                }
            }
            Node::Cell(s, r, c) => {
                let x = self.spot(s, *r, *c)?;
                let frame = Frame::Cells(s.clone(), Some(*r), Some(*c));
                match name {
                    "" | "range" => give(Node::Range(self.cell_span(s, *r, *c)?)),
                    "rowindex" => long(*r as i64 + 1),
                    "columnindex" => long(*c as i64 + 1),
                    "row" => give(Node::Row(s.clone(), *r)),
                    "column" => give(Node::Col(s.clone(), x.c)),
                    "borders" => self.maybe_item(Node::Borders(frame), a),
                    "shading" => give(Node::Shading(frame)),
                    "width" | "preferredwidth" => {
                        let page = self.text_width(s);
                        let t = self.table(s)?;
                        let n = columns(t);
                        double((x.c..x.c + x.w).map(|k| t.widths.get(k).copied().unwrap_or(page / n as f32)).sum::<f32>() as f64)
                    }
                    "preferredwidthtype" => long(3),
                    "setwidth" => {
                        let w = a.need(0, "columnwidth")?;
                        self.table_put(node_of, "width", w)?;
                        nothing()
                    }
                    "height" => double(self.table(s)?.rows[*r].height as f64),
                    "heightrule" => long(i64::from(self.table(s)?.rows[*r].height > 0.0)),
                    "verticalalignment" => long(match self.table(s)?.rows[x.r].cells[x.i].valign.as_str() { "middle" => 1, "bottom" => 3, _ => 0 }),
                    "merge" => {
                        let Value::Object(Some(Obj::Host(h))) = a.need(0, "mergeto")? else { return Err(RtError::new(13)) };
                        let Node::Cell(_, r2, c2) = node::<Node>(&h)? else { return Err(RtError::new(13)) };
                        self.merge(s, (*r, *c), (r2, c2))?;
                        nothing()
                    }
                    "split" => {
                        self.split(s, *r, *c, a.int(0, "numrows")?.unwrap_or(1).max(1) as usize, a.int(1, "numcolumns")?.unwrap_or(1).max(1) as usize)?;
                        nothing()
                    }
                    "next" | "previous" => {
                        let list = self.cells(s, None, None)?;
                        let i = list.iter().position(|p| p == &(*r, *c)).unwrap_or(0);
                        match if name == "next" { list.get(i + 1) } else { i.checked_sub(1).and_then(|i| list.get(i)) } {
                            Some((r, c)) => give(Node::Cell(s.clone(), *r, *c)),
                            None => done(Value::Object(None)),
                        }
                    }
                    "select" => {
                        self.selection = self.cell_span(s, *r, *c)?;
                        nothing()
                    }
                    "delete" => match a.int(0, "shiftcells")? {
                        Some(2) => self.delete_row(s, *r).and_then(|_| nothing()),
                        Some(3) => self.delete_column(s, x.c).and_then(|_| nothing()),
                        _ => Err(not_here("Cell.Delete")),
                    },
                    "tables" => {
                        let inner = self.cell_span(s, *r, *c)?;
                        self.maybe_item(Node::Tables(inner), a)
                    }
                    "nestinglevel" => self.table_call(&Node::Table(s.clone()), name, a),
                    "wordwrap" => boolean(true),
                    "fittext" => boolean(false),
                    _ => Err(RtError::no_member("Cell", name)),
                }
            }
            Node::Borders(f) => match name {
                "item" | "" => {
                    let i = self.plain(a.need(0, "index")?)?.to_i32()? as i64;
                    if !(-8..=-1).contains(&i) {
                        return Err(no_item());
                    }
                    give(Node::Border(f.clone(), i))
                }
                "count" => long(if matches!(f, Frame::Text(_)) { 4 } else { 6 }),
                "enable" => boolean(!self.edge(f, -1)?.is_empty()),
                "outsidelinestyle" | "insidelinestyle" | "outsidelinewidth" | "insidelinewidth" | "outsidecolor" | "insidecolor" => {
                    let side = if name.starts_with("inside") { -5 } else { -1 };
                    self.table_call(&Node::Border(f.clone(), side), &name[if side == -5 { 6 } else { 7 }..], a)
                }
                "distancefromtop" | "distancefrombottom" | "distancefromleft" | "distancefromright" => long(1),
                "shadow" => boolean(false),
                _ => Err(RtError::no_member("Borders", name)),
            },
            Node::Border(f, side) => {
                let e = self.edge(f, *side)?;
                let p = parts(&e);
                match name {
                    "" | "linestyle" => long(match &p { None => 0, Some((_, "dashed", _)) => 4, Some((_, "dotted", _)) => 2, Some((_, "double", _)) => 7, _ => 1 }),
                    "linewidth" => long(p.map_or(4, |p| (p.0 * 8.0).round() as i64)),
                    "color" => long(p.map_or(-16_777_216, |p| rgb_number(&p.2))),
                    "colorindex" => long(p.map_or(0, |p| look::highlight_index(&p.2))),
                    "visible" => boolean(p.is_some()),
                    _ => Err(RtError::no_member("Border", name)),
                }
            }
            Node::Shading(f) => {
                let c = match f {
                    Frame::Text(s) => self.para_at(&s.story.clone(), s.a.get()).shading,
                    Frame::Cells(s, r, c) => {
                        let (r, c) = self.cells(s, *r, *c)?[0];
                        let x = self.spot(s, r, c)?;
                        self.table(s)?.rows[x.r].cells[x.i].shading.clone()
                    }
                };
                match name {
                    "" | "backgroundpatterncolor" => long(if c.is_empty() { -16_777_216 } else { rgb_number(&c) }),
                    "backgroundpatterncolorindex" => long(look::highlight_index(&c)),
                    "foregroundpatterncolor" => long(-16_777_216),
                    "texture" | "foregroundpatterncolorindex" => long(0),
                    _ => Err(RtError::no_member("Shading", name)),
                }
            }
            _ => Err(RtError::new(438)),
        }
    }

    pub(super) fn table_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        let v = if name == "style" { v } else { self.plain(v)? };
        match n {
            Node::Table(s) => match name {
                "style" => self.style_table(s, &v),
                "title" => {
                    let t = v.to_text()?.to_string();
                    self.on_table(s, |x| x.caption = t)
                }
                "preferredwidth" => {
                    let k = v.to_f64()? as f32;
                    let page = self.text_width(s);
                    let percent = self.options.get("widthtype").and_then(|v| v.to_i32().ok()) == Some(2);
                    let w = if percent { page * k / 100.0 } else { k };
                    self.on_table(s, |t| {
                        widths(t, page);
                        let sum: f32 = t.widths.iter().sum();
                        t.widths.iter_mut().for_each(|x| *x *= w / sum);
                    })
                }
                "preferredwidthtype" => {
                    self.options.insert("widthtype".into(), v);
                    Ok(())
                }
                "allowautofit" => {
                    let on = v.to_bool()?;
                    let page = self.text_width(s);
                    self.on_table(s, |t| if on { t.widths.clear() } else { widths(t, page) })
                }
                "descr" | "applystyleheadingrows" | "applystylerowbands" | "applystylefirstcolumn" | "applystylelastrow" | "applystylelastcolumn" | "applystylecolumnbands" | "toppadding" | "bottompadding" | "leftpadding" | "rightpadding" | "spacing" | "allowpagebreaks" => Ok(()),
                _ => Err(RtError::no_member("Table", name)),
            },
            Node::Rows(s) | Node::Row(s, _) => {
                let one = if let Node::Row(_, r) = n { Some(*r) } else { None };
                match name {
                    "alignment" => {
                        let a = match v.to_i32()? { 1 => "center", 2 => "right", _ => "left" };
                        self.on_table(s, |t| t.align = a.into())
                    }
                    "height" => {
                        let h = v.to_f64()? as f32;
                        self.on_table(s, |t| t.rows.iter_mut().enumerate().filter(|(i, _)| one.is_none_or(|r| r == *i)).for_each(|(_, r)| r.height = h))
                    }
                    "heightrule" => {
                        if v.to_i32()? == 0 {
                            self.on_table(s, |t| t.rows.iter_mut().enumerate().filter(|(i, _)| one.is_none_or(|r| r == *i)).for_each(|(_, r)| r.height = 0.0))?;
                        }
                        Ok(())
                    }
                    "headingformat" => {
                        let on = v.to_bool()?;
                        self.on_table(s, |t| {
                            t.header_rows = match (one, on) {
                                (Some(r), true) => t.header_rows.max(r as u32 + 1),
                                (Some(r), false) => t.header_rows.min(r as u32),
                                (None, true) => t.rows.len() as u32,
                                _ => 0,
                            }
                        })
                    }
                    "wraparoundtext" => {
                        let on = v.to_bool()?;
                        self.on_table(s, |t| t.wrap = if on { "square".into() } else { String::new() })
                    }
                    "allowbreakacrosspages" | "leftindent" | "spacebetweencolumns" | "allowoverlap" => Ok(()),
                    _ => Err(RtError::no_member(&n.type_name(), name)),
                }
            }
            Node::Cols(s) | Node::Col(s, _) | Node::Cells(s, ..) | Node::Cell(s, ..) if matches!(name, "width" | "preferredwidth") => {
                let w = v.to_f64()? as f32;
                let page = self.text_width(s);
                let list: Option<Vec<usize>> = match n {
                    Node::Cols(_) | Node::Cells(_, _, None) => None,
                    Node::Col(_, c) | Node::Cells(_, _, Some(c)) => Some(vec![*c]),
                    Node::Cell(_, r, c) => {
                        let x = self.spot(s, *r, *c)?;
                        Some((x.c..x.c + x.w).collect())
                    }
                    _ => None,
                };
                self.on_table(s, |t| {
                    widths(t, page);
                    let each = list.as_ref().map_or(1, |l| l.len()) as f32;
                    for (i, x) in t.widths.iter_mut().enumerate() {
                        if list.as_ref().is_none_or(|l| l.contains(&i)) {
                            *x = w / each;
                        }
                    }
                })
            }
            Node::Cols(_) | Node::Col(..) if name == "preferredwidthtype" => Ok(()),
            Node::Cells(s, ..) | Node::Cell(s, ..) => {
                let (r, c) = match n { Node::Cells(_, r, c) => (*r, *c), Node::Cell(_, r, c) => (Some(*r), Some(*c)), _ => (None, None) };
                match name {
                    "verticalalignment" => {
                        let a = match v.to_i32()? { 1 => "middle", 3 => "bottom", _ => "top" };
                        self.on_cells(s, r, c, |x| x.valign = a.into())
                    }
                    "height" | "heightrule" => self.table_put(&r.map_or(Node::Rows(s.clone()), |r| Node::Row(s.clone(), r)), name, v),
                    "wordwrap" | "fittext" | "preferredwidthtype" | "toppadding" | "bottompadding" | "leftpadding" | "rightpadding" => Ok(()),
                    _ => Err(RtError::no_member(&n.type_name(), name)),
                }
            }
            Node::Borders(f) => {
                let inner = matches!(f, Frame::Cells(..));
                match name {
                    "enable" => {
                        let on = v.to_bool()?;
                        if let Frame::Cells(s, None, None) = f {
                            return self.on_table(s, |t| {
                                t.borders = if on { "grid" } else { "none" }.into();
                                t.rows.iter_mut().flat_map(|r| r.cells.iter_mut()).for_each(|c| c.borders.clear());
                            });
                        }
                        let l = if on { line(0.5, "solid", "#000000") } else { String::new() };
                        for side in if inner { -6..=-1 } else { -4..=-1 } {
                            self.set_edge(f, side, &l)?;
                        }
                        Ok(())
                    }
                    "outsidelinestyle" | "outsidelinewidth" | "outsidecolor" => (-4..=-1).try_for_each(|side| self.table_put(&Node::Border(f.clone(), side), &name[7..], v.clone())),
                    "insidelinestyle" | "insidelinewidth" | "insidecolor" => (-6..=-5).filter(|_| inner).try_for_each(|side| self.table_put(&Node::Border(f.clone(), side), &name[6..], v.clone())),
                    "distancefromtop" | "distancefrombottom" | "distancefromleft" | "distancefromright" | "shadow" | "distancefrom" => Ok(()),
                    _ => Err(RtError::no_member("Borders", name)),
                }
            }
            Node::Border(f, side) => {
                if *side < -6 {
                    return Ok(());
                }
                let e = self.edge(f, *side)?;
                let (mut w, mut style, mut color) = parts(&e).unwrap_or((0.5, "solid", "#000000".into()));
                match name {
                    "" | "linestyle" | "visible" => {
                        let k = match &v { Value::Bool(b) => i32::from(*b), v => v.to_i32()? };
                        match k {
                            0 => return self.set_edge(f, *side, ""),
                            2 => style = "dotted",
                            3..=6 => style = "dashed",
                            7 => style = "double",
                            _ => style = "solid",
                        }
                        if style == "double" {
                            w = w.max(1.5);
                        }
                    }
                    "linewidth" => w = v.to_i32()? as f32 / 8.0,
                    "color" => {
                        let c = look::color_text(v.to_i32()? as i64);
                        color = if c.is_empty() { "#000000".into() } else { c };
                    }
                    "colorindex" => color = look::highlight_color(v.to_i32()? as i64)?,
                    "artstyle" | "artwidth" => return Ok(()),
                    _ => return Err(RtError::no_member("Border", name)),
                }
                if name != "linestyle" && e.is_empty() && !matches!(name, "" | "visible") {
                    // A colour or width alone does not draw a line.
                    return Ok(());
                }
                let l = line(w, style, &color);
                self.set_edge(f, *side, &l)
            }
            Node::Shading(f) => {
                let c = match name {
                    "" | "backgroundpatterncolor" => look::color_text(v.to_i32()? as i64),
                    "backgroundpatterncolorindex" => look::highlight_color(v.to_i32()? as i64)?,
                    "texture" => match v.to_i32()? {
                        n @ 25..=950 => {
                            let g = 255 - (n * 255 / 1000) as u8;
                            format!("#{g:02x}{g:02x}{g:02x}")
                        }
                        _ => return Ok(()),
                    },
                    "foregroundpatterncolor" | "foregroundpatterncolorindex" => return Ok(()),
                    _ => return Err(RtError::no_member("Shading", name)),
                };
                match f {
                    Frame::Text(s) => {
                        let (a, b) = s.at();
                        self.format_paras(&s.story, a, b, &mut |p| p.shading = c.clone())
                    }
                    Frame::Cells(s, r, col) => self.on_cells(s, *r, *col, |x| x.shading = c.clone()),
                }
            }
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }
}

/// Gives every column a width of its own.
fn widths(t: &mut Table, page: f32) {
    let n = columns(t).max(1);
    let each = page / n as f32;
    t.widths.resize(n, each);
    t.widths.iter_mut().filter(|w| **w <= 0.0).for_each(|w| *w = each);
}
