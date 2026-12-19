//! Headers and footers beyond their text: the look codes (font, size, colour, bold …) and the pictures of `&G`.
//!
//! A picture is kept under the place it stands in, as .xlsx names it: `LH`, `CH`, `RH` (left, centre, right of the
//! header), `LF`, `CF`, `RF` (footer), with `FIRST` or `EVEN` behind it for the first or the even pages.

use crate::util::html_escape;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct HeaderPic {
    pub src: String,
    /// Points.
    pub w: f64,
    pub h: f64,
}

pub type HeaderPics = BTreeMap<String, HeaderPic>;

/// The place of a section (0 left, 1 centre, 2 right).
pub fn key(section: usize, header: bool, kind: &str) -> String {
    format!("{}{}{kind}", ["L", "C", "R"][section.min(2)], if header { "H" } else { "F" })
}

pub fn is_key(k: &str) -> bool {
    let rest = k.strip_prefix(['L', 'C', 'R']).and_then(|r| r.strip_prefix(['H', 'F']));
    rest.is_some_and(|r| matches!(r, "" | "FIRST" | "EVEN"))
}

/// The look of a piece of a header's text.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Look {
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub double: bool,
    pub strike: bool,
    pub sup: bool,
    pub sub: bool,
    pub font: String,
    pub size: u32,
    pub color: String,
}

impl Look {
    /// The text of `&"name,style"`.
    pub fn set_font(&mut self, text: &str) {
        let (name, style) = text.split_once(',').unwrap_or((text, ""));
        if name != "-" && !name.is_empty() {
            self.font = name.chars().filter(|c| !"\"'<>;{}".contains(*c)).collect();
        }
        let style = style.to_lowercase();
        self.bold = style.contains("bold") || style.contains("굵");
        self.italic = style.contains("italic") || style.contains("oblique") || style.contains("기울");
    }

    fn wrap(&self, html: &str) -> String {
        let mut out = html.to_string();
        for (on, tag) in [(self.sub, "sub"), (self.sup, "sup"), (self.strike, "s"), (self.underline, "u"), (self.italic, "i"), (self.bold, "b")] {
            if on {
                out = format!("<{tag}>{out}</{tag}>");
            }
        }
        let mut css = String::new();
        if !self.font.is_empty() {
            css.push_str(&format!("font-family:'{}';", html_escape(&self.font)));
        }
        if self.size > 0 {
            css.push_str(&format!("font-size:{}pt;", self.size));
        }
        if !self.color.is_empty() {
            css.push_str(&format!("color:#{};", self.color));
        }
        if self.double && self.underline {
            css.push_str("text-decoration-style:double;");
        }
        if css.is_empty() { out } else { format!("<span style=\"{css}\">{out}</span>") }
    }
}

/// The pieces of one section.
#[derive(Default)]
pub struct Pieces(Vec<(Look, String)>);

impl Pieces {
    pub fn push(&mut self, look: &Look, html: &str) {
        match self.0.last_mut() {
            Some((l, s)) if l == look => s.push_str(html),
            _ => self.0.push((look.clone(), html.to_string())),
        }
    }
    pub fn html(&self) -> String {
        self.0.iter().map(|(l, s)| l.wrap(s)).collect()
    }
}

/// `text` without the codes that only say how it looks, and without pictures: what is left of it in a format
/// that has fields but no looks.
pub fn plain(text: &str) -> String {
    let c: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < c.len() {
        if c[i] != '&' || i + 1 >= c.len() {
            out.push(c[i]);
            i += 1;
            continue;
        }
        let code = c[i + 1];
        i += 2;
        match code.to_ascii_uppercase() {
            'B' | 'I' | 'U' | 'E' | 'S' | 'X' | 'Y' | 'G' | 'H' | 'O' => {}
            'K' => i = (i + 6).min(c.len()),
            '"' => {
                while i < c.len() && c[i] != '"' {
                    i += 1;
                }
                i += 1;
            }
            d if d.is_ascii_digit() => {
                while i < c.len() && c[i].is_ascii_digit() {
                    i += 1;
                }
            }
            _ => {
                out.push('&');
                out.push(code);
            }
        }
    }
    // An empty section says nothing; neither do blanks around one.
    crate::pagefiles::split_sections(&out).iter().map(|s| s.trim().to_string()).collect::<Vec<_>>().join("\u{1}")
}

/// The sections of a text with all their codes, to tell whether `plain` loses any.
pub fn plain_all(text: &str) -> String {
    crate::pagefiles::split_sections(text).iter().map(|s| s.trim().to_string()).collect::<Vec<_>>().join("\u{1}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::call;
    use serde_json::json;

    const DOT: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

    #[test]
    fn places_and_plain_text() {
        assert!(is_key("LH") && is_key("RFFIRST") && is_key("CHEVEN"));
        assert!(!is_key("XH") && !is_key("L") && !is_key("LHX"));
        assert_eq!(key(2, false, "EVEN"), "RFEVEN");
        assert_eq!(plain("&L&G&C&\"Sans,Bold\"&14&KFF0000Title &P"), plain("&CTitle &P"));
        assert_ne!(plain("&CTitle"), plain("&LTitle"));
        assert_eq!(plain("&CA && B"), "\u{1}A && B\u{1}");
    }

    #[test]
    fn pictures_and_looks_print_and_stay_in_the_files() {
        let id = call("sheet.new", &json!({ "lang": "en" })).unwrap()["id"].clone();
        let ops = json!([
            { "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "x" },
            { "op": "pageSetup", "sheet": 0, "setup": { "headerFooter": { "oddHeader": "&L&G&C&\"Georgia,Bold\"&14&KFF0000Report", "oddFooter": "&RPage &P" } } },
            { "op": "view", "sheet": 0, "headerPics": { "LH": { "src": DOT, "w": 60.0, "h": 24.0 } } }
        ]);
        call("sheet.apply", &json!({ "id": id, "ops": ops })).unwrap();
        let mut ids = vec![("new", id.clone())];
        for f in ["xlsx", "ods", "xls", "json"] {
            let data = call("sheet.save", &json!({ "id": id, "format": f })).unwrap();
            ids.push((f, call("sheet.open", &json!({ "name": format!("a.{f}"), "data": data, "lang": "en" })).unwrap()["id"].clone()));
        }
        for (f, id) in ids {
            let s = call("sheet.snapshot", &json!({ "id": id })).unwrap()["sheets"][0].clone();
            let p = &s["view"]["headerPics"]["LH"];
            assert_eq!(p["src"], DOT, "{f}");
            assert_eq!((p["w"].as_f64(), p["h"].as_f64()), (Some(60.0), Some(24.0)), "{f}");
            assert_eq!(s["page"]["headerFooter"]["oddHeader"], "&L&G&C&\"Georgia,Bold\"&14&KFF0000Report", "{f}");
            let html = call("sheet.printHtml", &json!({ "id": id })).unwrap()["html"].as_str().unwrap().to_string();
            assert!(html.contains("<span style=\"font-family:'Georgia';font-size:14pt;color:#FF0000;\"><b>Report</b></span>"), "{f}");
            assert!(html.contains("width:60pt;height:24pt") && html.contains(DOT), "{f}");
        }
    }
}
