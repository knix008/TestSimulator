//! Named cell styles in OpenDocument spreadsheets: common styles in styles.xml that cell
//! styles name as their parent (`style:parent-style-name`).

use super::*;
use crate::util::{attr, xml_escape};
use crate::workbook::Workbook;

/// A style name as an XML name ("Heading 1" → "Heading_20_1"), the way the format encodes it.
pub fn encode(name: &str) -> String {
    let mut out = String::new();
    for (i, ch) in name.chars().enumerate() {
        if ch.is_ascii_alphanumeric() || (i > 0 && (ch == '-' || ch == '.')) || (!ch.is_ascii() && ch.is_alphanumeric()) {
            out.push(ch);
        } else {
            out.push_str(&format!("_{:x}_", ch as u32));
        }
    }
    out
}

/// The common styles to write: every named style the cells use, and the workbook's own.
pub fn named_xml(wb: &Workbook, style_xml: &dyn Fn(&str, &Style) -> String) -> String {
    let mut names: Vec<String> = Vec::new();
    for s in &wb.styles.list {
        if let Some(n) = &s.style_name {
            if !names.iter().any(|x| x.eq_ignore_ascii_case(n)) {
                names.push(n.clone());
            }
        }
    }
    for n in book(&wb.doc).map(|b| b.cell_styles.iter().map(|s| s.name.clone()).collect::<Vec<_>>()).unwrap_or_default() {
        if !names.iter().any(|x| x.eq_ignore_ascii_case(&n)) {
            names.push(n);
        }
    }
    let mut out = String::new();
    for n in names {
        let Some(ns) = named_style(&wb.doc, &n) else { continue };
        let mut s = clean_style(&ns.style);
        s.num_fmt = None;
        let x = style_xml(&encode(&ns.name), &s);
        let custom = if ns.builtin.is_none() { " style:class=\"custom\"" } else { "" };
        out.push_str(&x.replacen(" style:parent-style-name=\"Default\"", &format!(" style:display-name=\"{}\"{custom} style:parent-style-name=\"Default\"", xml_escape(&ns.name)), 1));
    }
    out
}

/// An automatic cell style's XML with its named style as the parent.
pub fn with_parent(xml: String, s: &Style) -> String {
    match &s.style_name {
        Some(n) => xml.replacen(" style:parent-style-name=\"Default\"", &format!(" style:parent-style-name=\"{}\"", encode(n)), 1),
        None => xml,
    }
}

/// Marks read cell styles with the named style they derive from, and returns the common
/// styles that are not built-in (to keep as the workbook's own).
pub fn mark_named(docs: &[&roxmltree::Document], styles: &mut HashMap<String, Style>) -> Vec<NamedStyle> {
    // Common styles (in office:styles) → display name.
    let mut common: HashMap<String, String> = HashMap::new();
    let mut custom: Vec<String> = Vec::new();
    let mut parent: HashMap<String, String> = HashMap::new();
    for d in docs {
        for n in d.descendants().filter(|n| n.is_element() && n.tag_name().name() == "style") {
            if attr(n, "family") != Some("table-cell") {
                continue;
            }
            let Some(name) = attr(n, "name") else { continue };
            if let Some(p) = attr(n, "parent-style-name") {
                parent.insert(name.to_string(), p.to_string());
            }
            if n.parent().is_some_and(|p| p.tag_name().name() == "styles") && name != "Default" && !name.starts_with(crate::io::ods_rules::STYLE) {
                common.insert(name.to_string(), attr(n, "display-name").unwrap_or(name).to_string());
                if attr(n, "class") == Some("custom") {
                    custom.push(name.to_string());
                }
            }
        }
    }
    for (name, st) in styles.iter_mut() {
        if common.contains_key(name) {
            continue;
        }
        let mut cur = name.clone();
        for _ in 0..10 {
            let Some(p) = parent.get(&cur) else { break };
            if let Some(display) = common.get(p) {
                st.style_name = Some(display.clone());
                break;
            }
            cur = p.clone();
        }
    }
    let builtin: Vec<String> = gallery::builtin_styles(&gallery::default_theme()).into_iter().map(|b| b.name.to_lowercase()).collect();
    let mut own: Vec<NamedStyle> = common
        .iter()
        .filter(|(n, d)| !builtin.contains(&d.to_lowercase()) && (custom.contains(n) || styles.values().any(|s| s.style_name.as_deref() == Some(d.as_str()))))
        .filter_map(|(n, d)| styles.get(n).map(|s| NamedStyle { name: d.clone(), builtin: None, style: clean_style(s), parts: PARTS.iter().map(|p| p.to_string()).collect(), category: None }))
        .collect();
    own.sort_by(|a, b| a.name.cmp(&b.name));
    own
}
