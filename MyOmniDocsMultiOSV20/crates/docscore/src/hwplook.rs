//! What the two Korean word processor formats (HWP 5.0 and HWPX) say about letters by their language,
//! tab stops, the shape of notes and master pages, as both the readers and the writers need it.

use crate::model::*;
use crate::pagex::NoteLook;
use crate::util::{self, round2};
use std::collections::BTreeMap;

// ───────────────────────── letters by language

/// The language slot a letter is set in (0 Hangul, 1 Latin, 2 Hanja, 3 Japanese, 4 other, 5 symbols,
/// 6 the user's). Spaces and ASCII punctuation go with the letter `before` them.
pub fn slot(c: char, before: usize) -> usize {
    match c as u32 {
        0..=0x20 | 0xA0 | 0xAD => before,
        n if n < 0x80 && !c.is_ascii_alphanumeric() => before,
        0x318D => 6,
        0x30..=0x7A | 0xA1..=0xFF | 0x100..=0x24F | 0x1E00..=0x1EFF | 0x2018..=0x201F => 1,
        0x1100..=0x11FF | 0x3130..=0x318F | 0xAC00..=0xD7FF | 0xA960..=0xA97F => 0,
        0x2E80..=0x2FDF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x20000..=0x3FFFF => 2,
        0x3040..=0x30FF | 0x31F0..=0x31FF => 3,
        0x370..=0x52F | 0x2010..=0x2017 | 0x2020..=0x2BFF | 0x3000..=0x303F | 0x3200..=0x33FF | 0xFF01..=0xFF60 | 0xFFE0..=0xFFE6 => 5,
        _ => 0,
    }
}

// ───────────────────────── tab stops

/// A tab definition: its stops, and whether a right one stands at the end of the line.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Tabs {
    pub stops: Vec<TabStop>,
    pub right: bool,
}

const TAB_KINDS: [(&str, &str); 4] = [("left", "LEFT"), ("right", "RIGHT"), ("center", "CENTER"), ("decimal", "DECIMAL")];

fn leader(line: &str, none: bool) -> String {
    if none {
        return String::new();
    }
    match line {
        "dotted" => "dot",
        "dashed" => "hyphen",
        _ => "underscore",
    }
    .into()
}
fn leader_line(leader: &str) -> &'static str {
    match leader {
        "dot" => "dotted",
        "hyphen" => "dashed",
        _ => "solid",
    }
}

/// A tab stop from its place (200 per point), its kind and its fill in the binary format's numbers.
fn stop(pos: i64, kind: usize, leader: String) -> TabStop {
    TabStop { pos: round2(pos as f32 / 200.0), kind: TAB_KINDS.get(kind).map_or("left", |k| k.0).into(), leader }
}

fn sorted(mut tabs: Tabs) -> Tabs {
    tabs.stops.retain(|t| t.pos > 0.0);
    tabs.stops.sort_by(|a, b| a.pos.total_cmp(&b.pos));
    tabs
}

fn le(data: &[u8], at: usize, n: usize) -> u32 {
    (0..n).map(|k| u32::from(data.get(at + k).copied().unwrap_or(0)) << (8 * k)).sum()
}

/// A TAB_DEF record.
pub fn read_tabs(data: &[u8]) -> Tabs {
    let count = (le(data, 4, 4) as usize).min(data.len().saturating_sub(8) / 8);
    let stops = (0..count)
        .map(|k| 8 + k * 8)
        .map(|at| stop(i64::from(le(data, at, 4) as i32), le(data, at + 4, 1) as usize, leader(crate::hwpfields::line_of_number(le(data, at + 5, 1) as u8), le(data, at + 5, 1) == 0)))
        .collect();
    sorted(Tabs { stops, right: le(data, 0, 4) & 2 != 0 })
}

/// The stops of a paragraph as the records of its TAB_DEF.
pub fn tabs_record(tabs: &[TabStop]) -> Vec<u8> {
    let mut out = vec![0; 4];
    out.extend((tabs.len() as u32).to_le_bytes());
    for t in tabs {
        out.extend(((t.pos * 200.0).round() as i32).to_le_bytes());
        out.push(TAB_KINDS.iter().position(|k| k.0 == t.kind).unwrap_or(0) as u8);
        out.push(if t.leader.is_empty() { 0 } else { crate::hwpfields::line_number(leader_line(&t.leader)) });
        out.extend([0, 0]);
    }
    out
}

/// An hh:tabPr element: its own stops, or those of the branch with the doubled values.
pub fn read_tab_pr(node: util::Node) -> Tabs {
    let items = |n: util::Node, scale: i64| -> Vec<TabStop> {
        util::children(n, "tabItem")
            .map(|t| {
                let pos = util::attr(t, "pos").and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
                let kind = util::attr(t, "type").and_then(|v| TAB_KINDS.iter().position(|k| k.1 == v)).unwrap_or(0);
                let fill = util::attr(t, "leader").unwrap_or("NONE");
                stop(pos * scale, kind, leader(crate::hwpfields::line_of_name(fill), fill == "NONE"))
            })
            .collect()
    };
    let mut stops = items(node, 1);
    for switch in util::children(node, "switch") {
        let part = util::child(switch, "default").map(|d| items(d, 1)).filter(|s| !s.is_empty());
        stops.extend(part.unwrap_or_else(|| util::child(switch, "case").map(|c| items(c, 2)).unwrap_or_default()));
    }
    sorted(Tabs { stops, right: matches!(util::attr(node, "autoTabRight"), Some("1" | "true")) })
}

pub fn tab_pr(id: usize, tabs: &[TabStop], unit_ns: &str) -> String {
    let items = |scale: i64, unit: &str| -> String {
        tabs.iter()
            .map(|t| {
                let pos = (t.pos * 200.0).round() as i64 / scale;
                let kind = TAB_KINDS.iter().find(|k| k.0 == t.kind).map_or("LEFT", |k| k.1);
                let fill = if t.leader.is_empty() { "NONE" } else { crate::hwpfields::line_name(leader_line(&t.leader)) };
                format!(r#"<hh:tabItem pos="{pos}" type="{kind}" leader="{fill}"{unit}/>"#)
            })
            .collect()
    };
    if tabs.is_empty() {
        return format!(r#"<hh:tabPr id="{id}" autoTabLeft="0" autoTabRight="0"/>"#);
    }
    format!(r#"<hh:tabPr id="{id}" autoTabLeft="0" autoTabRight="0"><hp:switch><hp:case hp:required-namespace="{unit_ns}">{}</hp:case><hp:default>{}</hp:default></hp:switch></hh:tabPr>"#, items(2, r#" unit="HWPUNIT""#), items(1, ""))
}

// ───────────────────────── numbers of lists

/// The numbers as a program that reads a file counts them: those of a numbering go on wherever it is
/// used again; a new one takes over the levels above from the one before it.
#[derive(Debug, Default)]
pub struct Counts {
    pub id: usize,
    now: [u32; 10],
    before: std::collections::HashMap<usize, [u32; 10]>,
}

impl Counts {
    /// The numbers with the next item of a numbering, at a level that starts with `start`.
    pub fn next(&self, id: usize, level: usize, start: u32) -> [u32; 10] {
        let level = level.min(9);
        let mut n = if id == self.id {
            self.now
        } else {
            self.before.get(&id).copied().unwrap_or_else(|| std::array::from_fn(|k| if k < level { self.now[k] } else { 0 }))
        };
        n[level] = if n[level] == 0 { start.max(1) } else { n[level] + 1 };
        n[level + 1..].fill(0);
        n
    }

    pub fn set(&mut self, id: usize, now: [u32; 10]) {
        if id != self.id {
            self.before.insert(self.id, self.now);
            self.id = id;
        }
        self.now = now;
    }
}

/// The items of the lists, each read with its own number as its start: a list of the model counts by
/// itself and starts anew after other text, so only its first items say where.
pub fn settle_lists(doc: &mut Document) {
    fn walk(blocks: &mut [Block]) {
        let mut counter = crate::export::ListCounter::default();
        let mut first: Vec<u32> = Vec::new();
        for b in blocks {
            match b {
                Block::Paragraph(p) => {
                    if let Some(list) = p.list.as_mut().filter(|l| l.ordered) {
                        let level = usize::from(list.level);
                        first.resize(first.len().max(level + 1), 1);
                        if counter.fresh(list) {
                            first[level] = list.start;
                        } else {
                            list.start = first[level];
                        }
                    }
                    counter.next(p.list.as_ref());
                }
                Block::Table(t) => {
                    counter.next(None);
                    t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| walk(&mut c.blocks));
                }
                _ => {}
            }
        }
    }
    crate::ownstyles::for_each_story(doc, &mut |blocks| walk(blocks));
}

// ───────────────────────── notes

/// The shape of footnotes or of endnotes as the formats have it.
#[derive(Debug, Clone, PartialEq)]
pub struct NoteShape {
    pub format: String,
    /// The letters before and after the number.
    pub around: [String; 2],
    /// 0 goes on, 1 each section, 2 each page.
    pub restart: u8,
    pub start: u32,
    /// HWPUNIT; negative: -1 5 cm, -2 2 cm, -3 a third of the column, -4 the column.
    pub length: i64,
    /// CSS ("": no line).
    pub line: String,
    /// Above and below the line and between the notes (HWPUNIT).
    pub gaps: [i64; 3],
}

pub const GAPS: [i64; 3] = [850, 567, 283];
const WHOLE: i64 = 14_692_344;

/// A FOOTNOTE_SHAPE record.
pub fn read_note_shape(d: &[u8]) -> NoteShape {
    let attr = le(d, 0, 4);
    let i16_at = |at: usize| i64::from(le(d, at, 2) as u16 as i16);
    // (Older files have the length in two bytes and one byte less of everything after it.)
    let (length, at) = if d.len() >= 28 { (i64::from(le(d, 12, 4) as i32), 16) } else { (i16_at(12), 14) };
    let kind = le(d, at + 6, 1) as u8;
    NoteShape {
        format: crate::hwpfields::number_of_code(attr & 0xFF).into(),
        around: [6, 8].map(|at| char::from_u32(le(d, at, 2)).filter(|c| *c >= ' ').map(String::from).unwrap_or_default()),
        restart: ((attr >> 10) & 3) as u8,
        start: le(d, 10, 2),
        length,
        line: if kind == 0 { String::new() } else { crate::cellborders::line(util::mm_to_pt(crate::hwpfields::WIDTHS[(le(d, at + 7, 1) as usize).min(15)]), crate::hwpfields::line_of_number(kind), &crate::import::hwpdoc::colorref(le(d, at + 8, 4))) },
        gaps: [i16_at(at), i16_at(at + 2), i16_at(at + 4)],
    }
}

impl NoteShape {
    /// What the document's look says about footnotes (or endnotes).
    pub fn of(look: &NoteLook, endnote: bool) -> NoteShape {
        let (format, start, restart) = if endnote { (if look.end_format.is_empty() { "lower-roman" } else { &look.end_format }, look.end_start, "") } else { (if look.foot_format.is_empty() { "decimal" } else { look.foot_format.as_str() }, look.foot_start, look.foot_restart.as_str()) };
        let gap = |v: f32, usual: i64| if v > 0.0 { (v * 100.0).round() as i64 } else { usual };
        let text = if endnote { &look.end_text } else { &look.foot_text };
        let around = text.split_once("%1").map_or([String::new(), String::new()], |(a, b)| [a.into(), b.into()]);
        NoteShape {
            format: format.into(),
            around,
            restart: match restart {
                "section" => 1,
                "page" => 2,
                _ => 0,
            },
            start: start.max(1),
            length: if look.rule_length <= 0.0 { -1 } else if look.rule_length >= 99.5 { WHOLE } else { -(look.rule_length * 100.0) as i64 },
            line: match look.rule.as_str() {
                "" => "0.34pt solid #000000".into(),
                "none" => String::new(),
                r => r.into(),
            },
            gaps: [gap(look.above, GAPS[0]), gap(look.below, GAPS[1]), gap(look.between, GAPS[2])],
        }
    }

    /// The length in HWPUNIT for a text as wide as `width` (a share of it was kept as a negative number of 1/100 %).
    fn units(&self, width: i64) -> i64 {
        if self.length < -4 { width * -self.length / 10_000 } else { self.length }
    }

    pub fn record(&self, width: i64, endnote: bool) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend((crate::hwpfields::number_code(&self.format) | u32::from(self.restart) << 10).to_le_bytes());
        // (The user's letter, what is before the number and after it: one letter each.)
        let side = |k: usize| self.around[k].encode_utf16().next().unwrap_or(0);
        for v in [0u16, side(0), side(1), self.start as u16] {
            out.extend(v.to_le_bytes());
        }
        let length = if endnote && self.length == -1 { WHOLE } else { self.units(width) };
        out.extend((length as i32).to_le_bytes());
        for v in self.gaps {
            out.extend((v as i16).to_le_bytes());
        }
        let (w, style, color) = crate::cellborders::parts(&self.line).map_or((0.34, "", String::new()), |(w, s, c)| (w, s, c));
        out.push(if self.line.is_empty() { 0 } else { crate::hwpfields::line_number(style) });
        out.push(crate::hwpfields::width_number(w) as u8);
        let (r, g, b) = util::rgb(&color).unwrap_or((0, 0, 0));
        out.extend([r, g, b, 0]);
        out
    }

    pub fn xml(&self, width: i64, endnote: bool) -> String {
        let (w, style, color) = crate::cellborders::parts(&self.line).map_or((0.34, "", "#000000".to_string()), |(w, s, c)| (w, s, c));
        format!(
            r#"<hp:autoNumFormat type="{}" userChar="" prefixChar="{}" suffixChar="{}" supscript="0"/><hp:noteLine length="{}" type="{}" width="{} mm" color="{}"/><hp:noteSpacing betweenNotes="{}" belowLine="{}" aboveLine="{}"/><hp:numbering type="{}" newNum="{}"/><hp:placement place="{}" beneathText="0"/>"#,
            crate::hwpfields::number_name(&self.format),
            util::xml_escape(&self.around[0]),
            util::xml_escape(&self.around[1]),
            if endnote && self.length == -1 { WHOLE } else { self.units(width) },
            if self.line.is_empty() { "NONE" } else { crate::hwpfields::line_name(style) },
            crate::hwpfields::WIDTHS[crate::hwpfields::width_number(w)],
            color.to_uppercase(),
            self.gaps[2],
            self.gaps[1],
            self.gaps[0],
            ["CONTINUOUS", "ON_SECTION", "ON_PAGE"][usize::from(self.restart.min(2))],
            self.start.max(1),
            if endnote { "END_OF_DOCUMENT" } else { "EACH_COLUMN" },
        )
    }

    /// An hp:footNotePr or hp:endNotePr element.
    pub fn read(node: util::Node) -> NoteShape {
        let of = |name: &str, key: &str| util::child(node, name).and_then(|n| util::attr(n, key)).unwrap_or("").to_string();
        let n = |name: &str, key: &str, usual: i64| of(name, key).parse::<i64>().unwrap_or(usual);
        let kind = of("noteLine", "type");
        NoteShape {
            format: crate::hwpfields::number_of_name(&of("autoNumFormat", "type")).into(),
            around: [of("autoNumFormat", "prefixChar"), of("autoNumFormat", "suffixChar")],
            restart: match of("numbering", "type").as_str() {
                "ON_SECTION" => 1,
                "ON_PAGE" => 2,
                _ => 0,
            },
            start: n("numbering", "newNum", 1).clamp(0, 9999) as u32,
            length: n("noteLine", "length", -1) as i32 as i64,
            line: if matches!(kind.as_str(), "" | "NONE") { String::new() } else { crate::cellborders::line(util::parse_length(&of("noteLine", "width")).unwrap_or(0.34), crate::hwpfields::line_of_name(&kind), &of("noteLine", "color")) },
            gaps: [n("noteSpacing", "aboveLine", GAPS[0]), n("noteSpacing", "belowLine", GAPS[1]), n("noteSpacing", "betweenNotes", GAPS[2])],
        }
    }
}

/// The look of a document's notes from the two shapes of its first section (`width`: of its text,
/// HWPUNIT). None: what the model has without one.
pub fn note_look(foot: &NoteShape, end: &NoteShape, width: i64, endnotes: bool) -> Option<NoteLook> {
    let usual = |v: i64, usual: i64| if (v - usual).abs() <= 2 || v <= 0 { 0.0 } else { round2(v as f32 / 100.0) };
    let wide = width.max(1) as f32;
    let length = match foot.length {
        -1 | -3 | 0 => 0.0,
        -2 => round2(5669.0 / wide * 100.0),
        -4 => 100.0,
        n if n < 0 || n as f32 >= wide * 0.99 => 100.0,
        n => round2(n as f32 / wide * 100.0),
    };
    let text = |s: &NoteShape| if s.around.iter().all(String::is_empty) { String::new() } else { format!("{}%1{}", s.around[0], s.around[1]) };
    let look = NoteLook {
        foot_text: text(foot),
        end_text: if endnotes { text(end) } else { String::new() },
        foot_format: if foot.format == "decimal" { String::new() } else { foot.format.clone() },
        end_format: if end.format == "lower-roman" || !endnotes { String::new() } else { end.format.clone() },
        foot_start: if foot.start > 1 { foot.start } else { 0 },
        end_start: if end.start > 1 { end.start } else { 0 },
        foot_restart: ["", "section", "page", ""][usize::from(foot.restart & 3)].into(),
        foot_place: String::new(),
        rule_length: length,
        rule: match crate::cellborders::parts(&foot.line) {
            None => "none".into(),
            Some((w, "solid", c)) if w < 0.4 && c == "#000000" => String::new(),
            Some(_) => foot.line.clone(),
        },
        above: usual(foot.gaps[0], GAPS[0]),
        below: usual(foot.gaps[1], GAPS[1]),
        between: usual(foot.gaps[2], GAPS[2]),
    };
    (look != NoteLook::default()).then_some(look)
}

// ───────────────────────── master pages

/// Which pages a master page is for, in the order the binary format has them, with the package format's
/// names and the bit of the section's property.
pub const MASTERS: [(&str, &str, u32); 4] = [("all", "BOTH", 1 << 29), ("even", "EVEN", 1 << 30), ("odd", "ODD", 1 << 31), ("last", "LAST_PAGE", 0)];

/// Master pages read from a file (their blocks) as the model keeps them.
pub fn master_html(pages: Vec<(&'static str, Vec<Block>)>) -> BTreeMap<String, String> {
    let empty = Document::new();
    let mut out = BTreeMap::new();
    for (which, blocks) in pages {
        if !crate::pagex::blank(&blocks) {
            out.entry(which.to_string()).or_insert_with(|| crate::export::html::blocks(&mut crate::export::html::Ctx::notes(&empty), &blocks));
        }
    }
    out
}

/// The names of `n` master pages of a section in the binary format, from its property and what each says of itself.
pub fn master_names(property: u32, extended: &[u32]) -> Vec<&'static str> {
    let plain = extended.iter().filter(|e| **e == 0).count();
    let set: Vec<&str> = MASTERS[..3].iter().filter(|m| property & m.2 != 0).map(|m| m.0).collect();
    let mut names = if set.len() == plain { set } else { vec!["all", "odd", "even"] }.into_iter();
    extended.iter().map(|e| if *e == 0 { names.next().unwrap_or("") } else if *e == 3 { "last" } else { "" }).collect()
}

/// The master pages of each section, in order (a section without its own has those of the one before it).
pub fn masters_of<'d>(doc: &'d Document, page: &'d PageSetup) -> Vec<(usize, &'d str)> {
    let mut now = &doc.look.x.master;
    for p in doc.blocks.iter().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).chain(std::iter::once(&doc.page)) {
        if let Some(own) = &p.x.master {
            now = own;
        }
        if std::ptr::eq(p, page) {
            break;
        }
    }
    MASTERS.iter().enumerate().filter_map(|(k, m)| now.get(m.0).filter(|h| !h.trim().is_empty()).map(|h| (k, h.as_str()))).collect()
}

// ───────────────────────── styles and the letters over them

/// A style that makes its letters bold (slanted, underlined): the runs need not say so when all of them
/// are; where some are not, the style cannot say it (a run has no "not bold").
pub fn settle_styles(doc: &mut Document) {
    #[derive(Default, Clone, Copy)]
    struct Seen {
        not: [bool; 3],
    }
    fn walk(blocks: &mut [Block], each: &mut dyn FnMut(&str, &mut Marks)) {
        for b in blocks {
            match b {
                Block::Paragraph(p) => {
                    let Paragraph { style, inlines, .. } = p;
                    for i in inlines {
                        if let Inline::Text(r) = i {
                            each(style, &mut r.marks);
                        }
                    }
                }
                Block::Table(t) => t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| walk(&mut c.blocks, each)),
                _ => {}
            }
        }
    }
    let plain = |m: &Marks| m.underline == "single" && m.x.line_color.is_empty();
    let mut seen: std::collections::HashMap<String, Seen> = Default::default();
    crate::ownstyles::for_each_story(doc, &mut |blocks| {
        walk(blocks, &mut |style, m| {
            if !seen.contains_key(style) {
                seen.insert(style.to_string(), Seen::default());
            }
            if let Some(s) = seen.get_mut(style) {
                s.not[0] |= !m.bold;
                s.not[1] |= !m.italic;
                s.not[2] |= !plain(m);
            }
        });
    });
    let mut strip: std::collections::HashMap<String, [bool; 3]> = Default::default();
    for spec in &mut doc.styles {
        let not = seen.get(&spec.id).copied().unwrap_or_default().not;
        let mut on = [false; 3];
        for (k, flag) in [&mut spec.bold, &mut spec.italic, &mut spec.underline].into_iter().enumerate() {
            if *flag == Some(true) {
                if not[k] { *flag = Some(false) } else { on[k] = true }
            }
        }
        strip.insert(spec.id.clone(), on);
    }
    crate::ownstyles::for_each_story(doc, &mut |blocks| {
        walk(blocks, &mut |style, m| {
            let Some(on) = strip.get(style) else { return };
            m.bold &= !on[0];
            m.italic &= !on[1];
            if on[2] {
                m.underline.clear();
            }
        });
    });
}

/// The styles every file of the format comes with: they are listed only when a paragraph has them.
pub fn usual_style(name: &str) -> bool {
    let name: String = name.split_whitespace().collect();
    ["바탕글", "본문", "개요", "쪽번호", "머리말", "꼬리말", "각주", "미주", "메모", "차례", "캡션", "줄번호", "하이퍼링크"].iter().any(|n| name.starts_with(n))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn letters_have_the_slot_of_their_language() {
        let mut before = 0;
        let slots: Vec<usize> = "가 A-1 漢, “た” ※·ㆍ"
            .chars()
            .map(|c| {
                before = slot(c, before);
                before
            })
            .collect();
        assert_eq!(slots, [0, 0, 1, 1, 1, 1, 2, 2, 2, 1, 3, 1, 1, 5, 1, 6]);
    }

    #[test]
    fn tabs_and_notes_survive_their_records() {
        let tabs = vec![TabStop { pos: 72.0, kind: "left".into(), leader: String::new() }, TabStop { pos: 231.38, kind: "right".into(), leader: "dot".into() }, TabStop { pos: 300.0, kind: "decimal".into(), leader: "hyphen".into() }];
        assert_eq!(read_tabs(&tabs_record(&tabs)).stops, tabs);
        let xml = tab_pr(1, &tabs, "urn:x").replace("<hh:tabPr ", r#"<hh:tabPr xmlns:hh="h" xmlns:hp="p" "#);
        let doc = util::parse_xml(&xml).unwrap();
        assert_eq!(read_tab_pr(doc.root_element()).stops, tabs);

        let look = NoteLook { foot_format: "circled".into(), end_format: "decimal".into(), foot_start: 3, foot_restart: "page".into(), rule_length: 50.0, rule: "1.42pt dashed #ff0000".into(), above: 12.0, ..Default::default() };
        let width = 42520;
        let (foot, end) = (NoteShape::of(&look, false), NoteShape::of(&look, true));
        let back = note_look(&read_note_shape(&foot.record(width, false)), &read_note_shape(&end.record(width, true)), width, true);
        assert_eq!(back.as_ref(), Some(&look));
        let xml = |s: &NoteShape, e: bool| format!(r#"<a xmlns:hp="p">{}</a>"#, s.xml(width, e));
        let (a, b) = (xml(&foot, false), xml(&end, true));
        let (a, b) = (util::parse_xml(&a).unwrap(), util::parse_xml(&b).unwrap());
        assert_eq!(note_look(&NoteShape::read(a.root_element()), &NoteShape::read(b.root_element()), width, true).as_ref(), Some(&look));
        // Nothing of its own: nothing comes back.
        let usual = NoteLook::default();
        assert_eq!(note_look(&read_note_shape(&NoteShape::of(&usual, false).record(width, false)), &read_note_shape(&NoteShape::of(&usual, true).record(width, true)), width, true), None);
    }
}
