//! The places of the lines a file of the HWP family keeps from when it was last laid out: they say where
//! its pages and columns began. The page view breaks the text there too (src/editor/linehints.js), as long as
//! what stands on the page is as high as it was.
//!
//! A block has them as text (`ParaX::lines`, `TablePlace::lines`; `data-ln` in HTML):
//! "number|top|first lines|count": its number among those blocks, where its first line stands (pt from the
//! top of the text area, "" not known), the lines a page or column began with, and how many lines it has.

use super::hwpdoc::UNIT_PT;
use crate::model::*;

/// A line: where it stands and how high it is with the space under it (HWPUNIT).
pub type Line = (i64, i64);

/// A line this near to the top of the text area is the first one there (HWPUNIT).
const NEAR_TOP: i64 = 2000;

/// Two lines in one place are on two pages when the first is higher than this (HWPUNIT).
const HIGH: i64 = 15_000;

#[derive(Default)]
pub struct Places {
    /// Where the last line stands, and whether it (with a table in it) is as high as a good part of a page.
    last: Option<i64>,
    high: bool,
    /// How many paragraphs begin where the low line before them stands, and how many lower down.
    same: usize,
    lower: usize,
    /// Where columns that begin in the middle of a page stand.
    top: i64,
    fresh: bool,
}

impl Places {
    /// New columns begin with the paragraph that comes.
    pub fn columns(&mut self) {
        self.fresh = true;
    }

    /// The paragraph with these lines was read into the blocks `read`.
    pub fn paragraph(&mut self, read: &mut [Block], lines: &[Line]) {
        let Some(&(first, _)) = lines.first() else { return };
        if std::mem::take(&mut self.fresh) {
            self.top = first;
        }
        let mut starts = Vec::new();
        for (k, (y, _)) in lines.iter().enumerate() {
            let again = k == 0 && self.last == Some(*y);
            self.same += usize::from(again && !self.high);
            self.lower += usize::from(k == 0 && self.last.is_some_and(|last| *y > last));
            if self.last.is_none_or(|last| *y < last || again && self.high) && (*y < NEAR_TOP || (*y - self.top).abs() < NEAR_TOP) {
                starts.push(if again { format!("{k}{AFTER_HIGH}") } else { k.to_string() });
            }
            self.last = Some(*y);
        }
        self.high = lines.last().is_some_and(|l| l.1 > HIGH);
        let Some(from) = read.iter().position(|b| !matches!(b, Block::PageBreak | Block::ColumnBreak)) else { return };
        let read = &mut read[from..];
        let text = |y: Option<f32>, starts: &[String], count: usize| format!("{}|{}|{count}", y.map(|y| y.to_string()).unwrap_or_default(), starts.join(","));
        let begins = &starts[..starts.first().is_some_and(|s| s.trim_end_matches(AFTER_HIGH) == "0") as usize];
        let y = first as f32 / UNIT_PT;
        match read {
            [Block::Paragraph(p)] => p.x.lines = text(Some(util_round(y)), &starts, lines.len()),
            [Block::Table(t)] if t.x.place.as_char => {
                let above = t.x.outer.first().copied().unwrap_or(0.0);
                t.x.place.lines = text(Some(util_round(y + above)), begins, 1);
            }
            // (Tables with a place of their own: only where the page begins is sure.)
            [Block::Paragraph(p), Block::Table(t), ..] if t.x.place.as_char => p.x.lines = text(Some(util_round(y)), begins, 1),
            _ => {
                for b in read.iter_mut() {
                    match b {
                        Block::Table(t) if t.x.place.as_char || matches!(t.x.place.rel_v.as_str(), "" | "para") => t.x.place.lines = text(None, begins, 1),
                        Block::Paragraph(p) => p.x.lines = text(None, begins, 1),
                        _ => continue,
                    }
                    break;
                }
            }
        }
    }
}

impl Places {
    /// The section is read. Where most lines stand in one place it was never laid out: that says nothing.
    pub fn finish<'a>(&self, parts: impl Iterator<Item = &'a mut [Block]>) {
        let after = format!("0{AFTER_HIGH}");
        for lines in parts.flatten().filter_map(lines_of) {
            *lines = if self.same > self.lower { String::new() } else { lines.replace(&after, if self.same > 0 { "" } else { "0" }) };
        }
    }
}

fn util_round(v: f32) -> f32 {
    crate::util::round2(v)
}

/// After the number of a first line that stands where the high one before it does.
const AFTER_HIGH: char = 'h';

fn lines_of(b: &mut Block) -> Option<&mut String> {
    match b {
        Block::Paragraph(p) => Some(&mut p.x.lines),
        Block::Table(t) => Some(&mut t.x.place.lines),
        _ => None,
    }
    .filter(|lines| !lines.is_empty())
}

/// Numbers the blocks that have places, in their order.
pub fn number(doc: &mut Document) {
    let mut n = 0;
    for b in &mut doc.blocks {
        if let Some(lines) = lines_of(b) {
            *lines = format!("{n}|{lines}");
            n += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn told_by(b: &Block) -> &str {
        match b {
            Block::Paragraph(p) => &p.x.lines,
            Block::Table(t) => &t.x.place.lines,
            _ => "",
        }
    }

    #[test]
    fn the_lines_a_page_began_with_are_kept() {
        let mut places = Places::default();
        let mut doc = Document::new();
        doc.blocks.clear();
        for lines in [&[(0, 1600), (1600, 1600)][..], &[(3200, 1600), (4800, 1600), (0, 1600), (1600, 1600)], &[(0, 1600)], &[]] {
            let mut read = vec![Block::PageBreak, Block::para("p", "text")];
            places.paragraph(&mut read, lines);
            doc.blocks.push(read.remove(1));
        }
        number(&mut doc);
        let told: Vec<&str> = doc.blocks.iter().map(told_by).collect();
        assert_eq!(told, ["0|0|0|2", "1|32|2|4", "2|0|0|1", ""], "places of the lines");
    }

    #[test]
    fn tables_that_fill_a_page_each_begin_one() {
        let told = |lines: &[Line]| {
            let mut places = Places::default();
            let mut doc = Document::new();
            doc.blocks = lines.iter().map(|_| Block::para("p", "a")).collect();
            for (b, line) in doc.blocks.iter_mut().zip(lines) {
                places.paragraph(std::slice::from_mut(b), &[*line]);
            }
            places.finish(std::iter::once(&mut doc.blocks[..]));
            number(&mut doc);
            doc.blocks.iter().map(|b| told_by(b).to_string()).collect::<Vec<_>>()
        };
        assert_eq!(told(&[(0, 60_000), (0, 61_000), (61_000, 1000)]), ["0|0|0|1", "1|0|0|1", "2|610||1"], "in the same place after a high one: another page");
        // A file that was never laid out has all its lines in one place.
        assert_eq!(told(&[(0, 60_000), (0, 1000), (0, 1000)]), ["", "", ""], "low lines in one place say nothing");
    }

    #[test]
    fn a_line_after_a_table_that_went_on_begins_no_page() {
        let mut places = Places::default();
        let mut one = [Block::para("p", "a")];
        places.paragraph(&mut one, &[(50_000, 1600)]);
        places.paragraph(&mut one, &[(30_000, 1600)]);
        assert_eq!(told_by(&one[0]), "300||1", "a line lower down is not the first of its page");
        // Columns that begin in the middle of a page begin there each.
        places.columns();
        places.paragraph(&mut one, &[(33_000, 1600), (34_600, 1600), (33_000, 1600)]);
        assert_eq!(told_by(&one[0]), "330|2|3", "the second column begins beside the first");
    }
}
