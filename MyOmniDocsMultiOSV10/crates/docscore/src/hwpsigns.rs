//! The signs of .hwp and .hwpx documents that stand in the private areas of Unicode, where only the
//! fonts of their program have them: read as the letters of Unicode that look the same, so that any
//! font shows them. Numbers in boxes are read as numbers with a box round them.

use crate::model::Marks;
use std::borrow::Cow;

/// Signs of the program's own area (U+F0000 …), in order.
const OWN: &[(u32, char)] = &[
    (0xF003B, '↓'), (0xF0090, '✺'), (0xF00DA, '▸'),
    (0xF0288, '⓪'), (0xF0289, '①'), (0xF028A, '②'), (0xF028B, '③'), (0xF028C, '④'), (0xF028D, '⑤'),
    (0xF028E, '⑥'), (0xF028F, '⑦'), (0xF0290, '⑧'), (0xF0291, '⑨'),
    (0xF02EC, '◇'), (0xF02EF, '·'), (0xF02FB, '▸'), (0xF02FC, '►'),
    (0xF031C, '■'), (0xF03A0, '↵'), (0xF03A7, '⊟'), (0xF03A8, '⊞'), (0xF03C5, '□'), (0xF03DA, '□'),
    (0xF03EF, '한'), (0xF03F0, '글'), (0xF03F1, '과'), (0xF03F2, '컴'), (0xF03F3, '퓨'), (0xF03F4, '터'), (0xF03FF, '□'),
    (0xF0806, '┌'), (0xF0807, '┬'), (0xF0808, '┐'), (0xF080C, '└'), (0xF080E, '┘'), (0xF080F, '─'),
    (0xF0810, '│'), (0xF0811, '┌'), (0xF0817, '└'), (0xF081A, '─'), (0xF081C, '┈'), (0xF0827, '═'), (0xF0832, '═'),
    (0xF0848, '━'), (0xF0854, '『'), (0xF0855, '』'),
];

/// Signs of symbol fonts (U+F020 … U+F0FF), in order.
const SYMBOLS: &[(u32, char)] = &[
    (0xF022, '✂'), (0xF028, '☎'), (0xF02A, '✉'), (0xF036, '⌛'), (0xF045, '☜'), (0xF046, '☞'), (0xF047, '☝'), (0xF048, '☟'), (0xF04A, '☺'),
    (0xF04C, '☹'), (0xF04E, '☠'), (0xF052, '☼'), (0xF054, '❄'), (0xF058, '✠'), (0xF059, '✡'), (0xF06C, '●'),
    (0xF06D, '❍'), (0xF06E, '■'), (0xF06F, '□'), (0xF070, '❐'), (0xF071, '❑'), (0xF072, '❒'), (0xF073, '⬧'),
    (0xF074, '⧫'), (0xF075, '◆'), (0xF076, '❖'), (0xF077, '⬥'), (0xF09E, '·'), (0xF09F, '•'), (0xF0A0, '·'), (0xF0A1, '○'), (0xF0A2, '○'),
    (0xF0A3, '○'), (0xF0A4, '◉'), (0xF0A5, '◎'), (0xF0A7, '▪'), (0xF0A8, '◻'), (0xF0AA, '✦'), (0xF0AB, '★'), (0xF0AC, '✶'),
    (0xF0AD, '✴'), (0xF0AE, '✹'), (0xF0D8, '➢'), (0xF0E8, '➔'), (0xF0EF, '⇦'), (0xF0F0, '⇨'), (0xF0F1, '⇧'), (0xF0F2, '⇩'),
    (0xF0FB, '✗'), (0xF0FC, '✔'), (0xF0FD, '☒'), (0xF0FE, '☑'),
];

fn private(c: char) -> bool {
    matches!(c as u32, 0xF020..=0xF0FF | 0xF0000..=0xF0FFF)
}

/// The lines and brackets of the program's own area are half a letter wide, those of Unicode a whole one.
fn half(c: char) -> bool {
    matches!(c as u32, 0xF0800..=0xF085F) && sign(c) != c
}

/// The sign of Unicode that looks like this one; itself where none is known.
pub fn sign(c: char) -> char {
    let code = c as u32;
    let find = |list: &[(u32, char)]| list.binary_search_by_key(&code, |x| x.0).ok().map(|at| list[at].1);
    match code {
        0xF080..=0xF08A => char::from_u32(if code == 0xF080 { 0x24EA } else { 0x2460 + code - 0xF081 }),
        0xF08B..=0xF095 => char::from_u32(if code == 0xF08B { 0x24FF } else { 0x2776 + code - 0xF08C }),
        0xF020..=0xF0FF => find(SYMBOLS),
        0xF0000..=0xF0FFF => find(OWN),
        _ => None,
    }
    .unwrap_or(c)
}

/// The number in a box a sign stands for, and the kind of the box (hwpfields.rs).
fn boxed(c: char) -> Option<(u32, &'static str)> {
    match c as u32 {
        n @ 0xF02B1..=0xF02C5 => Some((n - 0xF02B0, "square")),
        n @ 0xF02CE..=0xF02E1 => Some((n - 0xF02CD, "squareFill")),
        _ => None,
    }
}

/// The digits of numbers of two and three digits in a frame: which digit, its value and the frame.
fn digit(c: char) -> Option<(u8, u32, &'static str)> {
    let code = c as u32;
    for (from, shape) in [(0xF0288, "circle"), (0xF029C, "circleFill"), (0xF02B9, "square"), (0xF02D6, "squareFill")] {
        match code.wrapping_sub(from) {
            n @ 1..=9 => return Some((0, n, shape)),
            n @ 10..=19 => return Some((1, n - 10, shape)),
            _ => {}
        }
    }
    match code {
        0xF0491..=0xF0499 => Some((0, code - 0xF0490, "circle")),
        0xF049A..=0xF04A3 => Some((1, code - 0xF049A, "circle")),
        0xF04A4..=0xF04AD => Some((2, code - 0xF04A4, "circle")),
        _ => None,
    }
}

/// The letters a control of overlapped letters holds, and the frame its signs have of their own
/// ("" where the control says it): the program writes numbers as one sign for each digit.
pub fn overlapped(letters: &str) -> (String, &'static str) {
    let own: Vec<char> = letters.chars().filter(|c| !matches!(c, '\0' | '\u{3000}' | '\u{20DD}' | '\u{20DE}')).collect();
    if let [only] = own[..] {
        if let Some((n, shape)) = boxed(only) {
            return (n.to_string(), shape);
        }
    }
    let mut digits: Vec<_> = own.iter().filter_map(|&c| digit(c)).collect();
    if own.len() > 1 && digits.len() == own.len() {
        digits.sort_by_key(|d| d.0);
        return (digits.iter().map(|d| d.1.to_string()).collect(), digits[0].2);
    }
    (plain(letters).into_owned(), "")
}

/// Text as any font shows it (no boxes: for bullets and such).
pub fn plain(text: &str) -> Cow<'_, str> {
    if !text.chars().any(private) {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match boxed(c) {
            Some((n, _)) => out.push(char::from_u32(0x2460 + n - 1).filter(|_| n <= 20).unwrap_or('□')),
            None if c == '\u{F012B}' => out.push_str("(인)"),
            None => out.push(sign(c)),
        }
    }
    Cow::Owned(out)
}

/// The runs a text is read as: its letters, numbers in boxes apart. None where it has no such signs.
pub fn runs(text: &str, marks: &Marks) -> Option<Vec<(String, Marks)>> {
    if !marks.enclose.is_empty() || marks.stack || !text.chars().any(private) {
        return None;
    }
    let mut out: Vec<(String, Marks)> = Vec::new();
    let mut open = None;
    for c in text.chars() {
        let framed = match boxed(c) {
            Some((n, shape)) => Some((n.to_string(), shape)),
            None if c == '\u{F012B}' => Some(("인".to_string(), "circle")),
            None => None,
        };
        if let Some((letters, shape)) = framed {
            let m = crate::hwpfields::overlapped(shape, false, &letters, marks.clone());
            out.push((letters, m));
            open = None;
            continue;
        }
        if open != Some(half(c)) {
            let mut m = marks.clone();
            if half(c) {
                m.x.scale = if m.x.scale > 0.0 { (m.x.scale / 2.0).max(10.0) } else { 50.0 };
            }
            out.push((String::new(), m));
            open = Some(half(c));
        }
        if let Some(last) = out.last_mut() {
            last.0.push(sign(c));
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_signs_read_as_unicode() {
        assert!(OWN.windows(2).all(|w| w[0].0 < w[1].0) && SYMBOLS.windows(2).all(|w| w[0].0 < w[1].0));
        assert_eq!(plain("\u{F0854}책\u{F0855}\u{F0E8}"), "『책』➔");
        assert_eq!(plain("\u{F0999}"), "\u{F0999}");
        let read = runs("가\u{F02B1}나", &Marks::default()).unwrap();
        assert_eq!(read.iter().map(|r| r.0.as_str()).collect::<Vec<_>>(), ["가", "1", "나"]);
        assert_eq!(read[1].1.enclose, "square");
        assert_eq!(overlapped("\u{F028A}\u{F0295}"), ("23".to_string(), "circle"));
        assert_eq!(overlapped("가나"), ("가나".to_string(), ""));
        assert!(runs("가나", &Marks::default()).is_none());
        let lines = runs("가\u{F081C}\u{F081C}\u{F0288}", &Marks::default()).unwrap();
        assert_eq!(lines.iter().map(|r| (r.0.as_str(), r.1.x.scale)).collect::<Vec<_>>(), [("가", 0.0), ("┈┈", 50.0), ("⓪", 0.0)]);
    }
}
