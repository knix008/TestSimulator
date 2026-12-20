//! The finer formatting (fmtx.rs, pagex.rs) as Rich Text Format control words, written and read.

use crate::cellborders;
use crate::model::{PageSetup, Paragraph};
use crate::pagex::LineNumbers;
use crate::util::{mm_to_twips, pt_to_mm, pt_to_twips, round2, twips_to_pt};

const SIDES: [&str; 4] = ["t", "r", "b", "l"];

/// The colour table: a colour's number.
pub type Colors<'a> = &'a mut dyn FnMut(&str) -> usize;

/// One border after the word that says where it is.
pub fn line(css: &str, space: f32, colors: Colors) -> String {
    let Some((w, style, color)) = cellborders::parts(css) else { return "\\brdrnone".into() };
    let (kind, w) = match style {
        "dashed" => ("\\brdrdash", w),
        "dotted" => ("\\brdrdot", w),
        // (A double line's width is one of its lines'.)
        "double" => ("\\brdrdb", w / 3.0),
        _ => ("\\brdrs", w),
    };
    let space = if space > 0.0 { format!("\\brsp{}", pt_to_twips(space)) } else { String::new() };
    format!("{kind}\\brdrw{}{space}\\brdrcf{}", pt_to_twips(w).max(1), colors(&color))
}

/// Letters: what CharX has, but for the second font.
pub fn letters(x: &crate::fmtx::CharX, colors: Colors) -> String {
    let mut out = String::new();
    if x.scale > 0.0 {
        out.push_str(&format!("\\charscalex{}", x.scale.round()));
    }
    if x.rise != 0.0 {
        out.push_str(&format!("\\{}{}", if x.rise > 0.0 { "up" } else { "dn" }, (x.rise.abs() * 2.0).round()));
    }
    out.push_str(match x.emphasis.as_str() {
        "" => "",
        "circle" | "open-circle" => "\\acccircle",
        "sesame" => "\\acccomma",
        "under-dot" => "\\accunderdot",
        _ => "\\accdot",
    });
    if !x.line_color.is_empty() {
        out.push_str(&format!("\\ulc{}", colors(&x.line_color)));
    }
    if x.double_strike {
        out.push_str("\\striked1");
    }
    if x.hidden {
        out.push_str("\\v");
    }
    if !x.border.is_empty() {
        out.push_str(&format!("\\chbrdr{}", line(&x.border, 0.0, colors)));
    }
    if x.lang == "zxx" {
        out.push_str("\\noproof");
    } else if let Some(n) = language_number(&x.lang) {
        out.push_str(&format!("\\lang{}{n}", if east_asian(&x.lang) { "fe" } else { "" }));
    }
    out
}

/// A paragraph: all but the spacing of its lines.
pub fn paragraph(p: &Paragraph, colors: Colors) -> String {
    let x = &p.x;
    let mut out = String::new();
    let sides: Vec<String> = if x.has_borders() { x.borders.clone() } else if p.border.is_empty() { Vec::new() } else { vec![p.border.clone(); 4] };
    for (side, css) in SIDES.iter().zip(&sides).filter(|(_, css)| !css.is_empty()) {
        out.push_str(&format!("\\brdr{side}{}", line(css, if x.padding > 0.0 { x.padding } else { 4.0 }, colors)));
    }
    if x.outline > 0 {
        out.push_str(&format!("\\outlinelevel{}", x.outline - 1));
    }
    for (on, word) in [(x.no_line_numbers, "\\noline"), (x.no_hyphens, "\\hyphpar0"), (x.widows, "\\nowidctlpar"), (x.contextual, "\\contextualspace")] {
        if on {
            out.push_str(word);
        }
    }
    out.push_str(match x.valign.as_str() {
        "top" => "\\fahang",
        "center" => "\\facenter",
        "bottom" => "\\favar",
        _ => "",
    });
    out
}

pub const FORMATS: [(&str, &str); 12] = [
    ("decimal", "pgndec"),
    ("lower-roman", "pgnlcrm"),
    ("upper-roman", "pgnucrm"),
    ("lower-alpha", "pgnlcltr"),
    ("upper-alpha", "pgnucltr"),
    ("hangul", "pgnganada"),
    ("hangul-jamo", "pgnchosung"),
    ("korean-digital", "pgndbnumk"),
    ("hanja", "pgndbnum"),
    ("circled", "pgncnum"),
    ("heavenly-stem-hanja", "pgnzodiac"),
    ("heavenly-stem", "pgnzodiac"),
];

/// Languages as these formats number them.
pub const LANGUAGES: [(&str, u16); 31] = [
    ("ko-KR", 0x0412), ("en-US", 0x0409), ("en-GB", 0x0809), ("ja-JP", 0x0411), ("zh-CN", 0x0804), ("zh-TW", 0x0404), ("de-DE", 0x0407), ("fr-FR", 0x040C),
    ("es-ES", 0x0C0A), ("it-IT", 0x0410), ("pt-BR", 0x0416), ("pt-PT", 0x0816), ("ru-RU", 0x0419), ("nl-NL", 0x0413), ("pl-PL", 0x0415), ("sv-SE", 0x041D),
    ("da-DK", 0x0406), ("nb-NO", 0x0414), ("fi-FI", 0x040B), ("cs-CZ", 0x0405), ("hu-HU", 0x040E), ("tr-TR", 0x041F), ("el-GR", 0x0408), ("uk-UA", 0x0422),
    ("ar-SA", 0x0401), ("he-IL", 0x040D), ("th-TH", 0x041E), ("vi-VN", 0x042A), ("id-ID", 0x0421), ("hi-IN", 0x0439), ("ro-RO", 0x0418),
];

/// The number of a language ("ko" is the first that begins so).
pub fn language_number(name: &str) -> Option<u16> {
    LANGUAGES.iter().find(|(n, _)| n.eq_ignore_ascii_case(name) || (!name.contains('-') && n.split('-').next() == Some(name))).map(|(_, n)| *n)
}

pub fn language_name(number: u16) -> &'static str {
    LANGUAGES.iter().find(|(_, n)| *n == number).map_or("", |(l, _)| l)
}

/// Is this the language of East Asian letters?
pub fn east_asian(name: &str) -> bool {
    matches!(name.split('-').next(), Some("ko" | "ja" | "zh"))
}

/// Millimetres of a length in twips, without the crumbs of the rounding (11906: 210, not 210.01).
pub fn mm_of(twips: i32) -> f32 {
    let mm = pt_to_mm(twips_to_pt(twips as f32));
    let plain = (mm * 10.0).round() / 10.0;
    if mm_to_twips(plain) == i64::from(twips) { plain } else { round2(mm) }
}

/// How the numbers of notes read: the ending of \ftnn… and \aftnn….
const NOTE_FORMATS: [(&str, &str); 9] =
    [("decimal", "ar"), ("lower-alpha", "alc"), ("upper-alpha", "auc"), ("lower-roman", "rlc"), ("upper-roman", "ruc"), ("symbol", "chi"), ("circled", "cnum"), ("hangul", "ganada"), ("hangul-jamo", "chosung")];

/// How footnotes and endnotes are numbered.
pub fn notes(look: &crate::pagex::NoteLook) -> String {
    let mut out = String::new();
    for (word, format, start) in [("ftn", &look.foot_format, look.foot_start), ("aftn", &look.end_format, look.end_start)] {
        if let Some((_, f)) = NOTE_FORMATS.iter().find(|(f, _)| f == format) {
            out.push_str(&format!("\\{word}n{f}"));
        }
        if start > 1 {
            out.push_str(&format!("\\{word}start{start}"));
        }
    }
    out.push_str(match look.foot_restart.as_str() {
        "section" => "\\ftnrestart",
        "page" => "\\ftnrstpg",
        _ => "",
    });
    out
}

/// A word about notes; false: it is another.
pub fn notes_word(look: &mut Option<crate::pagex::NoteLook>, word: &str, n: i32) -> bool {
    let end = word.starts_with("aftn");
    let Some(rest) = word.strip_prefix(if end { "aftn" } else { "ftn" }) else { return false };
    if let Some((format, _)) = rest.strip_prefix('n').and_then(|f| NOTE_FORMATS.iter().find(|(_, w)| *w == f)) {
        // (The usual ones are not said.)
        if *format != if end { "lower-roman" } else { "decimal" } || look.is_some() {
            let look = look.get_or_insert_with(Default::default);
            *(if end { &mut look.end_format } else { &mut look.foot_format }) = (*format).into();
        }
        return true;
    }
    match rest {
        "start" if n > 1 => {
            let look = look.get_or_insert_with(Default::default);
            *(if end { &mut look.end_start } else { &mut look.foot_start }) = n as u32;
        }
        "restart" | "rstpg" if !end => look.get_or_insert_with(Default::default).foot_restart = if rest == "restart" { "section" } else { "page" }.into(),
        "tj" if !end => look.get_or_insert_with(Default::default).foot_place = "end".into(),
        "start" | "bj" | "rstcont" | "restart" => {}
        _ => return false,
    }
    true
}

/// A section's setup (after \sectd). `first`: the document's first, whose pages count from 1 anyway.
pub fn section(page: &PageSetup, first: bool, border: &str, line_numbers: bool, title: bool, colors: Colors) -> String {
    let x = &page.x;
    let tw = mm_to_twips;
    let mut out = String::from(if page.continuous {
        "\\sbknone"
    } else {
        match x.starts_on.as_str() {
            "odd" => "\\sbkodd",
            "even" => "\\sbkeven",
            _ => "\\sbkpage",
        }
    });
    out.push_str(&format!(
        "\\pgwsxn{}\\pghsxn{}\\marglsxn{}\\margrsxn{}\\margtsxn{}\\margbsxn{}\\headery{}\\footery{}{}",
        tw(page.width),
        tw(page.height),
        tw(page.margin_left),
        tw(page.margin_right),
        tw(page.margin_top),
        tw(page.margin_bottom),
        tw(page.header_distance),
        tw(page.footer_distance),
        if page.landscape() { "\\lndscpsxn" } else { "" }
    ));
    if x.gutter > 0.0 {
        out.push_str(&format!("\\guttersxn{}", tw(x.gutter)));
    }
    let n = page.columns.max(1);
    out.push_str(&format!("\\cols{n}\\colsx{}", tw(page.column_gap)));
    if n > 1 && x.columns.len() == usize::from(n) {
        for (k, [w, gap]) in x.columns.iter().enumerate() {
            out.push_str(&format!("\\colno{}\\colw{}\\colsr{}", k + 1, tw(*w), tw(*gap)));
        }
    }
    if page.column_line {
        out.push_str("\\linebetcol");
    }
    if title {
        out.push_str("\\titlepg");
    }
    if x.restart || (first && page.start_number > 1) {
        out.push_str(&format!("\\pgnstarts{}\\pgnrestart", page.start_number.max(1)));
    }
    if let Some((_, word)) = FORMATS.iter().find(|(f, _)| *f == x.number_format) {
        out.push_str(&format!("\\{word}"));
    }
    let lines = x.lines.clone().or_else(|| line_numbers.then(|| LineNumbers { restart: "page".into(), ..Default::default() }));
    if let Some(l) = lines {
        out.push_str(&format!("\\linemod{}\\linex{}", l.step.max(1), pt_to_twips(l.distance)));
        if l.start > 1 {
            out.push_str(&format!("\\linestarts{}", l.start));
        }
        out.push_str(match l.restart.as_str() {
            "page" => "\\lineppage",
            "section" => "\\linerestart",
            _ => "\\linecont",
        });
    }
    out.push_str(match x.valign.as_str() {
        "center" => "\\vertalc",
        "bottom" => "\\vertalb",
        _ => "",
    });
    let sides: Vec<String> = if x.has_borders() { x.borders.clone() } else if border.is_empty() { Vec::new() } else { vec![border.to_string(); 4] };
    if !sides.is_empty() {
        let pages = match x.border_pages.as_str() {
            "first" => 1,
            "notFirst" => 2,
            _ => 0,
        };
        out.push_str(&format!("\\pgbrdropt{}", pages | if x.border_text { 0 } else { 32 }));
        for (side, css) in SIDES.iter().zip(&sides).filter(|(_, css)| !css.is_empty()) {
            out.push_str(&format!("\\pgbrdr{side}{}", line(css, if x.border_space > 0.0 { x.border_space } else { 24.0 }, colors)));
        }
    }
    if page.vertical {
        out.push_str("\\stextflow1");
    }
    out
}

// ───────────────────────── reading

/// A border as its control words come in.
#[derive(Clone, Default, PartialEq, Debug)]
pub struct Line {
    style: &'static str,
    width: f32,
    space: f32,
    color: String,
}

impl Line {
    pub fn css(&self) -> String {
        if self.style.is_empty() {
            return String::new();
        }
        cellborders::line(if self.style == "double" { self.width * 3.0 } else { self.width }, self.style, &self.color)
    }
    /// Takes a control word that says how the line looks; false: it is another word.
    pub fn word(&mut self, word: &str, n: i32, colors: &[String]) -> bool {
        match word {
            "brdrs" | "brdrth" | "brdrhair" | "brdrsh" => self.style = "solid",
            "brdrdb" | "brdrtriple" => self.style = "double",
            "brdrdot" => self.style = "dotted",
            "brdrdash" | "brdrdashsm" | "brdrdashd" | "brdrdashdd" => self.style = "dashed",
            "brdrnone" | "brdrnil" | "brdrtbl" => self.style = "",
            "brdrw" => self.width = round2(twips_to_pt(n as f32)),
            "brsp" => self.space = twips_to_pt(n as f32),
            "brdrcf" => self.color = colors.get(n.max(0) as usize).cloned().unwrap_or_default(),
            _ => return false,
        }
        true
    }
}

/// Which border the words that follow are about.
#[derive(Clone, Copy, Default, PartialEq, Debug)]
pub enum Place {
    #[default]
    None,
    Letters,
    Paragraph(usize),
    /// All four sides of the paragraph.
    Box,
    Page(usize),
    /// A side of the cell being said.
    Cell(usize),
    /// Its line from corner to corner: down, up.
    Diagonal(usize),
}

pub fn place(word: &str) -> Option<Place> {
    let side = |s: &str| SIDES.iter().position(|n| *n == s);
    Some(match word {
        "chbrdr" => Place::Letters,
        "box" => Place::Box,
        "brdrbtw" | "brdrbar" => Place::None,
        _ if word.starts_with("pgbrdr") => Place::Page(side(&word[6..])?),
        _ if word.starts_with("clbrdr") => Place::Cell(side(&word[6..])?),
        _ if word.starts_with("trbrdr") => Place::None,
        _ => Place::Paragraph(side(word.strip_prefix("brdr")?)?),
    })
}

pub fn css_of(lines: &[Line; 4]) -> Vec<String> {
    lines.iter().map(Line::css).collect()
}

pub fn set_paragraph(p: &mut Paragraph, lines: &[Line; 4]) {
    let space = lines.iter().find(|l| !l.style.is_empty()).map_or(4.0, |l| l.space);
    crate::fmtx::set_borders(p, css_of(lines), space);
}

/// The page's borders as they have come so far.
pub fn set_page(page: &mut PageSetup, lines: &[Line; 4]) {
    page.x.borders = css_of(lines);
    let space = lines.iter().find(|l| !l.style.is_empty()).map_or(0.0, |l| l.space);
    page.x.border_space = if (space - 24.0).abs() < 0.5 { 0.0 } else { round2(space) };
}

/// A control word of a section; false: it is another word.
pub fn section_word(page: &mut PageSetup, word: &str, n: i32) -> bool {
    let mm = || mm_of(n);
    let x = &mut page.x;
    if let Some((format, _)) = FORMATS.iter().find(|(_, w)| *w == word) {
        x.number_format = if *format == "decimal" { String::new() } else { (*format).into() };
        return true;
    }
    let lines = |x: &mut crate::pagex::PageX, change: &dyn Fn(&mut LineNumbers)| change(x.lines.get_or_insert_with(LineNumbers::default));
    match word {
        "sbknone" => page.continuous = true,
        "sbkodd" => x.starts_on = "odd".into(),
        "sbkeven" => x.starts_on = "even".into(),
        "paperw" | "pgwsxn" => page.width = mm(),
        "paperh" | "pghsxn" => page.height = mm(),
        "margl" | "marglsxn" => page.margin_left = mm(),
        "margr" | "margrsxn" => page.margin_right = mm(),
        "margt" | "margtsxn" => page.margin_top = mm(),
        "margb" | "margbsxn" => page.margin_bottom = mm(),
        "gutter" | "guttersxn" => x.gutter = mm(),
        "gutterprl" => x.gutter_top = true,
        "margmirror" => x.facing = true,
        "headery" => page.header_distance = mm(),
        "footery" => page.footer_distance = mm(),
        "cols" => page.columns = n.clamp(1, 6) as u8,
        "colsx" => page.column_gap = mm_of(n.max(0)),
        "colno" => x.columns.resize(n.clamp(1, 6) as usize, [0.0; 2]),
        "colw" => {
            if let Some(c) = x.columns.last_mut() {
                c[0] = mm();
            }
        }
        "colsr" => {
            if let Some(c) = x.columns.last_mut() {
                c[1] = mm();
            }
        }
        "linebetcol" => page.column_line = true,
        "titlepg" => x.title_page = true,
        "pgnstarts" | "pgnstart" => page.start_number = n.max(1) as u32,
        "pgnrestart" => x.restart = true,
        "linemod" => lines(x, &|l| l.step = if n > 1 { n as u32 } else { 0 }),
        "linestarts" => lines(x, &|l| l.start = if n > 1 { n as u32 } else { 0 }),
        "linex" => lines(x, &|l| l.distance = round2(twips_to_pt(n.max(0) as f32))),
        "lineppage" => lines(x, &|l| l.restart = "page".into()),
        "linerestart" => lines(x, &|l| l.restart = "section".into()),
        "linecont" => lines(x, &|l| l.restart.clear()),
        "vertalc" => x.valign = "center".into(),
        "vertalb" => x.valign = "bottom".into(),
        "pgbrdropt" => {
            x.border_pages = ["", "first", "notFirst"].get(n as usize & 7).copied().unwrap_or("").into();
            x.border_text = n & 32 == 0;
        }
        "stextflow" => page.vertical = n == 1,
        _ => return false,
    }
    true
}

/// A control word of a paragraph; false: it is another word.
pub fn paragraph_word(x: &mut crate::fmtx::ParaX, word: &str, n: Option<i32>) -> bool {
    match word {
        "outlinelevel" => x.outline = n.filter(|n| (0..9).contains(n)).map_or(0, |n| n as u8 + 1),
        "noline" => x.no_line_numbers = true,
        "hyphpar" => x.no_hyphens = n == Some(0),
        "nowidctlpar" => x.widows = true,
        "widctlpar" => x.widows = false,
        "contextualspace" => x.contextual = n != Some(0),
        "fahang" => x.valign = "top".into(),
        "facenter" => x.valign = "center".into(),
        "favar" => x.valign = "bottom".into(),
        "faauto" | "faroman" => x.valign.clear(),
        _ => return false,
    }
    true
}

/// A control word of letters; false: it is another word.
pub fn letters_word(x: &mut crate::fmtx::CharX, word: &str, n: Option<i32>, colors: &[String]) -> bool {
    let half = n.unwrap_or(6) as f32 / 2.0;
    match word {
        "charscalex" => x.scale = n.filter(|n| *n != 100 && *n > 0).unwrap_or(0) as f32,
        "up" => x.rise = half,
        "dn" => x.rise = -half,
        "accnone" => x.emphasis.clear(),
        "accdot" => x.emphasis = "dot".into(),
        "acccomma" => x.emphasis = "sesame".into(),
        "acccircle" => x.emphasis = "circle".into(),
        "accunderdot" => x.emphasis = "under-dot".into(),
        "ulc" => x.line_color = colors.get(n.unwrap_or(0).max(0) as usize).cloned().unwrap_or_default(),
        "v" => x.hidden = n != Some(0),
        "noproof" => x.lang = "zxx".into(),
        _ => return false,
    }
    true
}
