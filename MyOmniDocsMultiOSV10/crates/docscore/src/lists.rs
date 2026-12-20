//! Lists and heading numbers as the word processor formats number them: one numbering for each list of
//! the document, with nine levels, and one that the heading styles share.

use crate::export::ListCounter;
use crate::model::{Document, ListInfo, Paragraph};
use crate::pagex::{self, NumLevel, Outline};

/// A level of a numbering: ordered, format (ListInfo::format), first number.
type Kind = (bool, String, u32);

/// One numbering: the levels its items use (an empty format: not used).
#[derive(Clone, Default)]
pub struct Def {
    levels: Vec<Kind>,
}

/// The numberings of a document, in the order its lists come.
#[derive(Default)]
pub struct Lists {
    pub defs: Vec<Def>,
    /// The headings are numbered, by the first numbering of the file (off outside the text), and how far they are.
    pub headings: bool,
    outline: Outline,
}

/// The lists of one text (the document's, a cell's, a note's).
#[derive(Default)]
pub struct Numbers {
    counter: ListCounter,
    place: Place,
}

impl Numbers {
    /// Something that is no item of a list.
    pub fn end(&mut self) {
        self.counter.next(None);
        self.place.end();
    }

    /// The numbering of a paragraph in the file (from 1), its level and what it shows.
    pub fn next(&mut self, doc: &Document, lists: &mut Lists, p: &Paragraph) -> Option<(usize, u8, String)> {
        let Some(list) = &p.list else {
            self.end();
            let level = p.heading_level().filter(|_| lists.headings && !p.plain().trim().is_empty())? - 1;
            let number = lists.outline.next(&doc.look.x.outline, usize::from(level));
            return (!number.is_empty()).then_some((1, level, number));
        };
        let n = self.counter.next(Some(list));
        let id = lists.of(&mut self.place, list, n) + usize::from(!doc.look.x.outline.is_empty());
        Some((id, list.level.min(8), self.counter.marker(list)))
    }
}

/// The levels of the headings' numbering: nine, the ones without a number too.
pub fn heading_levels(doc: &Document) -> Vec<NumLevel> {
    let none = NumLevel { format: "none".into(), ..Default::default() };
    (0..9).map(|k| doc.look.x.outline.get(k).cloned().unwrap_or_else(|| none.clone())).collect()
}

/// Where the text stands in a list: the numbering of the item before (0: none).
#[derive(Default)]
pub struct Place {
    now: usize,
}

impl Place {
    /// Something that is no item of a list: the next item begins a new one.
    pub fn end(&mut self) {
        self.now = 0;
    }
}

impl Lists {
    pub fn new(doc: &Document) -> Self {
        Lists { headings: !doc.look.x.outline.is_empty(), ..Default::default() }
    }

    /// The numbering (from 1) of an item, `number` as ListCounter counted it.
    pub fn of(&mut self, place: &mut Place, list: &ListInfo, number: u32) -> usize {
        // A new list, or one of another kind at the first level, gets a numbering of its own.
        if place.now == 0 || (list.level == 0 && number == list.start.max(1)) {
            self.defs.push(Def::default());
            place.now = self.defs.len();
        }
        let def = &mut self.defs[place.now - 1];
        let level = usize::from(list.level.min(8));
        if def.levels.len() <= level {
            def.levels.resize(level + 1, Kind::default());
        }
        if def.levels[level].1.is_empty() {
            def.levels[level] = (list.ordered, list.format.clone(), list.start.max(1));
        }
        place.now
    }
}

impl Def {
    /// What a level is; one that no item uses follows the first.
    pub fn level(&self, level: usize) -> Kind {
        self.levels.get(level).filter(|(_, f, _)| !f.is_empty()).cloned().unwrap_or_else(|| {
            let ordered = self.levels.first().is_some_and(|l| l.0);
            let usual = if ordered { ["decimal", "lower-alpha", "lower-roman"] } else { ["disc", "circle", "square"] };
            (ordered, usual[level % 3].to_string(), 1)
        })
    }
}

/// How a level of a list is written: the name of its number format, and its text ("%1.", "•").
pub fn written(ordered: bool, format: &str, level: usize) -> (&'static str, String) {
    let (base, own) = pagex::list_parts(format);
    if ordered {
        let text = match own {
            Some(own) => own.to_string(),
            None if base == "none" => String::new(),
            None if base.starts_with("circled") => format!("%{}", level + 1),
            None => format!("%{}.", level + 1),
        };
        return (pagex::word_format(base), text);
    }
    ("bullet", crate::util::list_marker(format, false, 1))
}

/// A level of the headings' numbers the same way.
pub fn heading(level: &NumLevel) -> (&'static str, String) {
    (pagex::word_format(&level.format), level.text.clone())
}

/// The number formats as the binary format and the rich text format number them.
const CODES: [(u8, &str); 24] = [
    (0, "decimal"),
    (1, "upperRoman"),
    (2, "lowerRoman"),
    (3, "upperLetter"),
    (4, "lowerLetter"),
    (5, "ordinal"),
    (9, "chicago"),
    (10, "ideographDigital"),
    (11, "japaneseCounting"),
    (18, "decimalEnclosedCircle"),
    (22, "decimalZero"),
    (23, "bullet"),
    (24, "ganada"),
    (25, "chosung"),
    (28, "decimalEnclosedCircleChinese"),
    (30, "ideographTraditional"),
    (33, "taiwaneseCounting"),
    (37, "chineseCounting"),
    (39, "chineseCountingThousand"),
    (41, "koreanDigital"),
    (42, "koreanCounting"),
    (43, "koreanLegal"),
    (44, "koreanDigital2"),
    (255, "none"),
];

pub fn code(format: &str) -> u8 {
    CODES.iter().find(|(_, f)| *f == format).map_or(0, |(n, _)| *n)
}

pub fn format_of(code: u8) -> &'static str {
    CODES.iter().find(|(n, _)| *n == code).map_or("decimal", |(_, f)| *f)
}

/// "%1.%2)" as those formats have it: each number as a character (0: the first level's), and where they stand (from 1).
pub fn template(text: &str, level: usize) -> (Vec<u16>, Vec<u8>) {
    let (mut units, mut places) = (Vec::new(), Vec::new());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match chars.peek().and_then(|d| d.to_digit(10)).filter(|d| c == '%' && *d > 0) {
            Some(d) => {
                chars.next();
                // (The number of a level below is none.)
                if d as usize - 1 <= level {
                    units.push(d as u16 - 1);
                    places.push(units.len() as u8);
                }
            }
            None => units.extend(c.encode_utf16(&mut [0; 2]).iter()),
        }
    }
    units.truncate(200);
    places.retain(|p| usize::from(*p) <= units.len());
    (units, places)
}

/// The other way round.
pub fn text_of(units: &[u16]) -> String {
    let mut out = String::new();
    for c in char::decode_utf16(units.iter().copied()).map(|c| c.unwrap_or('\u{fffd}')) {
        match c as u32 {
            n @ 0..=8 => out.push_str(&format!("%{}", n + 1)),
            _ => out.push(c),
        }
    }
    out
}

/// A level that was read.
#[derive(Clone, Debug, Default)]
pub struct Level {
    pub code: u8,
    pub text: String,
    pub start: u32,
}

impl Level {
    /// An item of a list at this level (None: it shows nothing).
    pub fn item(&self, level: u8) -> Option<ListInfo> {
        let name = format_of(self.code);
        let (ordered, format) = match name {
            "none" if self.text.trim().is_empty() => return None,
            // (Words without a number are a bullet of the document's own.)
            "none" => (false, format!("bullet:{}", self.text)),
            _ => crate::import::docx::number_format(name, &self.text, level),
        };
        Some(ListInfo { ordered, level, format, start: self.start.max(1), checked: None })
    }
}

/// The headings' numbers from the levels of the numbering that their styles share.
pub fn outline(levels: &[Level]) -> Vec<NumLevel> {
    let mut out: Vec<NumLevel> = (levels.iter().take(6))
        .map(|l| {
            let name = format_of(l.code);
            let text = if matches!(name, "none" | "bullet") { String::new() } else { l.text.clone() };
            NumLevel { format: pagex::own_format(name).into(), text, start: if l.start > 1 { l.start } else { 0 } }
        })
        .collect();
    while out.last().is_some_and(|l| l.text.is_empty()) {
        out.pop();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn texts_with_numbers_go_both_ways() {
        let (units, places) = template("제%1장 %2.", 1);
        assert_eq!((units[1], units[4], places), (0, 1, vec![2, 5]));
        assert_eq!(text_of(&units), "제%1장 %2.");
        assert_eq!(text_of(&template("%1.%3", 1).0), "%1.");
        assert_eq!(template("100%", 0).1, Vec::<u8>::new());
    }

    #[test]
    fn levels_read_as_they_were_written() {
        for (ordered, format) in [(true, "decimal"), (true, "hangul"), (true, "circled"), (true, "upper-roman:(%1)"), (false, "square"), (false, "bullet:★"), (false, "dash"), (true, "korean-digital")] {
            let (name, text) = written(ordered, format, 0);
            let item = Level { code: code(name), text: text_of(&template(&text, 0).0), start: 3 }.item(0).expect("an item");
            assert_eq!((item.ordered, item.format.as_str(), item.start), (ordered, format, 3));
        }
    }
}
