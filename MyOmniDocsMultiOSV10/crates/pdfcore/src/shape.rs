//! Letters that join, combine or run from right to left (Arabic, Hebrew, Indic and South-East Asian scripts, accents
//! written apart): which glyphs of a font show a text, and where each stands.
//!
//! The glyphs are given in the order the text is read, so a reader that goes by the order of drawing finds the words.

use crate::sfnt::Face;
use rustybuzz::{Direction, UnicodeBuffer};
use std::ops::Range;
use unicode_bidi::{BidiInfo, Level};
use unicode_script::{Script, UnicodeScript};

/// A glyph: its place from the start of the text and its height over the line (1/1000 em), and what it says.
#[derive(Clone, Debug, PartialEq)]
pub struct Placed {
    pub gid: u16,
    pub x: f64,
    pub y: f64,
    pub adv: f64,
    pub text: String,
}

/// Letters written from right to left.
pub fn rtl(c: char) -> bool {
    matches!(c as u32, 0x0590..=0x08FF | 0xFB1D..=0xFDFF | 0xFE70..=0xFEFC | 0x10800..=0x10FFF | 0x1E800..=0x1EFFF)
}

/// Signs that stand on the letter before them.
pub fn mark(c: char) -> bool {
    matches!(c as u32, 0x0300..=0x036F | 0x0591..=0x05BD | 0x05BF | 0x05C1 | 0x05C2 | 0x05C4 | 0x05C5 | 0x05C7 | 0x0610..=0x061A | 0x064B..=0x065F | 0x0670 | 0x06D6..=0x06DC)
}

/// Whether a text needs more than one glyph after another.
pub fn needed(s: &str) -> bool {
    s.chars().any(|c| rtl(c) || matches!(c as u32, 0x0300..=0x036F | 0x0900..=0x0DFF | 0x0E31 | 0x0E33..=0x0E3A | 0x0E47..=0x0E4E | 0x0E80..=0x109F | 0x1780..=0x17FF | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF | 0x20D0..=0x20FF | 0xA8E0..=0xA8FF))
}

/// The pieces of a line as they stand from left to right: where in the text, and whether each runs to the left.
pub fn runs(text: &str, base: Option<bool>) -> Vec<(Range<usize>, bool)> {
    let level = base.map(|r| if r { Level::rtl() } else { Level::ltr() });
    let info = BidiInfo::new(text, level);
    let mut out = Vec::new();
    for p in &info.paragraphs {
        let (levels, parts) = info.visual_runs(p, p.range.clone());
        out.extend(parts.into_iter().map(|r| (r.clone(), levels[r.start].is_rtl())));
    }
    out
}

/// Whether a text is one that is read from the right (its first letter decides).
pub fn from_right(text: &str) -> bool {
    BidiInfo::new(text, None).paragraphs.first().is_some_and(|p| p.level.is_rtl())
}

/// One script after another, in the order of the text (signs and spaces belong to the letters before them).
fn scripts(text: &str) -> Vec<Range<usize>> {
    let mut out: Vec<Range<usize>> = Vec::new();
    let mut now = None;
    for (i, c) in text.char_indices() {
        let end = i + c.len_utf8();
        let script = Some(c.script()).filter(|s| !matches!(s, Script::Common | Script::Inherited | Script::Unknown));
        match out.last_mut() {
            Some(last) if script.is_none() || now.is_none() || script == now => last.end = end,
            _ => out.push(i..end),
        }
        now = script.or(now);
    }
    out
}

/// The glyphs of a text in a face and its width (None: the face cannot be used so). `dir`: the way it runs, when known.
pub fn place(face: &Face, text: &str, dir: Option<bool>) -> Option<(Vec<Placed>, f64)> {
    let file = face.file();
    let font = rustybuzz::Face::from_slice(&file, face.index)?;
    let em = 1000.0 / f64::from(face.units);
    let pieces = match dir {
        Some(r) => vec![(0..text.len(), r)],
        None => runs(text, None),
    };
    let mut pen = 0.0;
    // Where each piece starts in the text, with its glyphs: put in the order of reading at the end.
    let mut all: Vec<(usize, Vec<Placed>)> = Vec::new();
    for (range, right) in pieces {
        let part = &text[range.clone()];
        let mut inner = scripts(part);
        if right {
            inner.reverse();
        }
        for r in inner {
            let says = &part[r.clone()];
            let mut buffer = UnicodeBuffer::new();
            buffer.push_str(says);
            buffer.guess_segment_properties();
            buffer.set_direction(if right { Direction::RightToLeft } else { Direction::LeftToRight });
            let shaped = rustybuzz::shape(&font, &[], buffer);
            let mut glyphs: Vec<(usize, Placed)> = Vec::new();
            for (i, p) in shaped.glyph_infos().iter().zip(shaped.glyph_positions()) {
                let adv = f64::from(p.x_advance) * em;
                glyphs.push((i.cluster as usize, Placed { gid: i.glyph_id as u16, x: pen + f64::from(p.x_offset) * em, y: f64::from(p.y_offset) * em, adv: face.width(i.glyph_id as u16), text: String::new() }));
                pen += adv;
            }
            if right {
                glyphs.reverse();
            }
            // What each glyph says: a letter each, or all of them by the first.
            let mut k = 0;
            while k < glyphs.len() {
                let at = glyphs[k].0;
                let mut end = k;
                while end < glyphs.len() && glyphs[end].0 == at {
                    end += 1;
                }
                let stop = glyphs.get(end).map_or(says.len(), |g| g.0).max(at);
                let letters = &says[at..stop];
                if letters.chars().count() == end - k {
                    for (g, c) in glyphs[k..end].iter_mut().zip(letters.chars()) {
                        g.1.text.push(c);
                    }
                } else {
                    // The letter itself by the first glyph, what is left by the last one.
                    let mut rest = letters.chars();
                    if end - k > 1 {
                        glyphs[k].1.text.extend(rest.next());
                    }
                    glyphs[end - 1].1.text.extend(rest);
                }
                k = end;
            }
            all.push((range.start + r.start, glyphs.into_iter().map(|g| g.1).collect()));
        }
    }
    all.sort_by_key(|p| p.0);
    Some((all.into_iter().flat_map(|p| p.1).collect(), pen))
}

/// Letters read from left to right on a page, in the order they are read in: `at(k)` says what the k-th shows.
/// None: nothing runs to the left.
pub fn read_order(n: usize, at: impl Fn(usize) -> Option<char>) -> Option<Vec<usize>> {
    #[derive(Clone, Copy, PartialEq)]
    enum Way {
        Left,
        Right,
        Any,
    }
    // A letter with the marks on it stays together.
    let mut groups: Vec<(Way, Vec<usize>)> = Vec::new();
    let (mut lefts, mut rights) = (0, 0);
    for k in 0..n {
        let c = at(k);
        let mark = c.is_some_and(mark);
        if let Some(last) = groups.last_mut().filter(|_| mark) {
            last.1.push(k);
            continue;
        }
        let digit = |c: char| c.is_numeric();
        let way = match c {
            Some(c) if rtl(c) && !digit(c) && c.is_alphabetic() => Way::Left,
            Some(c) if c.is_alphanumeric() => Way::Right,
            _ => Way::Any,
        };
        lefts += usize::from(way == Way::Left);
        rights += usize::from(way == Way::Right && !c.is_some_and(digit));
        groups.push((way, vec![k]));
    }
    if lefts == 0 {
        return None;
    }
    let base = if lefts >= rights { Way::Left } else { Way::Right };
    // Signs between two letters of one way go with them; the others with the line.
    let ways: Vec<Way> = groups.iter().map(|g| g.0).collect();
    for i in 0..groups.len() {
        if groups[i].0 == Way::Any {
            let before = ways[..i].iter().rev().find(|w| **w != Way::Any).copied().unwrap_or(base);
            let after = ways[i..].iter().find(|w| **w != Way::Any).copied().unwrap_or(base);
            groups[i].0 = if before == after { before } else { base };
        }
    }
    let against = if base == Way::Left { Way::Right } else { Way::Left };
    if base == Way::Left {
        groups.reverse();
    }
    let mut i = 0;
    while i < groups.len() {
        let mut end = i;
        while end < groups.len() && groups[end].0 == against {
            end += 1;
        }
        groups[i..end].reverse();
        i = end.max(i + 1);
    }
    Some(groups.into_iter().flat_map(|g| g.1).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(line: &str) -> String {
        let c: Vec<char> = line.chars().collect();
        read_order(c.len(), |k| Some(c[k])).map_or(line.into(), |o| o.into_iter().map(|k| c[k]).collect())
    }

    #[test]
    fn a_line_is_read_from_its_own_side() {
        assert_eq!(read("plain text 12"), "plain text 12");
        assert_eq!(read("םולש"), "שלום");
        assert_eq!(read("!abc 12 םולש"), "שלום abc 12!");
        assert_eq!(read("see םלוע םולש now please"), "see שלום עולם now please");
    }

    #[test]
    fn pieces_stand_from_left_to_right() {
        let text = "abc שלום 12";
        let got: Vec<(&str, bool)> = runs(text, None).into_iter().map(|(r, right)| (&text[r], right)).collect();
        assert_eq!(got.first(), Some(&("abc ", false)));
        assert!(got.iter().any(|g| g.0.contains("שלום") && g.1), "{got:?}");
        assert!(from_right("שלום abc") && !from_right(text));
    }
}
