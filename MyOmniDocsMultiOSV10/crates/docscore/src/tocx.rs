//! The options of a table of contents: the levels from and to, page numbers on or off and where,
//! the tab leader, links, entries from TC fields and from styles. Kept with the block
//! (`Block::Toc::x`), in the editor's markup as `data-*` attributes of `div.toc`, and in a DOCX
//! TOC field's switches (`\o "2-4" \h \n \p " " \t "Quote,2" \f`).

use crate::model::{Document, Inline};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TocX {
    /// No page numbers.
    #[serde(skip_serializing_if = "crate::fmtx::no")]
    pub no_pages: bool,
    /// Page numbers right after the text, not at the right edge.
    #[serde(skip_serializing_if = "crate::fmtx::no")]
    pub no_right: bool,
    /// The tab leader to the page number: "" (the editor's setting), dots, dashes, line, none.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub leader: String,
    /// The entries are no links.
    #[serde(skip_serializing_if = "crate::fmtx::no")]
    pub no_links: bool,
    /// The first level shown (0 or 1: from the top).
    #[serde(skip_serializing_if = "crate::fmtx::none_u8")]
    pub from: u8,
    /// Entries of TC fields too.
    #[serde(skip_serializing_if = "crate::fmtx::no")]
    pub tc: bool,
    /// Not the headings and outline levels (only styles and TC fields).
    #[serde(skip_serializing_if = "crate::fmtx::no")]
    pub no_outline: bool,
    /// More styles and their levels: "quote,2;u-Note,3" (style ids or names).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub styles: String,
}

impl TocX {
    pub fn is_default(&self) -> bool {
        *self == TocX::default()
    }

    /// The styles option as (style, level) pairs.
    pub fn style_levels(&self) -> Vec<(String, u8)> {
        self.styles.split(';').filter_map(|pair| {
            let (name, level) = pair.rsplit_once(',')?;
            let level: u8 = level.trim().parse().ok()?;
            (!name.trim().is_empty() && (1..=9).contains(&level)).then(|| (name.trim().to_string(), level))
        }).collect()
    }

    /// The switches of a DOCX TOC field.
    pub fn instr(&self, levels: u8) -> String {
        let mut out = String::from("TOC");
        if !self.no_outline {
            out.push_str(&format!(r#" \o "{}-{levels}""#, self.from.max(1)));
        }
        if !self.no_links {
            out.push_str(" \\h");
        }
        out.push_str(" \\z \\u");
        if self.no_pages {
            out.push_str(" \\n");
        }
        if self.no_right && !self.no_pages {
            out.push_str(r#" \p " ""#);
        }
        if self.tc {
            out.push_str(" \\f");
        }
        let styles = self.style_levels();
        if !styles.is_empty() {
            let list: Vec<String> = styles.iter().map(|(s, l)| format!("{},{l}", s.replace(['"', ','], ""))).collect();
            out.push_str(&format!(r#" \t "{}""#, list.join(",")));
        }
        out
    }

    /// The options of a DOCX TOC field's instruction (and its last level).
    pub fn from_instr(instr: &str) -> (TocX, u8) {
        let code = crate::fieldcode::parse(instr);
        let mut x = TocX::default();
        let mut levels = 3;
        match code.switch("o") {
            Some(range) => {
                let mut parts = range.split('-').map(|n| n.trim().parse::<u8>().ok());
                let (a, b) = (parts.next().flatten(), parts.next().flatten());
                if let Some(a) = a.filter(|a| *a > 1) {
                    x.from = a.min(9);
                }
                if let Some(b) = b.or(a) {
                    levels = b.clamp(1, 9);
                }
            }
            None => x.no_outline = code.has("t") || code.has("f"),
        }
        x.no_links = !code.has("h");
        x.no_pages = code.has("n");
        x.no_right = code.switch("p").is_some_and(|p| !p.is_empty() && p != "\t");
        x.tc = code.has("f");
        if let Some(t) = code.switch("t") {
            let parts: Vec<&str> = t.split([',', ';']).map(str::trim).collect();
            let pairs: Vec<String> = parts.chunks(2).filter(|c| c.len() == 2 && !c[0].is_empty()).map(|c| format!("{},{}", c[0], c[1])).collect();
            x.styles = pairs.join(";");
        }
        (x, levels)
    }

    /// The editor's markup attributes.
    pub fn attrs(&self) -> String {
        let mut out = String::new();
        let flag = |on: bool, name: &str| if on { format!(" data-{name}=\"1\"") } else { String::new() };
        out.push_str(&flag(self.no_pages, "no-pages"));
        out.push_str(&flag(self.no_right, "no-right"));
        out.push_str(&flag(self.no_links, "no-links"));
        out.push_str(&flag(self.tc, "tc"));
        out.push_str(&flag(self.no_outline, "no-outline"));
        if self.from > 1 {
            out.push_str(&format!(" data-from=\"{}\"", self.from));
        }
        if !self.leader.is_empty() {
            out.push_str(&format!(" data-toc-leader=\"{}\"", crate::util::html_escape(&self.leader)));
        }
        if !self.styles.is_empty() {
            out.push_str(&format!(" data-styles=\"{}\"", crate::util::html_escape(&self.styles)));
        }
        out
    }

    pub fn read_attrs(attr: &dyn Fn(&str) -> Option<String>) -> TocX {
        let on = |name: &str| attr(name).is_some_and(|v| v == "1" || v == "true");
        TocX {
            no_pages: on("data-no-pages"),
            no_right: on("data-no-right"),
            no_links: on("data-no-links"),
            tc: on("data-tc"),
            no_outline: on("data-no-outline"),
            from: attr("data-from").and_then(|v| v.parse().ok()).filter(|v| (2..=9).contains(v)).unwrap_or(0),
            leader: attr("data-toc-leader").filter(|l| matches!(l.as_str(), "dots" | "dashes" | "line" | "none")).unwrap_or_default(),
            styles: attr("data-styles").unwrap_or_default(),
        }
    }
}

/// A TC field's entry: (text, level).
pub fn tc_entry(field: &str) -> Option<(String, u8)> {
    let (instr, _) = crate::fieldcode::split(field)?;
    let code = crate::fieldcode::parse(instr);
    (code.name == "TC").then(|| (code.args.first().cloned().unwrap_or_default(), code.switch("l").and_then(|l| l.trim().parse().ok()).unwrap_or(1)))
}

/// The entries of a table of contents with its options: headings and outline levels from `from` to
/// `levels`, paragraphs of the styles named, TC fields.
pub fn entries(doc: &Document, levels: u8, x: &TocX) -> Vec<(u8, String, String)> {
    let from = x.from.max(1);
    let styles = x.style_levels();
    let numbers = crate::pagex::heading_numbers(doc);
    let named = |id: &str| doc.styles.iter().find(|s| s.id == id).map(|s| s.name.clone()).unwrap_or_default();
    let mut out = Vec::new();
    for (index, p) in doc.paragraphs().into_iter().enumerate() {
        let id = crate::export::heading_id(p, index);
        let outline = (p.x.outline > 0).then_some(p.x.outline);
        let by_style = styles.iter().find(|(s, _)| s.eq_ignore_ascii_case(&p.style) || (!p.style.is_empty() && s.eq_ignore_ascii_case(&named(&p.style)))).map(|(_, l)| *l);
        let level = by_style.or_else(|| if x.no_outline { None } else { p.heading_level().or(outline) });
        if let Some(level) = level.filter(|l| *l >= from && *l <= levels.max(from)) {
            let mut text = p.plain().trim().to_string();
            if let Some(number) = numbers.get(index).filter(|n| !n.is_empty() && !text.is_empty()) {
                text = format!("{number} {text}");
            }
            if !text.is_empty() {
                out.push((level, text, id.clone()));
            }
        }
        if x.tc {
            for inline in &p.inlines {
                if let Inline::Field { field } = inline {
                    if let Some((text, level)) = tc_entry(field).filter(|(t, _)| !t.is_empty()) {
                        out.push((level, text, id.clone()));
                    }
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn switches_round_trip() {
        let x = TocX { no_pages: true, no_links: true, from: 2, tc: true, styles: "quote,2".into(), ..Default::default() };
        let instr = x.instr(4);
        let (back, levels) = TocX::from_instr(&instr);
        assert_eq!(levels, 4);
        assert_eq!(back, x);
        let (plain, l) = TocX::from_instr(r#"TOC \o "1-3" \h \z \u"#);
        assert!(plain.is_default());
        assert_eq!(l, 3);
    }
}
