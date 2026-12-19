//! Fonts, paragraph formats, styles, tab stops and lists.

use super::*;
use docscore::model::{ListInfo, StyleSpec, TabStop};

/// How a style looks when nothing else is said.
#[derive(Clone)]
pub struct Base {
    pub font: String,
    pub size: f32,
    pub color: String,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub align: String,
    pub before: f32,
    pub after: f32,
    pub lines: f32,
    pub indent: f32,
}

/// The styles of the app: id, the name English and Korean macros use, the built-in number.
const STYLES: &[(&str, &str, &str, i64)] = &[
    ("p", "Normal", "표준", -1),
    ("h1", "Heading 1", "제목 1", -2),
    ("h2", "Heading 2", "제목 2", -3),
    ("h3", "Heading 3", "제목 3", -4),
    ("h4", "Heading 4", "제목 4", -5),
    ("h5", "Heading 5", "제목 5", -6),
    ("h6", "Heading 6", "제목 6", -7),
    ("title", "Title", "제목", -63),
    ("subtitle", "Subtitle", "부제", -75),
    ("quote", "Quote", "인용", -181),
    ("intense", "Intense Quote", "강한 인용", -182),
    ("code", "Code", "코드", -98),
    ("caption", "Caption", "캡션", -35),
    ("nospacing", "No Spacing", "간격 없음", -158),
    ("item", "List Paragraph", "목록 단락", -180),
    ("ul", "List Bullet", "글머리 기호", -49),
    ("ol", "List Number", "번호 매기기", -50),
    ("body", "Body Text", "본문", -67),
    ("head", "Header", "머리글", -32),
    ("foot", "Footer", "바닥글", -33),
    ("note", "Footnote Text", "각주 텍스트", -30),
    ("@plain", "Default Paragraph Font", "기본 단락 글꼴", -66),
    ("@strong", "Strong", "굵게", -88),
    ("@em", "Emphasis", "강조", -89),
    ("@intense", "Intense Emphasis", "강한 강조", -262),
    ("@subtle", "Subtle Emphasis", "약한 강조", -261),
    ("@link", "Hyperlink", "하이퍼링크", -86),
    ("#grid", "Table Grid", "표 구분선", -155),
    ("#plain", "Table Normal", "표준 표", -106),
];

pub fn style_name(id: &str) -> String {
    STYLES.iter().find(|s| s.0 == id).map_or(id, |s| if vba::run::korean() { s.2 } else { s.1 }).to_string()
}
fn style_by_name(n: &str) -> Option<&'static str> {
    let n = n.trim().to_lowercase();
    STYLES.iter().find(|s| s.1.to_lowercase() == n || s.2 == n || s.0 == n).map(|s| s.0)
}

const HIGHLIGHTS: [(i64, &str); 15] = [(1, "#000000"), (2, "#0000ff"), (3, "#00ffff"), (4, "#00ff00"), (5, "#ff00ff"), (6, "#ff0000"), (7, "#ffff00"), (8, "#ffffff"), (9, "#000080"), (10, "#008080"), (11, "#008000"), (12, "#800080"), (13, "#800000"), (14, "#808000"), (15, "#808080")];

pub fn highlight_color(n: i64) -> Run<String> {
    match n {
        0 => Ok(String::new()),
        16 => Ok("#c0c0c0".into()),
        n => HIGHLIGHTS.iter().find(|h| h.0 == n).map(|h| h.1.to_string()).ok_or_else(|| RtError::new(380)),
    }
}
pub fn highlight_index(c: &str) -> i64 {
    if c.is_empty() {
        return 0;
    }
    let near = |a: &str, b: &str| {
        let (a, b) = (docscore::util::rgb(a).unwrap_or_default(), docscore::util::rgb(b).unwrap_or_default());
        (a.0 as i64 - b.0 as i64).pow(2) + (a.1 as i64 - b.1 as i64).pow(2) + (a.2 as i64 - b.2 as i64).pow(2)
    };
    HIGHLIGHTS.iter().chain([&(16, "#c0c0c0")]).min_by_key(|h| near(h.1, c)).map_or(0, |h| h.0)
}

pub fn clear_marks(m: &mut Marks) {
    *m = Marks { link: std::mem::take(&mut m.link), comment: std::mem::take(&mut m.comment), ins: m.ins.take(), del: m.del.take(), control: m.control.take(), ..Default::default() };
}
pub fn clear_para(p: &mut Paragraph, style: bool) {
    let was = std::mem::take(p);
    *p = Paragraph { style: if style { "p".into() } else { was.style }, inlines: was.inlines, bookmark: was.bookmark, rtl: was.rtl, ..Default::default() };
}

const UNDERLINES: [(i64, &str); 5] = [(1, "single"), (3, "double"), (4, "dotted"), (7, "dashed"), (11, "wavy")];

fn color_number(c: &str) -> i64 {
    if c.is_empty() { -16_777_216 } else { rgb_number(c) }
}
/// A colour number of this object model: automatic is none.
pub fn color_text(n: i64) -> String {
    if n == -16_777_216 || n == 0xFF00_0000 { String::new() } else { hex_color(n) }
}

/// Changes one property of a text's look. False: no such property.
fn set_mark(m: &mut Marks, prop: &str, v: &Value, base: &Base) -> Run<bool> {
    let flag = |now: bool| -> Run<bool> {
        Ok(match v {
            Value::Bool(b) => *b,
            v => match v.to_i32()? as i64 {
                n if n == UNDEFINED - 1 => !now,
                n => n != 0,
            },
        })
    };
    match prop {
        "namefareast" => m.x.asian_font = v.to_text()?.trim_start_matches('+').to_string(),
        "name" | "nameascii" | "nameother" | "namebi" => {
            m.font = v.to_text()?.trim_start_matches('+').to_string();
            if prop == "name" {
                m.x.asian_font.clear();
            }
        }
        "size" | "sizebi" => {
            let n = v.to_f64()? as f32;
            if !(1.0..=1638.0).contains(&n) {
                return Err(RtError::new(380));
            }
            m.size = n;
        }
        "bold" | "boldbi" => m.bold = flag(m.bold || base.bold)?,
        "italic" | "italicbi" => m.italic = flag(m.italic || base.italic)?,
        "underline" => {
            m.underline = match v {
                Value::Bool(b) => if *b { "single".into() } else { String::new() },
                v => match v.to_i32()? as i64 {
                    0 => String::new(),
                    n if n == UNDEFINED - 1 => if m.underline.is_empty() { "single".into() } else { String::new() },
                    n => UNDERLINES.iter().find(|u| u.0 == n).map_or(if matches!(n, 9 | 10 | 23 | 25 | 26 | 39) { "dashed" } else { "single" }, |u| u.1).to_string(),
                },
            }
        }
        "color" | "textcolor" => m.color = color_text(v.to_i32()? as i64),
        "colorindex" => m.color = highlight_color(v.to_i32()? as i64)?,
        "strikethrough" => m.strike = flag(m.strike)?,
        "doublestrikethrough" => m.x.double_strike = flag(m.x.double_strike)?,
        "superscript" => {
            m.sup = flag(m.sup)?;
            m.sub &= !m.sup;
        }
        "subscript" => {
            m.sub = flag(m.sub)?;
            m.sup &= !m.sub;
        }
        "smallcaps" => m.small_caps = flag(m.small_caps)?,
        "allcaps" => m.caps = flag(m.caps)?,
        "spacing" => m.spacing = v.to_f64()? as f32,
        "shadow" => m.effect = if flag(m.effect.contains("shadow"))? { "shadow:#808080:1:1:2".into() } else { String::new() },
        "outline" => m.effect = if flag(m.effect.contains("outline"))? { "outline:#000000:0.75".into() } else { String::new() },
        "highlight" => m.highlight = v.to_text()?.to_string(),
        "scaling" => m.x.scale = v.to_f64()? as f32,
        "position" => m.x.rise = v.to_f64()? as f32,
        "underlinecolor" => m.x.line_color = color_text(v.to_i32()? as i64),
        "emphasismark" => m.x.emphasis = match v.to_i32()? { 0 => "", 1 => "dot", 2 => "sesame", 3 => "open-circle", _ => "under-dot" }.into(),
        // Accepted: the app has no such setting.
        "kerning" | "emboss" | "engrave" | "animation" | "disablecharacterspacegrid" | "ligatures" | "numberspacing" | "numberform" | "stylisticset" | "contextualalternates" => {}
        "hidden" => m.x.hidden = flag(m.x.hidden)?,
        _ => return Ok(false),
    }
    Ok(true)
}

fn mark_value(m: &Marks, base: &Base, prop: &str) -> Option<Value> {
    let b = |x: bool| Value::int(if x { -1 } else { 0 });
    Some(match prop {
        "namefareast" if !m.x.asian_font.is_empty() => Value::str(&m.x.asian_font),
        "" | "name" | "nameascii" | "namefareast" | "nameother" | "namebi" => Value::str(if m.font.is_empty() { &base.font } else { &m.font }),
        "size" | "sizebi" => Value::Single(if m.size > 0.0 { m.size } else { base.size }),
        "bold" | "boldbi" => b(m.bold || base.bold),
        "italic" | "italicbi" => b(m.italic || base.italic),
        "underline" => Value::int(if m.underline.is_empty() { i64::from(base.underline) } else { UNDERLINES.iter().find(|u| u.1 == m.underline).map_or(1, |u| u.0) }),
        "color" => Value::int(color_number(if m.color.is_empty() { &base.color } else { &m.color })),
        "colorindex" => Value::int(highlight_index(if m.color.is_empty() { &base.color } else { &m.color })),
        "strikethrough" => b(m.strike),
        "superscript" => b(m.sup),
        "subscript" => b(m.sub),
        "smallcaps" => b(m.small_caps),
        "allcaps" => b(m.caps),
        "spacing" => Value::Single(m.spacing),
        "shadow" => b(m.effect.contains("shadow")),
        "outline" => b(m.effect.contains("outline")),
        "highlight" => Value::str(&m.highlight),
        "doublestrikethrough" => b(m.x.double_strike),
        "hidden" => b(m.x.hidden),
        "position" => Value::Single(m.x.rise),
        "emphasismark" => Value::int(match m.x.emphasis.as_str() { "" => 0, "dot" | "circle" => 1, "sesame" => 2, "open-circle" | "open-dot" => 3, _ => 4 }),
        "emboss" | "engrave" | "animation" | "kerning" => Value::int(0),
        "scaling" => Value::Single(if m.x.scale > 0.0 { m.x.scale } else { 100.0 }),
        "underlinecolor" => Value::int(color_number(&m.x.line_color)),
        _ => return None,
    })
}

/// Changes one property of a paragraph. `exact`: line spacing is meant in points (exact, atLeast).
fn set_para(p: &mut Paragraph, prop: &str, v: &Value, base: &Base, exact: Option<&'static str>) -> Run<bool> {
    let pt = || v.to_f64().map(|x| x as f32);
    match prop {
        "alignment" => p.align = match v.to_i32()? { 0 => "left", 1 => "center", 2 => "right", 3..=9 => "justify", _ => return Err(RtError::new(380)) }.into(),
        "leftindent" => p.indent_left = pt()?,
        "rightindent" => p.indent_right = pt()?,
        "firstlineindent" => p.indent_first = pt()?,
        "characterunitleftindent" => p.indent_left = pt()? * base.size,
        "characterunitrightindent" => p.indent_right = pt()? * base.size,
        "characterunitfirstlineindent" => p.indent_first = pt()? * base.size,
        "spacebefore" => p.space_before = Some(pt()?.max(0.0)),
        "spaceafter" => p.space_after = Some(pt()?.max(0.0)),
        "lineunitbefore" => p.space_before = Some(pt()? * 12.0),
        "lineunitafter" => p.space_after = Some(pt()? * 12.0),
        "linespacing" => {
            let n = pt()?;
            if !(0.7..=1584.0).contains(&n) {
                return Err(RtError::new(380));
            }
            if let Some(rule) = exact {
                p.x.line_rule = rule.into();
                p.x.line_pt = n;
                p.line_height = None;
            } else {
                (p.x.line_rule, p.x.line_pt) = (String::new(), 0.0);
                p.line_height = Some((n / 12.0 * 100.0).round() / 100.0);
            }
        }
        "linespacingrule" => {
            let n = v.to_i32()?;
            let lines = match n { 0 => Some(1.0), 1 => Some(1.5), 2 => Some(2.0), 3..=5 => None, _ => return Err(RtError::new(380)) };
            if n < 3 || n == 5 {
                (p.x.line_rule, p.x.line_pt) = (String::new(), 0.0);
                p.line_height = lines.or(p.line_height);
            } else {
                p.x.line_rule = if n == 4 { "exact" } else { "atLeast" }.into();
                p.x.line_pt = if p.x.line_pt > 0.0 { p.x.line_pt } else { (base.size * docscore::util::word_line(&base.font)).round() };
                p.line_height = None;
            }
        }
        "keepwithnext" => p.keep_with_next = v.to_bool()?,
        "keeptogether" => p.keep_lines = v.to_bool()?,
        "pagebreakbefore" => p.page_break_before = v.to_bool()?,
        "readingorder" => p.rtl = v.to_i32()? == 0,
        "outlinelevel" => {
            let n = v.to_i32()?;
            if !(1..=10).contains(&n) {
                return Err(RtError::new(380));
            }
            p.x.outline = if n == 10 { 0 } else { n as u8 };
        }
        "widowcontrol" => p.x.widows = !v.to_bool()?,
        "hyphenation" => p.x.no_hyphens = !v.to_bool()?,
        "nolinenumber" => p.x.no_line_numbers = v.to_bool()?,
        "baselinealignment" => p.x.valign = match v.to_i32()? { 0 => "top", 1 => "center", 3 => "bottom", _ => "" }.into(),
        "mirrorindents" | "spacebeforeauto" | "spaceafterauto" | "autoadjustrightindent" | "disablelineheightgrid" | "fareastlinebreakcontrol" | "wordwrap" | "hangingpunctuation" | "halfwidthpunctuationontopofline" | "addspacebetweenfareastandalpha" | "addspacebetweenfareastanddigit" | "textboxtightwrap" | "collapsedbydefault" => {}
        _ => return Ok(false),
    }
    Ok(true)
}

fn para_value(p: &Paragraph, base: &Base, prop: &str) -> Option<Value> {
    let b = |x: bool| Value::int(if x { -1 } else { 0 });
    let lines = p.line_height.unwrap_or(base.lines);
    Some(match prop {
        "alignment" => Value::int(match if p.align.is_empty() { base.align.as_str() } else { p.align.as_str() } { "center" => 1, "right" => 2, "justify" => 3, _ => 0 }),
        "leftindent" => Value::Single(if p.indent_left == 0.0 { base.indent } else { p.indent_left }),
        "rightindent" => Value::Single(p.indent_right),
        "firstlineindent" => Value::Single(p.indent_first),
        "spacebefore" => Value::Single(p.space_before.unwrap_or(base.before)),
        "spaceafter" => Value::Single(p.space_after.unwrap_or(base.after)),
        "linespacing" => Value::Single(p.x.line().map_or(lines * 12.0, |l| l.1)),
        "linespacingrule" => Value::int(if let Some((exact, _)) = p.x.line() { if exact { 4 } else { 3 } } else if lines == 1.0 { 0 } else if lines == 1.5 { 1 } else if lines == 2.0 { 2 } else { 5 }),
        "keepwithnext" => b(p.keep_with_next || p.heading_level().is_some()),
        "keeptogether" => b(p.keep_lines),
        "pagebreakbefore" => b(p.page_break_before),
        "readingorder" => Value::int(if p.rtl { 0 } else { 1 }),
        "outlinelevel" => Value::int(p.heading_level().map_or(if p.x.outline > 0 { p.x.outline as i64 } else { 10 }, |n| n as i64)),
        "widowcontrol" => b(!p.x.widows),
        "hyphenation" => b(!p.x.no_hyphens),
        "nolinenumber" => b(p.x.no_line_numbers),
        "baselinealignment" => Value::int(match p.x.valign.as_str() { "top" => 0, "center" => 1, "bottom" => 3, _ => 4 }),
        "mirrorindents" | "spacebeforeauto" | "spaceafterauto" => Value::int(0),
        _ => return None,
    })
}

/// Text in a style that goes: in the body's again.
fn forget_style(blocks: &mut [Block], id: &str) {
    for b in blocks {
        match b {
            Block::Paragraph(p) => {
                if p.style == id {
                    p.style = "p".into();
                }
                for x in &mut p.inlines {
                    if let docscore::model::Inline::Text(r) = x {
                        if r.marks.x.style == id {
                            r.marks.x.style.clear();
                        }
                    }
                }
            }
            Block::Table(t) => t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| forget_style(&mut c.blocks, id)),
            _ => {}
        }
    }
}

impl WordHost {
    fn own_styles(&self) -> Vec<String> {
        self.doc.styles.iter().filter(|s| s.is_own()).map(|s| s.id.clone()).collect()
    }
    /// A style's name as people see it.
    pub(super) fn style_label(&self, id: &str) -> String {
        self.doc.styles.iter().find(|s| s.id == id && s.is_own()).map_or_else(|| style_name(id), |s| s.name.clone())
    }
    pub(super) fn base(&self, style: &str) -> Base {
        let l = &self.doc.look;
        let mut b = Base {
            font: if l.font.is_empty() { "Malgun Gothic".into() } else { l.font.clone() },
            size: if l.font_size > 0.0 { l.font_size } else { 11.0 },
            color: String::new(),
            bold: false,
            italic: false,
            underline: false,
            align: String::new(),
            before: 0.0,
            after: 8.0,
            lines: 1.15,
            indent: 0.0,
        };
        let own = |s: &StyleSpec, b: &mut Base| {
            if !s.font.is_empty() {
                b.font = s.font.clone();
            }
            if s.size > 0.0 {
                b.size = s.size;
            }
            if !s.color.is_empty() {
                b.color = s.color.clone();
            }
            b.bold = s.bold.unwrap_or(b.bold);
            b.italic = s.italic.unwrap_or(b.italic);
            b.underline = s.underline.unwrap_or(b.underline);
            if !s.align.is_empty() {
                b.align = s.align.clone();
            }
            b.before = s.space_before.unwrap_or(b.before);
            b.after = s.space_after.unwrap_or(b.after);
            b.lines = s.line_height.unwrap_or(b.lines);
            b.indent = s.indent_left.unwrap_or(b.indent);
        };
        if let Some(s) = self.doc.styles.iter().find(|s| s.id == style && s.is_own()) {
            let on = if s.base.is_empty() || s.base == style || s.kind == "char" { "p" } else { s.base.as_str() };
            // (A style that builds on itself by way of others: the body's.)
            let mut b = self.base(if on.starts_with("u-") && self.doc.styles.iter().any(|x| x.id == on && x.base.starts_with("u-")) { "p" } else { on });
            own(s, &mut b);
            return b;
        }
        let (size, color, before, after) = match style {
            "h1" => (20.0, "#1f3864", 18.0, 4.0),
            "h2" => (16.0, "#2f5496", 18.0, 4.0),
            "h3" => (13.0, "#1f3864", 8.0, 4.0),
            "h4" => (12.0, "", 8.0, 4.0),
            "h5" => (11.0, "#2f5496", 8.0, 4.0),
            "h6" => (11.0, "#595959", 8.0, 4.0),
            "title" => (28.0, "", 0.0, 4.0),
            "subtitle" => (15.0, "#5a5a5a", 0.0, 14.0),
            "quote" => (b.size, "#404040", 10.0, 8.0),
            "intense" => (b.size, "#2f5496", 14.0, 14.0),
            "code" => (10.0, "", 0.0, 0.0),
            "caption" => (9.0, "#44546a", 0.0, 8.0),
            "nospacing" => (b.size, "", 0.0, 0.0),
            _ => (b.size, "", 0.0, 8.0),
        };
        if let Some(s) = self.doc.styles.iter().find(|s| s.id == "p").filter(|_| style != "p") {
            // The font of the body is that of every style without its own.
            if !s.font.is_empty() {
                b.font = s.font.clone();
            }
        }
        (b.size, b.color, b.before, b.after) = (size, color.into(), before, after);
        match style {
            "h4" | "caption" => b.italic = true,
            "title" => b.lines = 1.0,
            "quote" => (b.italic, b.align, b.indent) = (true, "center".into(), 36.0),
            "intense" => (b.italic, b.align, b.indent) = (true, "center".into(), 54.0),
            "code" => (b.font, b.lines) = ("Consolas".into(), 1.0),
            _ => {}
        }
        if let Some(s) = self.doc.styles.iter().find(|s| s.id == style) {
            own(s, &mut b);
        }
        b
    }

    /// The looks of a stretch: each run's marks and its paragraph's style.
    fn looks_of(&mut self, s: &S) -> Vec<(Marks, Base)> {
        let (a, b) = s.at();
        let ix = self.ix(&s.story);
        let mut out = Vec::new();
        for i in ix.paras_in(a, b) {
            let l = ix.para(i);
            let Some(p) = story::para(self.blocks(&s.story), &l.path) else { continue };
            let (x, y) = (a.max(l.start) - l.start, b.min(l.end() - 1).max(l.start) - l.start);
            if x < y || a >= b || l.len == 1 {
                let mut m = Vec::new();
                story::marks_in(p, x, y, &mut m);
                let style = p.style.clone();
                let base = self.base(&style);
                out.extend(m.into_iter().map(|m| (m, base.clone())));
            }
        }
        if out.is_empty() {
            out.push((Marks::default(), self.base("p")));
        }
        out
    }
    fn paras_of(&mut self, s: &S) -> Vec<Paragraph> {
        let (a, b) = s.at();
        let ix = self.ix(&s.story);
        let blocks = self.blocks(&s.story);
        ix.paras_in(a, b).filter_map(|i| story::para(blocks, &ix.para(i).path).cloned()).collect()
    }

    /// Whether a stretch looks as wanted.
    pub(super) fn has_look(&mut self, id: &StoryId, a: usize, b: usize, w: &Wanted) -> Run<bool> {
        let s = self.span(id, a, b);
        if !w.marks.is_empty() || w.highlight.is_some() {
            for (m, base) in self.looks_of(&s) {
                if w.highlight.is_some_and(|h| h == m.highlight.is_empty()) {
                    return Ok(false);
                }
                for (k, v) in &w.marks {
                    // What the wanted value is when it is set: names and numbers compare alike.
                    let mut like = Marks::default();
                    let plain = Base { bold: false, italic: false, underline: false, ..base.clone() };
                    set_mark(&mut like, k, v, &plain)?;
                    let key = |x: Option<Value>| x.and_then(|v| v.to_text().ok()).map(|t| t.to_lowercase());
                    if key(mark_value(&m, &base, k)) != key(mark_value(&like, &plain, k)) {
                        return Ok(false);
                    }
                }
            }
        }
        if !w.para.is_empty() || w.style.is_some() {
            for p in self.paras_of(&s) {
                let base = self.base(&p.style);
                if w.style.as_ref().is_some_and(|x| !x.starts_with('@') && *x != p.style && !(x == "item" && p.list.is_some())) {
                    return Ok(false);
                }
                for (k, v) in &w.para {
                    let mut like = p.clone();
                    set_para(&mut like, k, v, &base, None)?;
                    let key = |p: &Paragraph| para_value(p, &base, k).and_then(|v| v.to_f64().ok());
                    if key(&p) != key(&like) {
                        return Ok(false);
                    }
                }
            }
        }
        Ok(true)
    }

    /// Gives a stretch the look that was set (a replacement's, a style's of the macro's own).
    pub(super) fn give_look(&mut self, s: &S, w: &Wanted) -> Run<()> {
        if let Some(st) = &w.style {
            self.apply_style(s, st)?;
        }
        for (k, v) in &w.para {
            self.set_look(&Look::Span(s.clone()), false, k, v)?;
        }
        for (k, v) in &w.marks {
            self.set_look(&Look::Span(s.clone()), true, k, v)?;
        }
        if let Some(h) = w.highlight {
            let (a, b) = s.at();
            let c = if !h { String::new() } else { highlight_color(self.options.get("defaulthighlightcolorindex").map_or(Ok(7), |v| v.to_i32())? as i64)? };
            self.format_text(&s.story, a, b, &mut |m| m.highlight = c.clone())?;
        }
        Ok(())
    }

    // ───────────────────────── styles

    /// The style an argument names: an object, a built-in number or a name.
    pub(super) fn style_arg(&mut self, v: &Value) -> Run<String> {
        let missing = || RtError::say(5834, "The item with the specified name does not exist.", "지정한 이름의 항목이 없습니다.");
        match v {
            Value::Object(Some(Obj::Host(h))) => match node::<Node>(h)? {
                Node::Style(id) => Ok(id),
                _ => Err(RtError::new(13)),
            },
            Value::Str(n) => {
                if let Some(s) = self.doc.styles.iter().find(|s| s.is_own() && s.name.to_lowercase() == n.trim().to_lowercase()) {
                    return Ok(s.id.clone());
                }
                style_by_name(n).map(String::from).ok_or_else(missing)
            }
            v => {
                let n = v.to_i32()? as i64;
                STYLES.iter().find(|s| s.3 == n).map(|s| s.0.to_string()).ok_or_else(missing)
            }
        }
    }

    pub(super) fn apply_style(&mut self, s: &S, id: &str) -> Run<()> {
        let (a, b) = s.at();
        if let Some(t) = id.strip_prefix('#') {
            let (x, y) = self.table_part(&s.story, a, 15).ok_or_else(|| RtError::new(5))?;
            let one = self.span(&s.story, x, y);
            return self.on_table(&one, |x| x.borders = if t == "grid" { "grid" } else { "none" }.into());
        }
        if let Some(c) = id.strip_prefix('@') {
            return self.format_text(&s.story, a, b, &mut |m| match c {
                "strong" => m.bold = true,
                "em" | "subtle" => m.italic = true,
                "intense" => (m.italic, m.color) = (true, "#2f5496".into()),
                "link" => (m.underline, m.color) = ("single".into(), "#0563c1".into()),
                _ => clear_marks(m),
            });
        }
        if id.starts_with("u-") {
            let of = self.doc.styles.iter().find(|s| s.id == id).ok_or_else(|| RtError::new(5834))?;
            if of.kind == "char" {
                return self.format_text(&s.story, a, b, &mut |m| m.x.style = id.to_string());
            }
        }
        let style = match id { "item" | "ul" | "ol" | "body" | "head" | "foot" | "note" => "p", s => s }.to_string();
        let list = match id {
            "ul" => Some(ListInfo { ordered: false, format: "disc".into(), start: 1, ..Default::default() }),
            "ol" => Some(ListInfo { ordered: true, format: "decimal".into(), start: 1, ..Default::default() }),
            _ => None,
        };
        let keep = id == "item";
        self.format_paras(&s.story, a, b, &mut |p| {
            let was = p.list.take();
            clear_para(p, false);
            p.style = style.clone();
            p.list = if keep { was } else { list.clone() };
        })
    }

    fn spec(&mut self, id: &str) -> &mut StyleSpec {
        let at = self.doc.styles.iter().position(|s| s.id == id).unwrap_or_else(|| {
            self.doc.styles.push(StyleSpec { id: id.into(), ..Default::default() });
            self.doc.styles.len() - 1
        });
        &mut self.doc.styles[at]
    }

    fn set_style(&mut self, id: &str, font: bool, prop: &str, v: &Value) -> Run<()> {
        let own = self.doc.styles.iter().any(|s| s.id == id && s.is_own());
        if StyleSpec::word_id(id).is_none() && !own {
            return Err(not_here(&format!("Style(\"{}\").{prop}", style_name(id))));
        }
        self.guard()?;
        let base = self.base(id);
        let gone = || not_here(&format!("Style.{prop}"));
        if font {
            let mut m = Marks { bold: base.bold, italic: base.italic, underline: if base.underline { "single".into() } else { String::new() }, ..Default::default() };
            if !set_mark(&mut m, prop, v, &Base { bold: false, italic: false, ..base })? {
                return Err(RtError::no_member("Font", prop));
            }
            let s = self.spec(id);
            match prop {
                "name" | "nameascii" | "namefareast" | "nameother" => s.font = m.font,
                "size" => s.size = m.size,
                "color" | "colorindex" => s.color = if m.color.is_empty() { "#000000".into() } else { m.color },
                "bold" => s.bold = Some(m.bold),
                "italic" => s.italic = Some(m.italic),
                "underline" => s.underline = Some(!m.underline.is_empty()),
                _ if m == Marks::default() => {}
                _ => return Err(gone()),
            }
        } else {
            let mut p = Paragraph::default();
            if !set_para(&mut p, prop, v, &base, self.exact)? {
                return Err(RtError::no_member("ParagraphFormat", prop));
            }
            let s = self.spec(id);
            if !p.align.is_empty() {
                s.align = p.align.clone();
            }
            s.space_before = p.space_before.or(s.space_before);
            s.space_after = p.space_after.or(s.space_after);
            s.line_height = p.line_height.or(s.line_height);
            if own {
                match prop {
                    "leftindent" | "characterunitleftindent" => s.indent_left = Some(p.indent_left),
                    "firstlineindent" | "characterunitfirstlineindent" => s.indent_first = Some(p.indent_first),
                    _ => {}
                }
            }
            // Points are kept as a multiple of the line of its letters.
            if let Some((_, pt)) = p.x.line() {
                s.line_height = Some((pt / (base.size * docscore::util::word_line(&base.font)) * 100.0).round() / 100.0);
            }
            if !own && (p.indent_left != 0.0 || p.indent_first != 0.0) || p.indent_right != 0.0 || p.page_break_before {
                return Err(gone());
            }
        }
        self.changed = true;
        self.saved = false;
        Ok(())
    }

    // ───────────────────────── Font, ParagraphFormat

    fn set_look(&mut self, l: &Look, font: bool, prop: &str, v: &Value) -> Run<()> {
        if !font && prop == "linespacingrule" {
            self.exact = match v.to_i32()? { 3 => Some("atLeast"), 4 => Some("exact"), _ => None };
        }
        match l {
            // A list level's font: lists take theirs from the text.
            Look::Style(id) if id == "+list" => Ok(()),
            Look::Style(id) => self.set_style(&id.clone(), font, prop, v),
            Look::Find(i, give) => {
                let base = self.base("p");
                let known = if font { set_mark(&mut Marks::default(), prop, v, &base)? } else { set_para(&mut Paragraph::default(), prop, v, &base, None)? };
                if !known {
                    return Err(RtError::no_member(if font { "Font" } else { "ParagraphFormat" }, prop));
                }
                let f = &mut self.finds[*i];
                let w = if *give { &mut f.give } else { &mut f.look };
                let list = if font { &mut w.marks } else { &mut w.para };
                list.retain(|x| x.0 != prop);
                list.push((prop.into(), v.clone()));
                Ok(())
            }
            Look::Span(s) => {
                let (a, b) = s.at();
                let first = self.paras_of(s).first().map_or("p".to_string(), |p| p.style.clone());
                let base = self.base(&first);
                let mut bad = None;
                let mut known = true;
                if font {
                    // Toggling goes by the first letter.
                    let toggles = !matches!(v, Value::Bool(_) | Value::Str(_)) && v.to_f64().is_ok_and(|n| n == (UNDEFINED - 1) as f64);
                    let v = if toggles {
                        let (m, b) = self.looks_of(s).swap_remove(0);
                        Value::Bool(mark_value(&m, &b, prop).and_then(|x| x.to_f64().ok()).unwrap_or(0.0) == 0.0)
                    } else {
                        v.clone()
                    };
                    self.format_text(&s.story, a, b, &mut |m| match set_mark(m, prop, &v, &base) {
                        Ok(k) => known &= k,
                        Err(e) => bad = Some(e),
                    })?;
                    if b <= a {
                        known = set_mark(&mut Marks::default(), prop, &v, &base)?;
                    }
                } else {
                    let exact = self.exact;
                    let bases: HashMap<String, Base> = self.paras_of(s).into_iter().map(|p| p.style).collect::<HashSet<_>>().into_iter().map(|id| (id.clone(), self.base(&id))).collect();
                    self.format_paras(&s.story, a, b, &mut |p| {
                        let base = bases.get(&p.style).unwrap_or(&base).clone();
                        match set_para(p, prop, v, &base, exact) {
                            Ok(k) => known &= k,
                            Err(e) => bad = Some(e),
                        }
                    })?;
                }
                match bad {
                    Some(e) => Err(e),
                    None if !known => Err(RtError::no_member(if font { "Font" } else { "ParagraphFormat" }, prop)),
                    None => Ok(()),
                }
            }
        }
    }

    fn get_look(&mut self, l: &Look, font: bool, prop: &str) -> Run<Value> {
        let no = || RtError::no_member(if font { "Font" } else { "ParagraphFormat" }, prop);
        let text = matches!(prop, "" | "name" | "nameascii" | "namefareast" | "nameother" | "namebi");
        let mixed = || if text { Value::str("") } else { Value::int(UNDEFINED) };
        let list: Vec<Value> = match l {
            Look::Span(s) if font => self.looks_of(s).iter().map(|(m, b)| mark_value(m, b, prop).ok_or_else(no)).collect::<Run<_>>()?,
            Look::Span(s) => {
                let paras = self.paras_of(s);
                paras.iter().map(|p| para_value(p, &self.base(&p.style), prop).ok_or_else(no)).collect::<Run<_>>()?
            }
            Look::Style(id) => {
                let base = self.base(id);
                let mut p = Paragraph { style: id.clone(), ..Default::default() };
                p.indent_first = self.doc.styles.iter().find(|s| s.id == *id).and_then(|s| s.indent_first).unwrap_or(0.0);
                let m = Marks::default();
                vec![if font { mark_value(&m, &base, prop) } else { para_value(&p, &base, prop) }.ok_or_else(no)?]
            }
            Look::Find(i, give) => {
                let f = &self.finds[*i];
                let w = if *give { &f.give } else { &f.look };
                let known = if font { mark_value(&Marks::default(), &self.base("p"), prop).is_some() } else { para_value(&Paragraph::default(), &self.base("p"), prop).is_some() };
                if !known {
                    return Err(no());
                }
                vec![if font { &w.marks } else { &w.para }.iter().find(|x| x.0 == prop).map_or_else(mixed, |x| x.1.clone())]
            }
        };
        let key = |v: &Value| v.to_text().map(|t| t.to_string()).unwrap_or_default();
        let first = list.first().cloned().unwrap_or_else(mixed);
        Ok(if list.iter().all(|v| key(v) == key(&first)) { first } else { mixed() })
    }

    /// `x.Font = y.Font`, `x.ParagraphFormat = y.ParagraphFormat`.
    pub(super) fn copy_look(&mut self, to: &Node, v: Value) -> Run<()> {
        let Value::Object(Some(Obj::Host(h))) = v else { return Err(RtError::new(13)) };
        let (to, from, font) = match (to, node::<Node>(&h)?) {
            (Node::Font(a), Node::Font(b)) => (a.clone(), b, true),
            (Node::ParaFormat(a), Node::ParaFormat(b)) => (a.clone(), b, false),
            _ => return Err(RtError::new(13)),
        };
        let props: &[&str] = if font { &["name", "size", "bold", "italic", "underline", "color", "strikethrough", "superscript", "subscript", "smallcaps", "allcaps", "spacing"] } else { &["alignment", "leftindent", "rightindent", "firstlineindent", "spacebefore", "spaceafter", "linespacing", "keepwithnext", "keeptogether", "pagebreakbefore"] };
        self.exact = None;
        for p in props {
            let v = self.get_look(&from, font, p)?;
            let mixed = matches!(&v, Value::Str(s) if s.is_empty()) || v.to_f64().is_ok_and(|n| n == UNDEFINED as f64);
            if !mixed {
                self.set_look(&to, font, p, &v)?;
            }
        }
        Ok(())
    }

    fn first_list(&mut self, s: &S) -> Option<ListInfo> {
        self.paras_of(s).into_iter().find_map(|p| p.list)
    }

    /// The number of the list item a stretch begins in and its text.
    fn list_number(&mut self, s: &S) -> (u32, String) {
        let ix = self.ix(&s.story);
        let here = ix.paras_in(s.a.get(), s.a.get()).start;
        let blocks = self.blocks(&s.story);
        let mut counter = docscore::export::ListCounter::default();
        let mut out = (0, String::new());
        for i in 0..=here {
            let Some(p) = story::para(blocks, &ix.para(i).path) else { continue };
            let n = counter.next(p.list.as_ref());
            if i == here {
                if let Some(l) = &p.list {
                    out = (n, docscore::util::list_marker(&l.format, l.ordered, n));
                }
            }
        }
        out
    }

    fn set_list(&mut self, s: &S, list: Option<ListInfo>, keep_level: bool) -> Run<()> {
        let (a, b) = s.at();
        self.format_paras(&s.story, a, b, &mut |p| {
            let level = p.list.as_ref().map_or(0, |l| l.level);
            p.list = list.clone().map(|l| ListInfo { level: if keep_level { level } else { l.level }, ..l });
        })
    }

    fn template(&self, gallery: i64, i: usize, level: usize) -> ListInfo {
        const NUMBERS: [&str; 7] = ["decimal", "lower-alpha", "lower-roman", "upper-alpha", "upper-roman", "hangul", "decimal"];
        const BULLETS: [&str; 7] = ["disc", "circle", "square", "check", "arrow", "dash", "disc"];
        const OUTLINE: [&str; 3] = ["decimal", "lower-alpha", "lower-roman"];
        let key = format!("list:{gallery}:{i}:{level}");
        let set = self.options.get(&key).and_then(|v| v.to_text().ok()).map(|t| t.to_string());
        let ordered = match &set {
            Some(f) => !BULLETS.contains(&f.as_str()),
            None => gallery != 1,
        };
        let format = set.unwrap_or_else(|| if gallery == 1 { BULLETS[i % 7] } else if gallery == 3 { OUTLINE[level % 3] } else { NUMBERS[i % 7] }.to_string());
        let start = self.options.get(&format!("start:{gallery}:{i}:{level}")).and_then(|v| v.to_i32().ok()).unwrap_or(1).max(1) as u32;
        ListInfo { ordered, level: level as u8, format, start, checked: None }
    }

    pub(super) fn look_call(&mut self, n: &Node, name: &str, a: Args) -> Run<Outcome> {
        match n {
            Node::Font(l) => match name {
                "duplicate" => give(n.clone()),
                "reset" | "setastemplatedefault" => {
                    if let Look::Span(s) = l {
                        let (x, y) = s.at();
                        self.format_text(&s.story, x, y, &mut clear_marks)?;
                    }
                    nothing()
                }
                "grow" | "shrink" => {
                    let Look::Span(s) = l else { return Err(not_here("Font.Grow")) };
                    let (x, y) = s.at();
                    let base = self.looks_of(s)[0].1.size;
                    let by = if name == "grow" { 1.0 } else { -1.0 };
                    self.format_text(&s.story, x, y, &mut |m| m.size = (if m.size > 0.0 { m.size } else { base } + by).max(1.0))?;
                    nothing()
                }
                "textcolor" => give(Node::Font(l.clone())),
                // TextColor gives the font itself: its colour by theme or number.
                "rgb" => done(self.get_look(l, true, "color")?),
                "shading" => match l {
                    Look::Span(s) => give(Node::Shading(Frame::Text(s.clone()))),
                    _ => Err(not_here("Font.Shading")),
                },
                _ => done(self.get_look(l, true, name)?),
            },
            Node::ParaFormat(l) => {
                let set = |h: &mut WordHost, p: &str, v: f64| h.set_look(l, false, p, &Value::Double(v));
                match (name, l) {
                    ("duplicate", _) => give(n.clone()),
                    ("style", Look::Span(s)) => {
                        let mut ids: Vec<String> = self.paras_of(s).into_iter().map(|p| if p.style == "p" && p.list.is_some() { "item".into() } else { p.style }).collect();
                        ids.dedup();
                        if ids.len() == 1 { give(Node::Style(ids.remove(0))) } else { nothing() }
                    }
                    ("style", Look::Find(..)) => text(""),
                    ("space1" | "space15" | "space2", _) => {
                        set(self, "linespacingrule", match name { "space1" => 0.0, "space2" => 2.0, _ => 1.0 })?;
                        nothing()
                    }
                    ("openup" | "closeup" | "openorcloseup", _) => {
                        let now = self.get_look(l, false, "spacebefore")?.to_f64()?;
                        set(self, "spacebefore", if name == "openup" || (name == "openorcloseup" && now == 0.0) { 12.0 } else { 0.0 })?;
                        nothing()
                    }
                    ("indent" | "outdent" | "tabindent" | "indentcharwidth" | "tabhangingindent" | "indentfirstlinecharwidth", _) => {
                        let n = a.int(0, "count")?.unwrap_or(1) as f64;
                        let (p, by) = match name {
                            "indent" => ("leftindent", 36.0),
                            "outdent" => ("leftindent", -36.0),
                            "indentcharwidth" => ("leftindent", 11.0 * n),
                            "indentfirstlinecharwidth" => ("firstlineindent", 11.0 * n),
                            _ => ("leftindent", 36.0 * n),
                        };
                        let now = self.get_look(l, false, p)?.to_f64()?;
                        set(self, p, if name.starts_with("indentchar") || name.starts_with("indentfirst") { by } else { (now + by).max(0.0) })?;
                        if name == "tabhangingindent" {
                            set(self, "firstlineindent", -36.0 * n)?;
                        }
                        nothing()
                    }
                    ("outlinepromote" | "outlinedemote" | "outlinedemotetobody", Look::Span(s)) => {
                        let (x, y) = s.at();
                        self.format_paras(&s.story, x, y, &mut |p| {
                            let level = p.heading_level().unwrap_or(7) as i32;
                            let to = match name { "outlinepromote" => (level - 1).max(1), "outlinedemote" => level % 7 + 1, _ => 7 };
                            p.style = if to > 6 { "p".into() } else { format!("h{to}") };
                        })?;
                        nothing()
                    }
                    ("reset", Look::Span(s)) => {
                        let (x, y) = s.at();
                        self.format_paras(&s.story, x, y, &mut |p| {
                            let list = p.list.take();
                            clear_para(p, false);
                            p.list = list;
                        })?;
                        nothing()
                    }
                    ("tabstops", Look::Span(s)) => self.maybe_item(Node::Tabs(s.clone()), a),
                    ("borders", Look::Span(s)) => self.maybe_item(Node::Borders(Frame::Text(s.clone())), a),
                    ("shading", Look::Span(s)) => give(Node::Shading(Frame::Text(s.clone()))),
                    ("dropcap", Look::Span(s)) => give(Node::DropCap(s.clone())),
                    _ => done(self.get_look(l, false, name)?),
                }
            }
            Node::DropCap(s) => match name {
                "enable" | "clear" => {
                    let (x, y) = s.at();
                    self.format_paras(&s.story, x, y, &mut |p| p.drop_cap = if name == "enable" { p.drop_cap.max(3) } else { 0 })?;
                    nothing()
                }
                "linestodrop" | "position" => {
                    let n = self.paras_of(s).first().map_or(0, |p| p.drop_cap) as i64;
                    long(if name == "position" { i64::from(n > 0) } else { n })
                }
                _ => Err(RtError::no_member("DropCap", name)),
            },
            Node::Styles => {
                let count = STYLES.len() + self.own_styles().len();
                match name {
                    "count" => long(count as i64),
                    "item" | "" => {
                        let v = a.need(0, "index")?;
                        if let Ok(n) = v.to_i32().map(|n| n as usize).and_then(|n| if matches!(v, Value::Str(_)) { Err(RtError::new(13)) } else { Ok(n) }) {
                            if (1..=count).contains(&n) {
                                return give(Node::Style(STYLES.get(n - 1).map_or_else(|| self.own_styles()[n - 1 - STYLES.len()].clone(), |s| s.0.to_string())));
                            }
                        }
                        give(Node::Style(self.style_arg(&v).map_err(|_| no_item())?))
                    }
                    "add" => {
                        let t = a.need(0, "name")?.to_text()?.trim().to_string();
                        let id = StyleSpec::own_id(&t);
                        if t.is_empty() || style_by_name(&t).is_some() || self.own_styles().contains(&id) {
                            return Err(RtError::say(5173, "A style of this name exists already.", "같은 이름의 스타일이 이미 있습니다."));
                        }
                        self.guard()?;
                        let kind = match a.int(1, "type")?.unwrap_or(1) { 1 => "para", 2 => "char", _ => return Err(not_here("Styles.Add")) };
                        self.doc.styles.push(StyleSpec { id: id.clone(), name: t, base: if kind == "para" { "p".into() } else { String::new() }, kind: kind.into(), ..Default::default() });
                        self.changed = true;
                        give(Node::Style(id))
                    }
                    _ => Err(RtError::no_member("Styles", name)),
                }
            }
            Node::Style(id) => match name {
                "" | "namelocal" => text(&self.style_label(id)),
                "font" => give(Node::Font(Look::Style(id.clone()))),
                "paragraphformat" => give(Node::ParaFormat(Look::Style(id.clone()))),
                "builtin" => boolean(!id.starts_with("u-")),
                "type" => long(if id.starts_with('@') || self.doc.styles.iter().any(|s| s.id == *id && s.kind == "char") { 2 } else if id.starts_with('#') { 3 } else { 1 }),
                "inuse" => boolean(true),
                "basestyle" => {
                    let base = self.doc.styles.iter().find(|s| s.id == *id && s.is_own()).map(|s| s.base.clone()).unwrap_or_else(|| if id == "p" { String::new() } else { "p".into() });
                    text(&if base.is_empty() { String::new() } else { self.style_label(&base) })
                }
                "nextparagraphstyle" => give(Node::Style(self.doc.styles.iter().find(|s| s.id == *id && s.is_own()).map_or_else(|| "p".into(), |s| if s.next.is_empty() { id.clone() } else { s.next.clone() }))),
                "quickstyle" | "unhidewhenused" => boolean(true),
                "hidden" | "visibility" | "automaticallyupdate" | "locked" => boolean(false),
                "priority" => long(1),
                "delete" => {
                    if !id.starts_with("u-") {
                        return Err(RtError::new(5));
                    }
                    self.guard()?;
                    // Its text goes back to the body's style.
                    let gone = id.clone();
                    docscore::ownstyles::for_each_story(&mut self.doc, &mut |blocks| forget_style(blocks, &gone));
                    self.doc.styles.retain(|s| s.id != gone);
                    self.changed = true;
                    nothing()
                }
                _ => Err(RtError::no_member("Style", name)),
            },
            Node::Tabs(s) => {
                let tabs = self.paras_of(s).first().map(|p| p.tabs.clone()).unwrap_or_default();
                let (x, y) = s.at();
                match name {
                    "count" => long(tabs.len() as i64),
                    "item" | "" => {
                        let v = self.plain(a.need(0, "index")?)?;
                        give(Node::Tab(s.clone(), item_at(&v, tabs.len())?))
                    }
                    "add" => {
                        let pos = a.need(0, "position")?.to_f64()? as f32;
                        let kind = tab_kind(a.int(1, "alignment")?.unwrap_or(0));
                        let leader = tab_leader(a.int(2, "leader")?.unwrap_or(0));
                        self.format_paras(&s.story, x, y, &mut |p| {
                            p.tabs.retain(|t| (t.pos - pos).abs() > 0.5);
                            p.tabs.push(TabStop { pos, kind: kind.into(), leader: leader.into() });
                            p.tabs.sort_by(|a, b| a.pos.total_cmp(&b.pos));
                        })?;
                        let i = self.paras_of(s).first().and_then(|p| p.tabs.iter().position(|t| t.pos == pos)).unwrap_or(0);
                        give(Node::Tab(s.clone(), i))
                    }
                    "clearall" => {
                        self.format_paras(&s.story, x, y, &mut |p| p.tabs.clear())?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("TabStops", name)),
                }
            }
            Node::Tab(s, i) => {
                let t = self.paras_of(s).first().and_then(|p| p.tabs.get(*i).cloned()).ok_or_else(no_item)?;
                match name {
                    "" | "position" => double(t.pos as f64),
                    "alignment" => long(match t.kind.as_str() { "center" => 1, "right" => 2, "decimal" => 3, _ => 0 }),
                    "leader" => long(match t.leader.as_str() { "dot" => 1, "hyphen" => 2, "underscore" => 3, _ => 0 }),
                    "customtab" => boolean(true),
                    "clear" => {
                        let (x, y) = s.at();
                        self.format_paras(&s.story, x, y, &mut |p| p.tabs.retain(|q| q.pos != t.pos))?;
                        nothing()
                    }
                    _ => Err(RtError::no_member("TabStop", name)),
                }
            }
            Node::ListFormat(s) => {
                let now = self.first_list(s);
                match name {
                    "applybulletdefault" | "applynumberdefault" | "applyoutlinenumberdefault" => {
                        let ordered = name != "applybulletdefault";
                        let same = now.is_some_and(|l| l.ordered == ordered);
                        self.set_list(s, (!same).then(|| ListInfo { ordered, level: 0, format: if ordered { "decimal" } else { "disc" }.into(), start: 1, checked: None }), true)?;
                        nothing()
                    }
                    "applylisttemplate" | "applylisttemplatewithlevel" => {
                        let Some(Value::Object(Some(Obj::Host(h)))) = a.get(0, "listtemplate") else { return Err(RtError::new(13)) };
                        let Node::ListTemplate(g, i) = node::<Node>(&h)? else { return Err(RtError::new(13)) };
                        let level = a.int(4, "applylevel")?.unwrap_or(1).clamp(1, 9) as usize - 1;
                        let l = self.template(g, i, level);
                        let outline = g == 3;
                        let (x, y) = s.at();
                        let levels: Vec<ListInfo> = (0..9).map(|k| self.template(g, i, k)).collect();
                        self.format_paras(&s.story, x, y, &mut |p| {
                            let at = p.list.as_ref().map_or(level, |q| q.level as usize).min(8);
                            p.list = Some(if outline { levels[at].clone() } else { ListInfo { level: at as u8, ..l.clone() } });
                        })?;
                        nothing()
                    }
                    "removenumbers" => {
                        self.set_list(s, None, false)?;
                        nothing()
                    }
                    "listtype" => long(match now { None => 0, Some(l) if !l.ordered => 2, Some(l) if l.level > 0 => 4, _ => 3 }),
                    "listlevelnumber" => long(now.map_or(1, |l| l.level as i64 + 1)),
                    "listvalue" => long(self.list_number(s).0 as i64),
                    "liststring" => text(&self.list_number(s).1),
                    "listindent" | "listoutdent" => {
                        let (x, y) = s.at();
                        self.format_paras(&s.story, x, y, &mut |p| {
                            if let Some(l) = &mut p.list {
                                l.level = if name == "listindent" { (l.level + 1).min(8) } else { l.level.saturating_sub(1) };
                            }
                        })?;
                        nothing()
                    }
                    "countnumbereditems" => {
                        let n = self.paras_of(s).iter().filter(|p| p.list.as_ref().is_some_and(|l| l.ordered)).count();
                        long(n as i64)
                    }
                    "convertnumberstotext" => {
                        let ix = self.ix(&s.story);
                        for i in ix.paras_in(s.a.get(), s.b.get()).rev() {
                            let l = ix.para(i);
                            let one = self.span(&s.story, l.start, l.end());
                            let (n, t) = self.list_number(&one);
                            if n > 0 {
                                self.put_in(&s.story, l.start, &format!("{t}\t"), None)?;
                                self.set_list(&one, None, false)?;
                            }
                        }
                        nothing()
                    }
                    "singlelist" | "singlelisttemplate" => boolean(true),
                    _ => Err(RtError::no_member("ListFormat", name)),
                }
            }
            Node::ListTemplates(g) => match name {
                "count" => long(7),
                // ListGalleries(n).ListTemplates: the gallery stands for its templates.
                "listtemplates" => self.maybe_item(n.clone(), a),
                "item" | "" => {
                    let v = self.plain(a.need(0, "index")?)?;
                    give(Node::ListTemplate(*g, item_at(&v, 7)?))
                }
                "add" => {
                    self.lists += 1;
                    give(Node::ListTemplate(if a.flag(0, "outlinenumbered")?.unwrap_or(false) { 3 } else { 2 }, 7 + self.lists))
                }
                "reset" | "modified" => nothing(),
                _ => Err(RtError::no_member("ListTemplates", name)),
            },
            Node::ListTemplate(g, i) => match name {
                "listlevels" => {
                    if a.is_empty() {
                        return give(n.clone());
                    }
                    let v = self.plain(a.need(0, "index")?)?;
                    give(Node::ListLevel(*g, *i, item_at(&v, 9)?))
                }
                "item" => {
                    let v = self.plain(a.need(0, "index")?)?;
                    give(Node::ListLevel(*g, *i, item_at(&v, 9)?))
                }
                "count" => long(9),
                "" | "name" => text(""),
                "outlinenumbered" => boolean(*g == 3),
                _ => Err(RtError::no_member("ListTemplate", name)),
            },
            Node::ListLevel(g, i, l) => {
                let t = self.template(*g, *i, *l);
                match name {
                    "font" => give(Node::Font(Look::Style("+list".into()))),
                    "numberformat" => text(&docscore::util::list_marker(&t.format, t.ordered, 1)),
                    "startat" => long(t.start as i64),
                    "index" => long(*l as i64 + 1),
                    _ => long(0),
                }
            }
            _ => Err(RtError::new(438)),
        }
    }

    pub(super) fn look_put(&mut self, n: &Node, name: &str, v: Value) -> Run<()> {
        match n {
            Node::ParaFormat(Look::Span(s)) if name == "style" => {
                let id = self.style_arg(&v)?;
                self.apply_style(s, &id)
            }
            Node::Font(l) => {
                let v = self.plain(v)?;
                match name {
                    "rgb" => self.set_look(l, true, "color", &v),
                    "objectthemecolor" => {
                        let c = match v.to_i32()? { 1 | 13 => "#000000", 2 | 14 => "#ffffff", 3 | 15 => "#44546a", 4 | 16 => "#e7e6e6", 5 => "#4472c4", 6 => "#ed7d31", 7 => "#a5a5a5", 8 => "#ffc000", 9 => "#5b9bd5", 10 => "#70ad47", 11 => "#0563c1", _ => "#954f72" };
                        self.set_look(l, true, "color", &Value::int(rgb_number(c)))
                    }
                    "tintandshade" => Ok(()),
                    _ => self.set_look(l, true, name, &v),
                }
            }
            Node::ParaFormat(l) => {
                let v = self.plain(v)?;
                self.set_look(l, false, name, &v)
            }
            Node::DropCap(s) => {
                let (x, y) = s.at();
                let n = v.to_i32()?.clamp(0, 10) as u8;
                match name {
                    "linestodrop" => self.format_paras(&s.story, x, y, &mut |p| p.drop_cap = n),
                    "position" => self.format_paras(&s.story, x, y, &mut |p| p.drop_cap = if n == 0 { 0 } else { p.drop_cap.max(3) }),
                    "distancefromtext" | "fontname" => Ok(()),
                    _ => Err(RtError::no_member("DropCap", name)),
                }
            }
            Node::Style(id) => match name {
                "font" => self.copy_look(&Node::Font(Look::Style(id.clone())), v),
                "paragraphformat" => self.copy_look(&Node::ParaFormat(Look::Style(id.clone())), v),
                "basestyle" => {
                    let base = match &v {
                        Value::Str(s) if s.is_empty() => String::new(),
                        v => self.style_arg(v)?,
                    };
                    if id.starts_with("u-") && !base.starts_with(['@', '#']) {
                        self.spec(id).base = base;
                        self.changed = true;
                    }
                    Ok(())
                }
                "nextparagraphstyle" => {
                    let next = self.style_arg(&v)?;
                    if id.starts_with("u-") {
                        self.spec(id).next = if next == *id { String::new() } else { next };
                        self.changed = true;
                    }
                    Ok(())
                }
                "quickstyle" | "unhidewhenused" | "hidden" | "visibility" | "priority" | "automaticallyupdate" | "locked" | "languageid" | "noproofing" | "linkstyle" => Ok(()),
                _ => Err(RtError::no_member("Style", name)),
            },
            Node::Tab(s, i) => {
                let (x, y) = s.at();
                let k = v.to_f64()?;
                self.format_paras(&s.story, x, y, &mut |p| {
                    if let Some(t) = p.tabs.get_mut(*i) {
                        match name {
                            "position" => t.pos = k as f32,
                            "alignment" => t.kind = tab_kind(k as i64).into(),
                            "leader" => t.leader = tab_leader(k as i64).into(),
                            _ => {}
                        }
                    }
                })
            }
            Node::ListFormat(s) if name == "listlevelnumber" => {
                let n = v.to_i32()?.clamp(1, 9) as u8 - 1;
                let (x, y) = s.at();
                self.format_paras(&s.story, x, y, &mut |p| {
                    if let Some(l) = &mut p.list {
                        l.level = n;
                    }
                })
            }
            Node::ListLevel(g, i, l) => {
                let key = format!("list:{g}:{i}:{l}");
                match name {
                    "numberstyle" => {
                        let f = match v.to_i32()? { 0 => "decimal", 1 => "upper-roman", 2 => "lower-roman", 3 => "upper-alpha", 4 => "lower-alpha", 22 => "decimal-leading-zero", 23 => "disc", 24 | 25 => "hangul", _ => "decimal" };
                        if f != "disc" || !self.options.contains_key(&key) {
                            self.options.insert(key, Value::str(f));
                        }
                    }
                    "numberformat" => {
                        let t = v.to_text()?;
                        let mut c = t.chars();
                        if let (Some(c), None) = (c.next(), c.next()) {
                            let f = match c { 'o' | '○' | '\u{f0a1}' => "circle", '■' | '▪' | '\u{f0a7}' => "square", '✓' | '\u{f0fc}' => "check", '➢' | '→' | '\u{f0d8}' => "arrow", '-' | '–' | '—' => "dash", '•' | '●' | '\u{f0b7}' => "disc", _ => return Ok(()) };
                            self.options.insert(key, Value::str(f));
                        }
                    }
                    "startat" => {
                        self.options.insert(format!("start:{g}:{i}:{l}"), v);
                    }
                    "trailingcharacter" | "numberposition" | "alignment" | "textposition" | "tabposition" | "resetonhigher" | "linkedstyle" => {}
                    _ => return Err(RtError::no_member("ListLevel", name)),
                }
                Ok(())
            }
            Node::ListTemplate(..) if name == "name" => Ok(()),
            _ => Err(RtError::no_member(&n.type_name(), name)),
        }
    }
}

fn tab_kind(n: i64) -> &'static str {
    match n { 1 => "center", 2 => "right", 3 => "decimal", _ => "left" }
}
fn tab_leader(n: i64) -> &'static str {
    match n { 1 | 5 => "dot", 2 => "hyphen", 3 | 4 => "underscore", _ => "" }
}
