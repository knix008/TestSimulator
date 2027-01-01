//! OpenDocument spreadsheets (.ods): read and write.

use super::{input_for_value, Loaded};
use super::ods_formula::{calc_of, calc_xml, from_openformula, of_ref, of_ref_to_a1, read_source, sources_xml, targets, to_openformula};
use crate::addr::Rect;
use crate::dates;
use crate::formula::Expr;
use crate::model::{BookProtection, BorderSide, Borders, Cell, DefName, Doc, Note, Password, Props, Sheet, SheetProtection, Style, Styles};
use crate::numfmt;
use crate::util::{attr, child, children, parse_xml, xml_escape, Node, ZipIn, ZipOut};
use crate::value::{ErrKind, Value};
use crate::Workbook;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fmt::Write as _;
use std::sync::Arc;

// ───────────────────────── OpenFormula ↔ A1

pub(crate) fn quote_sheet(name: &str) -> String {
    format!("'{}'", name.replace('\'', "''"))
}

/// Where the names of a sheet go when they are known (no text of a file has this character).
fn names_mark(si: usize) -> String {
    format!("\u{1}names{si}\u{1}")
}

// ───────────────────────── lengths, colours, borders

fn length_px(v: &str) -> Option<f64> {
    let v = v.trim();
    let split = v.find(|c: char| c.is_ascii_alphabetic()).unwrap_or(v.len());
    let n: f64 = v[..split].parse().ok()?;
    let px = match &v[split..] {
        "cm" => n * 96.0 / 2.54,
        "mm" => n * 96.0 / 25.4,
        "in" | "inch" => n * 96.0,
        "pt" => n * 96.0 / 72.0,
        "pc" => n * 16.0,
        "px" | "" => n,
        _ => return None,
    };
    Some((px * 100.0).round() / 100.0)
}

fn px_to_in(px: f64) -> String {
    format!("{:.4}in", px / 96.0)
}

fn border_from(text: &str) -> Option<BorderSide> {
    let t = text.trim();
    if t.is_empty() || t == "none" || t.starts_with("hidden") {
        return None;
    }
    let mut width = 0.75;
    let mut kind = "solid";
    let mut color = None;
    for part in t.split_whitespace() {
        if let Some(px) = length_px(part) {
            width = px * 72.0 / 96.0;
        } else if part.starts_with('#') {
            color = Some(part.to_ascii_lowercase());
        } else {
            kind = match part {
                "double" => "double",
                "dashed" => "dashed",
                "dotted" => "dotted",
                "dash-dot" => "dash-dot",
                "dash-dot-dot" => "dash-dot-dot",
                _ => kind,
            };
        }
    }
    let style = match kind {
        "double" => "double",
        "dashed" => "dashed",
        "dotted" => "dotted",
        "dash-dot" => "dashDot",
        "dash-dot-dot" => "dashDotDot",
        _ if width >= 2.2 => "thick",
        _ if width >= 1.2 => "medium",
        _ if width < 0.5 => "hair",
        _ => "thin",
    };
    Some(BorderSide { style: style.into(), color })
}

fn border_to(side: &BorderSide) -> String {
    let (w, k) = match side.style.as_str() {
        "medium" => ("1.75pt", "solid"),
        "thick" => ("2.5pt", "solid"),
        "dashed" => ("0.74pt", "dashed"),
        "dotted" => ("0.74pt", "dotted"),
        "mediumDashed" => ("1.75pt", "dashed"),
        "dashDot" => ("0.74pt", "dash-dot"),
        "mediumDashDot" | "slantDashDot" => ("1.75pt", "dash-dot"),
        "dashDotDot" => ("0.74pt", "dash-dot-dot"),
        "mediumDashDotDot" => ("1.75pt", "dash-dot-dot"),
        "double" => ("2.01pt", "double"),
        "hair" => ("0.26pt", "solid"),
        _ => ("0.74pt", "solid"),
    };
    format!("{w} {k} {}", side.color.as_deref().unwrap_or("#000000"))
}

// ───────────────────────── reading: data styles → format codes

fn is_true(n: Node, name: &str) -> bool {
    attr(n, name) == Some("true")
}

fn number_part(n: Node) -> String {
    let dec: usize = attr(n, "decimal-places").and_then(|v| v.parse().ok()).unwrap_or(0);
    let min_dec: usize = attr(n, "min-decimal-places").and_then(|v| v.parse().ok()).unwrap_or(dec);
    let ints: usize = attr(n, "min-integer-digits").and_then(|v| v.parse().ok()).unwrap_or(1);
    let grouping = is_true(n, "grouping");
    let mut int = if grouping {
        let len = ints.max(4);
        let mut d: Vec<char> = (0..len).map(|i| if i >= len - ints { '0' } else { '#' }).collect();
        d.insert(len - 3, ',');
        d.into_iter().collect::<String>()
    } else if ints == 0 {
        "#".to_string()
    } else {
        "0".repeat(ints)
    };
    if let Some(f) = attr(n, "display-factor").and_then(|v| v.parse::<f64>().ok()) {
        let mut f = f;
        while f >= 1000.0 {
            int.push(',');
            f /= 1000.0;
        }
    }
    if dec > 0 {
        int.push('.');
        int.push_str(&"0".repeat(min_dec.min(dec)));
        int.push_str(&"#".repeat(dec - min_dec.min(dec)));
    }
    int
}

fn quote_lit(s: &str) -> String {
    if s.is_empty() {
        return String::new();
    }
    if s.chars().all(|c| " -/:,.()$+".contains(c)) {
        s.to_string()
    } else {
        format!("\"{}\"", s.replace('"', ""))
    }
}

/// The format code of one data style element (without maps).
fn data_style_code(st: Node) -> String {
    let kind = st.tag_name().name();
    let mut out = String::new();
    if let Some(tp) = child(st, "text-properties") {
        if let Some(c) = attr(tp, "color") {
            let name = match c.to_ascii_lowercase().as_str() {
                "#ff0000" => Some("Red"),
                "#0000ff" => Some("Blue"),
                "#00ff00" | "#008000" => Some("Green"),
                "#ffff00" => Some("Yellow"),
                "#000000" => None,
                _ => None,
            };
            if let Some(n) = name {
                out.push_str(&format!("[{n}]"));
            }
        }
    }
    let has_hours = st.descendants().any(|n| n.tag_name().name() == "hours");
    for n in st.children().filter(|n| n.is_element()) {
        let long = attr(n, "style") == Some("long");
        match n.tag_name().name() {
            "number" => out.push_str(&number_part(n)),
            "scientific-number" => {
                let mut p = number_part(n);
                let e: usize = attr(n, "min-exponent-digits").and_then(|v| v.parse().ok()).unwrap_or(2);
                p.push_str("E+");
                p.push_str(&"0".repeat(e.max(1)));
                out.push_str(&p);
            }
            "fraction" => {
                let ints: usize = attr(n, "min-integer-digits").and_then(|v| v.parse().ok()).unwrap_or(0);
                let num: usize = attr(n, "min-numerator-digits").and_then(|v| v.parse().ok()).unwrap_or(1);
                if ints > 0 || attr(n, "min-integer-digits").is_none() {
                    out.push_str("# ");
                }
                out.push_str(&"?".repeat(num.max(1)));
                out.push('/');
                match attr(n, "denominator-value") {
                    Some(d) => out.push_str(d),
                    None => {
                        let den: usize = attr(n, "min-denominator-digits").and_then(|v| v.parse().ok()).unwrap_or(1);
                        out.push_str(&"?".repeat(den.max(1)));
                    }
                }
            }
            "text" => {
                let t = n.text().unwrap_or("");
                if kind == "percentage-style" && t == "%" {
                    out.push('%');
                } else {
                    out.push_str(&quote_lit(t));
                }
            }
            "currency-symbol" => {
                let sym = n.text().unwrap_or("");
                match sym {
                    "$" => out.push('$'),
                    "" => {}
                    s => out.push_str(&format!("[${s}]")),
                }
            }
            "text-content" => out.push('@'),
            "boolean" => out.push_str("\"TRUE\";\"TRUE\";\"FALSE\""),
            "year" => out.push_str(if long { "yyyy" } else { "yy" }),
            "month" => {
                let textual = is_true(n, "textual");
                out.push_str(match (textual, long) {
                    (true, true) => "mmmm",
                    (true, false) => "mmm",
                    (false, true) => "mm",
                    (false, false) => "m",
                })
            }
            "day" => out.push_str(if long { "dd" } else { "d" }),
            "day-of-week" => out.push_str(if long { "dddd" } else { "ddd" }),
            "hours" => {
                let h = if long { "hh" } else { "h" };
                if kind == "time-style" && attr(st, "truncate-on-overflow") == Some("false") {
                    out.push_str(&format!("[{h}]"));
                } else {
                    out.push_str(h);
                }
            }
            "minutes" => out.push_str(if long || has_hours { "mm" } else { "m" }),
            "seconds" => {
                out.push_str(if long { "ss" } else { "s" });
                if let Some(d) = attr(n, "decimal-places").and_then(|v| v.parse::<usize>().ok()).filter(|d| *d > 0) {
                    out.push('.');
                    out.push_str(&"0".repeat(d));
                }
            }
            "am-pm" => out.push_str("AM/PM"),
            "quarter" => out.push_str("\"Q\"q"),
            "week-of-year" => {}
            _ => {}
        }
    }
    if kind == "date-style" && out.is_empty() {
        out.push_str("yyyy-mm-dd");
    }
    if kind == "text-style" && out.is_empty() {
        out.push('@');
    }
    out
}

/// All data styles by name → full format codes (with style:map sections).
fn data_styles(docs: &[&roxmltree::Document]) -> HashMap<String, String> {
    let mut nodes: HashMap<String, Node> = HashMap::new();
    for d in docs {
        for n in d.descendants().filter(|n| n.is_element() && n.tag_name().name().ends_with("-style")) {
            let tag = n.tag_name().name();
            if matches!(
                tag,
                "number-style" | "percentage-style" | "currency-style" | "date-style" | "time-style" | "boolean-style" | "text-style"
            ) {
                if let Some(name) = attr(n, "name") {
                    nodes.insert(name.to_string(), n);
                }
            }
        }
    }
    let mut out = HashMap::new();
    for (name, n) in &nodes {
        let main = data_style_code(*n);
        let maps: Vec<(String, String)> = children(*n, "map")
            .filter_map(|m| {
                let cond = attr(m, "condition")?.replace(' ', "");
                let target = nodes.get(attr(m, "apply-style-name")?)?;
                Some((cond, data_style_code(*target)))
            })
            .collect();
        let code = if maps.is_empty() {
            main
        } else {
            let find = |c: &str| maps.iter().find(|(k, _)| k == c).map(|(_, v)| v.clone());
            match (find("value()>=0"), find("value()>0"), find("value()<0")) {
                (Some(pos), _, _) => format!("{pos};{main}"),
                (None, Some(pos), Some(neg)) => format!("{pos};{neg};{main}"),
                (None, Some(pos), None) => format!("{pos};{main}"),
                _ => main,
            }
        };
        out.insert(name.clone(), code);
    }
    out
}

/// Font properties of a style:text-properties.
fn text_props(s: &mut Style, tp: Node, fonts: &HashMap<String, String>) {
    if attr(tp, "font-weight") == Some("bold") {
        s.bold = Some(true);
    }
    if attr(tp, "font-style") == Some("italic") {
        s.italic = Some(true);
    }
    if attr(tp, "text-underline-style").is_some_and(|v| v != "none") {
        s.underline = Some(true);
    }
    if attr(tp, "text-line-through-style").is_some_and(|v| v != "none") {
        s.strike = Some(true);
    }
    if let Some(c) = attr(tp, "color") {
        s.color = Some(c.to_ascii_lowercase());
    }
    if let Some(z) = tp.attributes().find(|a| a.name() == "font-size" && a.namespace().is_some_and(|ns| ns.contains("xsl-fo"))) {
        if let Some(px) = length_px(z.value()) {
            s.size = Some((px * 72.0 / 96.0 * 10.0).round() / 10.0);
        }
    }
    let family = tp
        .attributes()
        .find(|a| a.name() == "font-family" && a.namespace().is_some_and(|ns| ns.contains("xsl-fo")))
        .map(|a| a.value().trim_matches('\'').to_string());
    let named = tp
        .attributes()
        .find(|a| a.name() == "font-name" && a.namespace().is_some_and(|ns| ns.contains(":style:")))
        .map(|a| fonts.get(a.value()).cloned().unwrap_or_else(|| a.value().to_string()));
    if let Some(f) = family.or(named) {
        s.font = Some(f);
    }
    if attr(tp, "text-underline-type") == Some("double") && s.underline == Some(true) {
        s.underline_kind = Some("double".into());
    }
    s.vert = match attr(tp, "text-position").and_then(|p| p.split_whitespace().next()) {
        Some("super") => Some("super".into()),
        Some("sub") => Some("sub".into()),
        Some(p) => p.trim_end_matches('%').parse::<f64>().ok().filter(|v| *v != 0.0).map(|v| if v > 0.0 { "super" } else { "sub" }.into()),
        None => None,
    };
}

/// Cell styles: name → (style, parent).
/// The styles of text:span elements.
fn span_styles(docs: &[&roxmltree::Document], fonts: &HashMap<String, String>) -> HashMap<String, Style> {
    let mut out = HashMap::new();
    for d in docs {
        for n in d.descendants().filter(|n| n.is_element() && n.tag_name().name() == "style" && attr(*n, "family") == Some("text")) {
            if let (Some(name), Some(tp)) = (attr(n, "name"), child(n, "text-properties")) {
                let mut s = Style::default();
                text_props(&mut s, tp, fonts);
                // Words a span uses to switch something of the cell off.
                if attr(tp, "font-weight") == Some("normal") {
                    s.bold = Some(false);
                }
                if attr(tp, "font-style") == Some("normal") {
                    s.italic = Some(false);
                }
                if attr(tp, "text-underline-style") == Some("none") {
                    s.underline = Some(false);
                }
                if attr(tp, "text-line-through-style") == Some("none") {
                    s.strike = Some(false);
                }
                if attr(tp, "text-position").is_some() && s.vert.is_none() {
                    s.vert = Some("none".into());
                }
                out.insert(name.to_string(), s);
            }
        }
    }
    out
}

fn cell_styles(docs: &[&roxmltree::Document], formats: &HashMap<String, String>, fonts: &HashMap<String, String>) -> HashMap<String, Style> {
    let mut raw: HashMap<String, (Style, Option<String>)> = HashMap::new();
    for d in docs {
        for n in d.descendants().filter(|n| n.is_element() && (n.tag_name().name() == "style" || n.tag_name().name() == "default-style")) {
            if attr(n, "family") != Some("table-cell") {
                continue;
            }
            let name = attr(n, "name").unwrap_or("Default").to_string();
            let mut s = Style::default();
            if let Some(ds) = attr(n, "data-style-name") {
                if let Some(code) = formats.get(ds) {
                    if code != "General" && !code.is_empty() {
                        s.num_fmt = Some(code.clone());
                    }
                }
            }
            if let Some(tp) = child(n, "text-properties") {
                text_props(&mut s, tp, fonts);
            }
            if let Some(cp) = child(n, "table-cell-properties") {
                if let Some(p) = attr(cp, "cell-protect") {
                    let hidden = p.contains("hidden");
                    let locked = p.contains("protected");
                    if !locked {
                        s.locked = Some(false);
                    }
                    if hidden {
                        s.hidden = Some(true);
                    }
                }
                if let Some(bg) = attr(cp, "background-color") {
                    if bg != "transparent" {
                        s.fill = Some(bg.to_ascii_lowercase());
                    }
                }
                if attr(cp, "shrink-to-fit") == Some("true") {
                    s.shrink = Some(true);
                }
                if attr(cp, "repeat-content") == Some("true") {
                    s.h_align = Some("fill".into());
                }
                if attr(cp, "direction") == Some("ttb") {
                    s.rotate = Some(255.0);
                }
                if attr(cp, "wrap-option") == Some("wrap") {
                    s.wrap = Some(true);
                }
                if let Some(v) = attr(cp, "vertical-align") {
                    s.v_align = match v {
                        "top" => Some("top".into()),
                        "middle" => Some("middle".into()),
                        "bottom" => Some("bottom".into()),
                        _ => None,
                    };
                }
                if let Some(a) = attr(cp, "rotation-angle").and_then(|v| v.trim_end_matches("deg").parse::<f64>().ok()) {
                    if a != 0.0 {
                        s.rotate = Some(a);
                    }
                }
                let mut b = Borders::default();
                if let Some(all) = attr(cp, "border").and_then(border_from) {
                    b.top = Some(all.clone());
                    b.right = Some(all.clone());
                    b.bottom = Some(all.clone());
                    b.left = Some(all);
                }
                for (key, slot) in [
                    ("border-top", &mut b.top),
                    ("border-right", &mut b.right),
                    ("border-bottom", &mut b.bottom),
                    ("border-left", &mut b.left),
                    ("diagonal-tl-br", &mut b.diag_down),
                    ("diagonal-bl-tr", &mut b.diag_up),
                ] {
                    if let Some(v) = attr(cp, key) {
                        *slot = border_from(v);
                    }
                }
                if !b.is_empty() {
                    s.border = Some(b);
                }
            }
            if let Some(pp) = child(n, "paragraph-properties") {
                s.read_order = match attr(pp, "writing-mode") {
                    Some("rl-tb") | Some("rl") => Some("rtl".into()),
                    Some("lr-tb") | Some("lr") => Some("ltr".into()),
                    _ => None,
                };
                if let Some(a) = attr(pp, "text-align").filter(|_| s.h_align.is_none()) {
                    s.h_align = match a {
                        "center" => Some("center".into()),
                        "end" | "right" => Some("right".into()),
                        "justify" => Some("justify".into()),
                        "start" | "left" => Some("left".into()),
                        _ => None,
                    };
                }
                if let Some(m) = attr(pp, "margin-left").and_then(length_px) {
                    if m > 0.0 {
                        s.indent = Some((m / 9.0).round().max(1.0));
                    }
                }
            }
            // What our own files add for the rest.
            if let Some(Ok(serde_json::Value::Object(look))) = n.attribute((OMNI_NS, "look")).map(serde_json::from_str::<serde_json::Value>) {
                s = s.patched(&look);
            }
            raw.insert(name, (s, attr(n, "parent-style-name").map(String::from)));
        }
    }
    // Resolve parents (fields of the child win).
    let mut out = HashMap::new();
    for name in raw.keys() {
        let mut chain = vec![name.clone()];
        let mut cur = name.clone();
        while let Some((_, Some(p))) = raw.get(&cur) {
            if chain.contains(p) || chain.len() > 10 {
                break;
            }
            chain.push(p.clone());
            cur = p.clone();
        }
        let mut merged = serde_json::Map::new();
        for n in chain.iter().rev() {
            if let Some((s, _)) = raw.get(n) {
                if let serde_json::Value::Object(m) = s.to_json() {
                    merged.extend(m);
                }
            }
        }
        let s: Style = serde_json::from_value(serde_json::Value::Object(merged)).unwrap_or_default();
        out.insert(name.clone(), s);
    }
    out
}

pub(crate) fn parse_date_value(v: &str) -> Option<f64> {
    let (date, time) = v.split_once('T').unwrap_or((v, ""));
    let mut parts = date.split('-');
    let y: i64 = parts.next()?.parse().ok()?;
    let m: i64 = parts.next()?.parse().ok()?;
    let d: i64 = parts.next()?.get(..2).unwrap_or("").parse().ok()?;
    let mut serial = dates::serial(y, m, d)?;
    if !time.is_empty() {
        let t: Vec<&str> = time.trim_end_matches('Z').split(':').collect();
        let h: f64 = t.first()?.parse().ok()?;
        let mi: f64 = t.get(1).and_then(|x| x.parse().ok()).unwrap_or(0.0);
        let s: f64 = t.get(2).and_then(|x| x.split(['+', '-']).next()).and_then(|x| x.parse().ok()).unwrap_or(0.0);
        serial += dates::time(h, mi, s);
    }
    Some(serial)
}

/// "PT14H30M00S" / "P1DT2H" → fraction of a day.
fn parse_duration(v: &str) -> Option<f64> {
    let v = v.trim();
    let neg = v.starts_with('-');
    let v = v.trim_start_matches('-').strip_prefix('P')?;
    let (days, time) = v.split_once('T').unwrap_or((v, ""));
    let mut total = 0.0;
    if let Some(d) = days.strip_suffix('D') {
        total += d.parse::<f64>().ok()? * 86400.0;
    }
    let mut num = String::new();
    for ch in time.chars() {
        match ch {
            'H' => {
                total += num.parse::<f64>().ok()? * 3600.0;
                num.clear()
            }
            'M' => {
                total += num.parse::<f64>().ok()? * 60.0;
                num.clear()
            }
            'S' => {
                total += num.parse::<f64>().ok()?;
                num.clear()
            }
            c => num.push(c),
        }
    }
    let f = total / 86400.0;
    Some(if neg { -f } else { f })
}

/// Text of a text:p (spaces, tabs, breaks, spans, links).
fn para_text(n: Node, link: &mut Option<String>, out: &mut String) {
    for c in n.children() {
        if c.is_text() {
            out.push_str(c.text().unwrap_or(""));
            continue;
        }
        if !c.is_element() {
            continue;
        }
        match c.tag_name().name() {
            "s" => {
                let k: usize = attr(c, "c").and_then(|v| v.parse().ok()).unwrap_or(1);
                out.push_str(&" ".repeat(k.min(1000)));
            }
            "tab" => out.push('\t'),
            "line-break" => out.push('\n'),
            "a" => {
                if let Some(h) = attr(c, "href") {
                    *link = Some(h.to_string());
                }
                para_text(c, link, out);
            }
            "annotation" | "note" => {}
            _ => para_text(c, link, out),
        }
    }
}

/// The spans of a paragraph: texts with the font properties their text style adds (None: the cell's look).
fn para_spans(n: Node, look: Option<&Style>, styles: &HashMap<String, Style>, out: &mut Vec<(String, Option<Style>)>) {
    for c in n.children() {
        if c.is_element() && c.tag_name().name() == "span" {
            let own = attr(c, "style-name").and_then(|s| styles.get(s));
            let both = match (look, own) {
                (Some(a), Some(b)) => Some(crate::looks::whole(a, b)),
                (a, b) => b.or(a).cloned(),
            };
            para_spans(c, both.as_ref(), styles, out);
        } else if c.is_element() && c.tag_name().name() == "a" {
            para_spans(c, look, styles, out);
        } else if c.is_text() {
            out.push((c.text().unwrap_or("").into(), look.cloned()));
        } else if c.is_element() {
            let s = match c.tag_name().name() {
                "s" => " ".repeat(attr(c, "c").and_then(|v| v.parse::<usize>().ok()).unwrap_or(1).min(1000)),
                "tab" => "\t".into(),
                "line-break" => "\n".into(),
                _ => continue,
            };
            out.push((s, look.cloned()));
        }
    }
}

struct Reader<'a> {
    /// Styles of text:span.
    text_styles: HashMap<String, Style>,
    cell_styles: HashMap<String, Style>,
    col_styles: HashMap<String, f64>,
    row_styles: HashMap<String, f64>,
    table_styles: HashMap<String, (bool, Option<String>)>,
    styles: &'a mut Styles,
    style_ids: HashMap<String, u32>,
    /// Runs of cells with a data validation rule in the table being read.
    checked: Vec<(String, Rect)>,
    /// Cells with array formulas; usize::MAX stands for the sheet being read.
    arrays: Vec<(usize, u32, u32)>,
}

impl Reader<'_> {
    fn style_id(&mut self, name: Option<&str>) -> u32 {
        let Some(name) = name else { return 0 };
        if let Some(&i) = self.style_ids.get(name) {
            return i;
        }
        let i = match self.cell_styles.get(name) {
            Some(s) if *s != Style::default() => self.styles.add(s.clone()),
            _ => 0,
        };
        self.style_ids.insert(name.to_string(), i);
        i
    }

    fn table(&mut self, t: Node) -> Sheet {
        let mut sheet = Sheet::new(attr(t, "name").unwrap_or("Sheet"));
        if let Some(ts) = attr(t, "style-name").and_then(|n| self.table_styles.get(n)) {
            sheet.hidden = !ts.0;
            sheet.color = ts.1.clone();
        }
        let mut col = 0u32;
        let mut col_default: BTreeMap<u32, u32> = BTreeMap::new();
        if attr(t, "protected") == Some("true") {
            let mut p = SheetProtection { password: key_password(t), ..Default::default() };
            super::ods_features::read_protection(t, &mut p);
            sheet.protection = Some(p);
        }
        /// Columns and rows with their outline level; collapsed groups as index ranges.
        #[derive(Default)]
        struct Parts<'a, 'i> {
            cols: Vec<(Node<'a, 'i>, u8)>,
            rows: Vec<(Node<'a, 'i>, u8)>,
            shut_cols: Vec<(usize, usize)>,
            shut_rows: Vec<(usize, usize)>,
        }
        fn collect<'a, 'i>(n: Node<'a, 'i>, p: &mut Parts<'a, 'i>, level: u8) {
            for c in n.children().filter(|c| c.is_element()) {
                let shut = attr(c, "display") == Some("false");
                match c.tag_name().name() {
                    "table-column" => p.cols.push((c, level)),
                    "table-row" => p.rows.push((c, level)),
                    "table-column-group" => {
                        let start = p.cols.len();
                        collect(c, p, level.saturating_add(1));
                        if shut {
                            p.shut_cols.push((start, p.cols.len()));
                        }
                    }
                    "table-row-group" => {
                        let start = p.rows.len();
                        collect(c, p, level.saturating_add(1));
                        if shut {
                            p.shut_rows.push((start, p.rows.len()));
                        }
                    }
                    "table-columns" | "table-header-columns" | "table-rows" | "table-header-rows" => collect(c, p, level),
                    _ => {}
                }
            }
        }
        let mut parts = Parts::default();
        collect(t, &mut parts, 0);
        let Parts { cols, rows: row_nodes, shut_cols, shut_rows } = parts;
        let mut col_starts: Vec<u32> = Vec::new();
        for (c, level) in cols {
            col_starts.push(col);
            let rep: u32 = attr(c, "number-columns-repeated").and_then(|v| v.parse().ok()).unwrap_or(1);
            let width = attr(c, "style-name").and_then(|n| self.col_styles.get(n)).copied();
            let hidden = matches!(attr(c, "visibility"), Some("collapse" | "filter"));
            let dstyle = self.style_id(attr(c, "default-cell-style-name"));
            let n = rep.min(16384u32.saturating_sub(col));
            if dstyle != 0 {
                sheet.col_styles.extend((col..col + n).map(|c| (c, dstyle)));
            }
            if n <= 1024 {
                for k in 0..n {
                    if let Some(w) = width {
                        if (w - sheet.default_col_width).abs() > 0.5 {
                            sheet.col_widths.insert(col + k, w);
                        }
                    }
                    if hidden {
                        sheet.hidden_cols.insert(col + k);
                    }
                    if dstyle != 0 {
                        col_default.insert(col + k, dstyle);
                    }
                    if level > 0 {
                        sheet.col_levels.insert(col + k, level.min(7));
                    }
                }
            }
            col = col.saturating_add(rep);
        }
        col_starts.push(col);
        for (a, b) in shut_cols {
            if b > a {
                sheet.collapsed_cols.insert(col_starts[b]);
            }
        }
        let mut row = 0u32;
        let mut row_starts: Vec<u32> = Vec::new();
        for (rn, level) in row_nodes {
            row_starts.push(row);
            let rep: u32 = attr(rn, "number-rows-repeated").and_then(|v| v.parse().ok()).unwrap_or(1);
            let mut at = 0u32;
            for cn in rn.children().filter(|c| c.is_element()) {
                let n: u32 = attr(cn, "number-columns-repeated").and_then(|v| v.parse().ok()).unwrap_or(1);
                if let Some(name) = attr(cn, "content-validation-name").filter(|_| at < crate::addr::MAX_COLS && row < crate::addr::MAX_ROWS) {
                    let end = (row.saturating_add(rep).min(crate::addr::MAX_ROWS) - 1, at.saturating_add(n).min(crate::addr::MAX_COLS) - 1);
                    self.checked.push((name.to_string(), Rect::new(row, at, end.0, end.1)));
                }
                at = at.saturating_add(n);
            }
            let height = attr(rn, "style-name").and_then(|n| self.row_styles.get(n)).copied();
            let hidden = matches!(attr(rn, "visibility"), Some("collapse" | "filter"));
            let has_content = rn.children().any(|c| {
                c.is_element()
                    && (attr(c, "value-type").is_some()
                        || attr(c, "formula").is_some()
                        || attr(c, "number-columns-spanned").is_some()
                        || attr(c, "number-rows-spanned").is_some()
                        || (attr(c, "style-name").is_some() && attr(c, "number-columns-repeated").is_none_or(|n| n.parse::<u32>().is_ok_and(|n| n <= 256)))
                        || c.children().any(|x| x.is_element()))
            });
            let n = if has_content { rep.min(1000) } else { rep };
            if row >= crate::addr::MAX_ROWS {
                break;
            }
            if level > 0 {
                for k in 0..rep.min(1000) {
                    sheet.row_levels.insert(row + k, level.min(7));
                }
            }
            for k in 0..n.min(if has_content || hidden || height.is_some() { 1000 } else { 0 }) {
                let r = row + k;
                if let Some(h) = height {
                    if (h - sheet.default_row_height).abs() > 0.5 && rep <= 1000 {
                        sheet.row_heights.insert(r, h);
                    }
                }
                if hidden && rep <= 1000 {
                    sheet.hidden_rows.insert(r);
                }
                if let Some(name) = attr(rn, "default-cell-style-name").filter(|_| rep <= 1000) {
                    let s = self.style_id(Some(name));
                    if s != 0 || !sheet.col_styles.is_empty() {
                        sheet.row_styles.insert(r, s);
                    }
                }
                if has_content {
                    self.row_cells(rn, r, &col_default, &mut sheet);
                }
            }
            row = row.saturating_add(rep);
        }
        while row_starts.len() <= shut_rows.iter().map(|x| x.1).max().unwrap_or(0) {
            row_starts.push(row);
        }
        for (a, b) in shut_rows {
            if b > a {
                sheet.collapsed_rows.insert(row_starts[b]);
            }
        }
        sheet
    }

    fn row_cells(&mut self, rn: Node, r: u32, col_default: &BTreeMap<u32, u32>, sheet: &mut Sheet) {
        let mut c = 0u32;
        for cn in rn.children().filter(|x| x.is_element()) {
            let tag = cn.tag_name().name();
            if tag != "table-cell" && tag != "covered-table-cell" {
                continue;
            }
            let rep: u32 = attr(cn, "number-columns-repeated").and_then(|v| v.parse().ok()).unwrap_or(1);
            if c >= crate::addr::MAX_COLS {
                break;
            }
            let covered = tag == "covered-table-cell";
            let style = match attr(cn, "style-name") {
                Some(n) => self.style_id(Some(n)),
                None => sheet.row_styles.get(&r).or_else(|| col_default.get(&c)).copied().unwrap_or(0),
            };
            let cell = if covered { None } else { self.cell(cn, style) };
            let has = cell.as_ref().is_some_and(|x| !sheet.is_idle(r, c, x));
            if has {
                for k in 0..rep.min(256) {
                    sheet.cells.insert((r, c + k), cell.clone().unwrap());
                }
                let span = |k: &str| attr(cn, k).and_then(|v| v.parse::<u32>().ok());
                if let (Some(w), Some(h)) = (span("number-matrix-columns-spanned"), span("number-matrix-rows-spanned")) {
                    self.arrays.push((usize::MAX, r, c));
                    if let Some(x) = sheet.cells.get_mut(&(r, c)).filter(|_| w * h > 1) {
                        x.spill_size = Some((h, w));
                    }
                }
            }
            if !covered {
                let cs: u32 = attr(cn, "number-columns-spanned").and_then(|v| v.parse().ok()).unwrap_or(1);
                let rs: u32 = attr(cn, "number-rows-spanned").and_then(|v| v.parse().ok()).unwrap_or(1);
                if cs > 1 || rs > 1 {
                    sheet.merges.push(Rect::new(r, c, r + rs - 1, c + cs - 1));
                }
            }
            c = c.saturating_add(rep);
        }
    }

    fn cell(&mut self, cn: Node, mut style: u32) -> Option<Cell> {
        let vt = attr(cn, "value-type");
        let mut link = None;
        let mut lines: Vec<String> = Vec::new();
        let mut spans: Vec<(String, Option<Style>)> = Vec::new();
        let mut note = None;
        for ch in cn.children().filter(|x| x.is_element()) {
            match ch.tag_name().name() {
                "p" => {
                    let mut s = String::new();
                    para_text(ch, &mut link, &mut s);
                    if children(ch, "span").next().is_some() || !spans.is_empty() {
                        if spans.is_empty() && !lines.is_empty() {
                            spans.push((lines.join("\n"), None));
                        }
                        if !lines.is_empty() {
                            spans.push(("\n".into(), None));
                        }
                        para_spans(ch, None, &self.text_styles, &mut spans);
                    }
                    lines.push(s);
                }
                "annotation" => {
                    let author = child(ch, "creator").and_then(|a| a.text()).unwrap_or("").to_string();
                    let text: Vec<String> = children(ch, "p")
                        .map(|p| {
                            let mut s = String::new();
                            let mut l = None;
                            para_text(p, &mut l, &mut s);
                            s
                        })
                        .collect();
                    note = Some(Note { author, text: text.join("\n") });
                }
                _ => {}
            }
        }
        let text = lines.join("\n");
        let num = || attr(cn, "value").and_then(|v| v.parse::<f64>().ok());
        let value = match vt {
            Some("float") | Some("percentage") | Some("currency") => num().map(Value::Num).unwrap_or(Value::Empty),
            Some("date") => attr(cn, "date-value").and_then(parse_date_value).map(Value::Num).unwrap_or(Value::Empty),
            Some("time") => attr(cn, "time-value").and_then(parse_duration).map(Value::Num).unwrap_or(Value::Empty),
            Some("boolean") => Value::Bool(attr(cn, "boolean-value") == Some("true")),
            Some("string") => Value::Str(attr(cn, "string-value").map(String::from).unwrap_or(text.clone())),
            _ => {
                if text.is_empty() {
                    Value::Empty
                } else {
                    Value::Str(text.clone())
                }
            }
        };
        // Dates and percentages without a matching format get a default one.
        let fmt = self.styles.num_fmt(style).to_string();
        let wanted = match vt {
            Some("date") if !numfmt::is_date_format(&fmt) => Some(if matches!(value, Value::Num(n) if n.fract() != 0.0) {
                "yyyy-mm-dd hh:mm"
            } else {
                "yyyy-mm-dd"
            }),
            Some("time") if !numfmt::is_date_format(&fmt) => Some("[h]:mm:ss"),
            Some("percentage") if !fmt.contains('%') => Some("0%"),
            _ => None,
        };
        if let Some(w) = wanted {
            let mut s = self.styles.get(style).clone();
            s.num_fmt = Some(w.into());
            style = self.styles.add(s);
        }
        let mut cell = Cell { value, style, note, link, ..Default::default() };
        if let Some(f) = attr(cn, "formula") {
            let a1 = from_openformula(f);
            if let Ok(expr) = crate::formula::parse(&a1) {
                cell.input = format!("={}", crate::formula::print(&expr));
                cell.formula = Some(Arc::new(expr));
                // Errors are stored as their text.
                if let Value::Str(s) = &cell.value {
                    if let Some(e) = ErrKind::parse(s) {
                        cell.value = Value::Err(e);
                    }
                }
            }
        }
        if cell.formula.is_none() {
            cell.input = input_for_value(&cell.value, self.styles.num_fmt(style));
            if matches!(&cell.value, Value::Str(t) if *t == text) && spans.iter().any(|x| x.1.is_some()) {
                let base = self.styles.get(style).clone();
                // A span adds to the cell's look; the runs say what differs from it.
                let full: Vec<(String, Option<Style>)> = spans.into_iter().map(|(t, s)| (t, s.map(|s| crate::looks::whole(&base, &s)))).collect();
                cell.rich = crate::looks::from_pieces(&full, &base);
            }
        }
        Some(cell)
    }
}

/// "$Sheet1.$A$1:.$B$2" → "Sheet1!$A$1:$B$2" (A1 text).
pub(crate) fn range_address_to_a1(addr: &str) -> String {
    of_ref_to_a1(addr.trim())
}

pub fn read(bytes: &[u8]) -> Result<Loaded, String> {
    let mut zip = ZipIn::open(bytes)?;
    let content = zip.text("content.xml").ok_or("not an OpenDocument spreadsheet: content.xml is missing")?;
    let styles_text = zip.text("styles.xml").unwrap_or_default();
    let meta_text = zip.text("meta.xml").unwrap_or_default();
    let settings_text = zip.text("settings.xml").unwrap_or_default();
    let cx = parse_xml(&content)?;
    let sx = parse_xml(&styles_text).ok();
    let mut docs: Vec<&roxmltree::Document> = Vec::new();
    if let Some(s) = &sx {
        docs.push(s);
    }
    docs.push(&cx);
    let formats = data_styles(&docs);
    let mut fonts = HashMap::new();
    for d in &docs {
        for f in d.descendants().filter(|n| n.is_element() && n.tag_name().name() == "font-face") {
            if let (Some(n), Some(fam)) = (attr(f, "name"), attr(f, "font-family")) {
                fonts.insert(n.to_string(), fam.trim_matches('\'').to_string());
            }
        }
    }
    let text_styles = span_styles(&docs, &fonts);
    let mut cell_styles = cell_styles(&docs, &formats, &fonts);
    let own_styles = crate::misc::ods::mark_named(&docs, &mut cell_styles);
    let mut col_styles = HashMap::new();
    let mut row_styles = HashMap::new();
    let mut table_styles = HashMap::new();
    for d in &docs {
        for n in d.descendants().filter(|n| n.is_element() && n.tag_name().name() == "style") {
            let Some(name) = attr(n, "name") else { continue };
            match attr(n, "family") {
                Some("table-column") => {
                    if let Some(w) = child(n, "table-column-properties").and_then(|p| attr(p, "column-width")).and_then(length_px) {
                        col_styles.insert(name.to_string(), w);
                    }
                }
                Some("table-row") => {
                    if let Some(h) = child(n, "table-row-properties").and_then(|p| attr(p, "row-height")).and_then(length_px) {
                        row_styles.insert(name.to_string(), h);
                    }
                }
                Some("table") => {
                    let p = child(n, "table-properties");
                    let display = p.and_then(|p| attr(p, "display")) != Some("false");
                    let color = p.and_then(|p| attr(p, "tab-color")).map(|c| c.to_ascii_lowercase());
                    table_styles.insert(name.to_string(), (display, color));
                }
                _ => {}
            }
        }
    }
    let mut drawings = slidecore::odp::DrawingReader::new(bytes, cx.root_element(), sx.as_ref().map(|s| s.root_element())).ok();
    let mut styles = Styles::default();
    let mut reader = Reader { text_styles, cell_styles, col_styles, row_styles, table_styles, styles: &mut styles, style_ids: HashMap::new(), checked: Vec::new(), arrays: Vec::new() };
    let mut sheets: Vec<Sheet> = Vec::new();
    let mut names = Vec::new();
    let mut links = Vec::new();
    let rules = super::ods_rules::read_validations(cx.root_element());
    for t in cx.descendants().filter(|n| n.is_element() && n.tag_name().name() == "table") {
        if t.ancestors().skip(1).any(|a| a.tag_name().name() == "table") {
            continue;
        }
        // A scenario table belongs to the sheet before it.
        if child(t, "scenario").is_some() {
            let values = reader.table(t);
            if let (Some(last), Some(sc)) = (sheets.last_mut(), super::ods_features::read_scenario(t, &values)) {
                last.scenarios.push(sc);
            }
            continue;
        }
        reader.arrays.retain(|a| a.0 != usize::MAX);
        reader.checked.clear();
        let mut sheet = reader.table(t);
        if read_source(t, &sheet, &mut links) {
            continue;
        }
        for a in reader.arrays.iter_mut().filter(|a| a.0 == usize::MAX) {
            a.0 = sheets.len();
            let Some((h, w)) = sheet.get(a.1, a.2).and_then(|x| x.spill_size) else { continue };
            for k in sheet.cells_in(Rect::new(a.1, a.2, a.1 + h - 1, a.2 + w - 1)).map(|(r, c, _)| (r, c)).collect::<Vec<_>>() {
                if let Some(x) = sheet.cells.get_mut(&k).filter(|x| k != (a.1, a.2) && x.formula.is_none()) {
                    x.input.clear();
                    x.spill_from = Some((a.1, a.2));
                }
            }
        }
        crate::pagefiles::ods_read_table(t, &docs, &mut sheet);
        super::ods_shapes::read(&mut zip, &mut drawings, t, &mut sheet);
        super::ods_rules::place_validations(&mut sheet, &rules, std::mem::take(&mut reader.checked));
        super::ods_rules::read_conditional(t, &mut sheet, &reader.cell_styles);
        super::ods_spark::read_sparklines(t, &mut sheet);
        super::ods_extras::read_extras(t, &mut sheet);
        super::ods_maps::read_style_maps(t, &docs, &mut sheet, &reader.cell_styles);
        crate::misc::api::settle_cameras(&mut sheet);
        sheets.push(sheet);
    }
    let arrays: HashSet<(usize, u32, u32)> = std::mem::take(&mut reader.arrays).into_iter().filter(|a| a.0 != usize::MAX).collect();
    super::ods_pivot::read_pivots(cx.root_element(), &mut sheets);
    super::ods_extras::pivot_extras(cx.root_element(), &mut sheets);
    super::ods_changes::read_changes(cx.root_element(), &mut sheets);
    super::ods_tables::read_database_ranges(cx.root_element(), &mut sheets);
    for ne in cx.descendants().filter(|n| n.is_element() && n.tag_name().name() == "named-expressions") {
        for n in ne.children().filter(|n| n.is_element()) {
            let Some(name) = attr(n, "name") else { continue };
            let refers = match n.tag_name().name() {
                "named-range" => attr(n, "cell-range-address").map(range_address_to_a1),
                "named-expression" => attr(n, "expression").map(from_openformula),
                _ => None,
            };
            if let Some(r) = refers {
                let r = crate::formula::parse(&r).map(|e| crate::formula::print(&e)).unwrap_or(r);
                // Names inside a table belong to its sheet.
                let scope = ne.parent().filter(|p| p.tag_name().name() == "table").and_then(|p| attr(p, "name")).map(String::from);
                let comment = n.attribute((OMNI_NS, "comment")).unwrap_or_default().to_string();
                names.push(DefName { comment, ..DefName::new(name, &r).scoped(scope) });
            }
        }
    }
    // Frozen panes.
    if let Ok(st) = parse_xml(&settings_text) {
        for item in st.descendants().filter(|n| n.is_element() && n.tag_name().name() == "config-item-map-named") {
            if attr(item, "name") != Some("Tables") {
                continue;
            }
            for entry in children(item, "config-item-map-entry") {
                let Some(tname) = attr(entry, "name") else { continue };
                let get = |key: &str| -> Option<u32> {
                    children(entry, "config-item").find(|c| attr(*c, "name") == Some(key)).and_then(|c| c.text()).and_then(|t| t.trim().parse().ok())
                };
                if let Some(s) = sheets.iter_mut().find(|s| s.name == tname) {
                    let rows = if get("VerticalSplitMode") == Some(2) { get("VerticalSplitPosition").unwrap_or(0) } else { 0 };
                    let cols = if get("HorizontalSplitMode") == Some(2) { get("HorizontalSplitPosition").unwrap_or(0) } else { 0 };
                    s.freeze = (rows, cols);
                }
            }
        }
    }
    let mut props = Props::default();
    if let Ok(mx) = parse_xml(&meta_text) {
        for n in mx.descendants().filter(|n| n.is_element()) {
            match n.tag_name().name() {
                "title" => props.title = n.text().unwrap_or("").to_string(),
                "initial-creator" => props.author = n.text().unwrap_or("").to_string(),
                "creator" if props.author.is_empty() => props.author = n.text().unwrap_or("").to_string(),
                _ => {}
            }
        }
    }
    if sheets.is_empty() {
        sheets.push(Sheet::new("Sheet1"));
    }
    let protection = cx
        .descendants()
        .find(|n| n.is_element() && n.tag_name().name() == "spreadsheet")
        .filter(|n| attr(*n, "structure-protected") == Some("true"))
        .map(|n| BookProtection { password: key_password(n), structure: true, windows: false });
    if !own_styles.is_empty() {
        if let Some(first) = sheets.first_mut() {
            first.misc.book.get_or_insert_with(Default::default).cell_styles = own_styles;
        }
    }
    let mut doc = Doc { sheets: sheets.into_iter().map(Arc::new).collect(), names, props, active: 0, protection };
    let known = crate::misc::book(&doc).is_some_and(|b| !b.links.is_empty());
    if !links.is_empty() && !known {
        crate::misc::book_mut(&mut doc).links = links;
    }
    if known {
        // Our own data says where the files are and how the workbook calls them.
        crate::links::each_in_doc(&mut doc, &mut |e| crate::links::rename_books(e, &|_, b| Some(b.to_string())));
    }
    let settings = cx.descendants().find(|n| n.is_element() && n.tag_name().name() == "spreadsheet").and_then(calc_of);
    if let Some(c) = settings.filter(|_| crate::misc::book(&doc).is_none_or(|b| b.calc.is_none())) {
        crate::misc::book_mut(&mut doc).calc = Some(c);
    }
    if !meta_text.contains("<meta:generator>MyOmniDocs<") {
        crate::links::mark_older(&mut doc, &arrays);
    }
    Ok(Loaded { doc, styles })
}

/// The marker written with a legacy (16-bit) password hash.
const LEGACY_DIGEST: &str = "urn:myomnidocs:legacy-hash";

/// A protection key as a password: the legacy hash we write, or a digest kept as read.
fn key_password(n: Node) -> Password {
    let Some(key) = attr(n, "protection-key").filter(|k| !k.is_empty()) else { return Password::default() };
    let alg = attr(n, "protection-key-digest-algorithm");
    if alg == Some(LEGACY_DIGEST) || (alg.is_none() && key.len() == 4 && key.chars().all(|c| c.is_ascii_hexdigit())) {
        Password { hash: Some(key.to_uppercase()), ..Default::default() }
    } else {
        Password { algorithm: Some(alg.unwrap_or("http://www.w3.org/2000/09/xmldsig#sha1").to_string()), hash_value: Some(key.to_string()), ..Default::default() }
    }
}

/// Protection attributes for a table or the spreadsheet.
fn key_attrs(p: &Password) -> String {
    if let Some(h) = &p.hash {
        format!(" table:protection-key=\"{}\" table:protection-key-digest-algorithm=\"{LEGACY_DIGEST}\"", xml_escape(h))
    } else if let (Some(alg), Some(v)) = (&p.algorithm, &p.hash_value) {
        format!(" table:protection-key=\"{}\" table:protection-key-digest-algorithm=\"{}\"", xml_escape(v), xml_escape(alg))
    } else {
        String::new()
    }
}

/// Whether the outline group at `depth` that starts at `at` is collapsed (its summary line is marked).
fn group_shut(levels: &BTreeMap<u32, u8>, collapsed: &BTreeSet<u32>, summary_after: bool, at: u32, depth: u8) -> bool {
    let mut end = at;
    while levels.get(&(end + 1)).copied().unwrap_or(0) >= depth {
        end += 1;
    }
    if summary_after {
        collapsed.contains(&(end + 1))
    } else {
        at > 0 && collapsed.contains(&(at - 1))
    }
}

/// Opens / closes outline groups so `depth` becomes `level`.
#[allow(clippy::too_many_arguments)]
fn regroup(out: &mut String, tag: &str, depth: &mut u8, level: u8, levels: &BTreeMap<u32, u8>, collapsed: &BTreeSet<u32>, after: bool, at: u32) {
    while *depth > level {
        let _ = write!(out, "</table:{tag}>");
        *depth -= 1;
    }
    while *depth < level {
        *depth += 1;
        let shut = group_shut(levels, collapsed, after, at, *depth);
        let _ = write!(out, "<table:{tag}{}>", if shut { " table:display=\"false\"" } else { "" });
    }
}

// ───────────────────────── writing: format codes → data styles

/// Format-code tokens enough to build data styles.
fn code_sections(code: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut quote = false;
    let mut bracket = false;
    for ch in code.chars() {
        match ch {
            '"' => quote = !quote,
            '[' if !quote => bracket = true,
            ']' if !quote => bracket = false,
            ';' if !quote && !bracket => {
                out.push(String::new());
                continue;
            }
            _ => {}
        }
        out.last_mut().unwrap().push(ch);
    }
    out
}

/// One section → (element name, inner XML, colour).
fn section_style(code: &str) -> (&'static str, String, Option<&'static str>) {
    let mut color = None;
    let mut literal = String::new();
    let mut inner = String::new();
    let chars: Vec<char> = code.chars().collect();
    let flush = |lit: &mut String, inner: &mut String| {
        if !lit.is_empty() {
            let _ = write!(inner, "<number:text>{}</number:text>", xml_escape(lit));
            lit.clear();
        }
    };
    let is_date = {
        let mut q = false;
        let mut b = false;
        let mut found = false;
        for &c in &chars {
            match c {
                '"' => q = !q,
                '[' => b = true,
                ']' => b = false,
                'y' | 'Y' | 'd' | 'D' | 'h' | 'H' | 's' | 'S' | 'm' | 'M' if !q && !b => found = true,
                _ => {}
            }
        }
        // [h] elapsed counts too.
        found || code.to_ascii_lowercase().contains("[h")
    };
    if code.trim().eq_ignore_ascii_case("general") || code.is_empty() {
        return ("number-style", "<number:number number:min-integer-digits=\"1\"/>".into(), None);
    }
    if code.contains('@') && !is_date {
        let mut i = 0;
        while i < chars.len() {
            match chars[i] {
                '"' => {
                    i += 1;
                    while i < chars.len() && chars[i] != '"' {
                        literal.push(chars[i]);
                        i += 1;
                    }
                }
                '@' => {
                    flush(&mut literal, &mut inner);
                    inner.push_str("<number:text-content/>");
                }
                c => literal.push(c),
            }
            i += 1;
        }
        flush(&mut literal, &mut inner);
        return ("text-style", inner, None);
    }
    if is_date {
        let has_h = code.to_ascii_lowercase().contains('h');
        let ampm = code.to_ascii_uppercase().contains("AM/PM");
        let mut i = 0;
        let mut elapsed = false;
        let mut kind_date = false;
        // The last date / time part written was hours.
        let mut after_hours = false;
        while i < chars.len() {
            let c = chars[i];
            let lower = c.to_ascii_lowercase();
            match c {
                '"' => {
                    i += 1;
                    while i < chars.len() && chars[i] != '"' {
                        literal.push(chars[i]);
                        i += 1;
                    }
                    i += 1;
                    continue;
                }
                '\\' => {
                    if let Some(n) = chars.get(i + 1) {
                        literal.push(*n);
                    }
                    i += 2;
                    continue;
                }
                '[' => {
                    let end = chars[i..].iter().position(|&x| x == ']').map(|p| i + p).unwrap_or(chars.len() - 1);
                    let inside: String = chars[i + 1..end].iter().collect::<String>().to_ascii_lowercase();
                    if inside.starts_with('h') {
                        flush(&mut literal, &mut inner);
                        elapsed = true;
                        after_hours = true;
                        inner.push_str(if inside.len() > 1 { "<number:hours number:style=\"long\"/>" } else { "<number:hours/>" });
                    } else if inside.starts_with('m') {
                        flush(&mut literal, &mut inner);
                        elapsed = true;
                        inner.push_str("<number:minutes number:style=\"long\"/>");
                    } else if let Some(cn) = numfmt_color(&inside) {
                        color = Some(cn);
                    }
                    i = end + 1;
                    continue;
                }
                _ if code[chars[..i].iter().map(|c| c.len_utf8()).sum::<usize>()..].to_ascii_uppercase().starts_with("AM/PM") => {
                    flush(&mut literal, &mut inner);
                    inner.push_str("<number:am-pm/>");
                    i += 5;
                    continue;
                }
                _ if matches!(lower, 'y' | 'm' | 'd' | 'h' | 's') => {
                    let mut n = 0;
                    while chars.get(i + n).map(|x| x.to_ascii_lowercase()) == Some(lower) {
                        n += 1;
                    }
                    flush(&mut literal, &mut inner);
                    let long = if n >= 2 { " number:style=\"long\"" } else { "" };
                    match lower {
                        'y' => {
                            kind_date = true;
                            let _ = write!(inner, "<number:year{}/>", if n >= 3 { " number:style=\"long\"" } else { "" });
                        }
                        'd' => {
                            kind_date = true;
                            if n >= 4 {
                                inner.push_str("<number:day-of-week number:style=\"long\"/>");
                            } else if n == 3 {
                                inner.push_str("<number:day-of-week/>");
                            } else {
                                let _ = write!(inner, "<number:day{long}/>");
                            }
                        }
                        'h' => {
                            let _ = write!(inner, "<number:hours{long}/>");
                        }
                        's' => {
                            // Fractional seconds.
                            let mut dec = 0;
                            if chars.get(i + n) == Some(&'.') {
                                while chars.get(i + n + 1 + dec) == Some(&'0') {
                                    dec += 1;
                                }
                            }
                            if dec > 0 {
                                let _ = write!(inner, "<number:seconds{long} number:decimal-places=\"{dec}\"/>");
                                i += 1 + dec;
                            } else {
                                let _ = write!(inner, "<number:seconds{long}/>");
                            }
                        }
                        _ => {
                            // m: minutes next to hours / seconds, else month.
                            let prev_h = after_hours;
                            let next_s = chars[i + n..].iter().find(|x| x.is_ascii_alphabetic()).is_some_and(|x| x.eq_ignore_ascii_case(&'s'));
                            if (prev_h || next_s) && n <= 2 {
                                let _ = write!(inner, "<number:minutes{long}/>");
                            } else {
                                kind_date = true;
                                match n {
                                    1 => inner.push_str("<number:month/>"),
                                    2 => inner.push_str("<number:month number:style=\"long\"/>"),
                                    3 => inner.push_str("<number:month number:textual=\"true\"/>"),
                                    _ => inner.push_str("<number:month number:style=\"long\" number:textual=\"true\"/>"),
                                }
                            }
                        }
                    }
                    after_hours = lower == 'h';
                    i += n;
                    continue;
                }
                _ => literal.push(c),
            }
            i += 1;
        }
        flush(&mut literal, &mut inner);
        let _ = (has_h, ampm);
        if elapsed && !kind_date {
            return ("time-style-elapsed", inner, color);
        }
        return (if kind_date { "date-style" } else { "time-style" }, inner, color);
    }
    // Numbers.
    let mut digits_int = 0usize;
    let mut zeros_int = 0usize;
    let mut decimals = 0usize;
    let mut min_decimals = 0usize;
    let mut grouping = false;
    let mut in_frac = false;
    let mut percent = false;
    let mut exp_digits: Option<usize> = None;
    let mut fraction: Option<(usize, String)> = None;
    let mut seen_digit = false;
    let mut number_done = false;
    let mut trailing_commas = 0usize;
    let mut before = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        match c {
            '"' => {
                i += 1;
                while i < chars.len() && chars[i] != '"' {
                    literal.push(chars[i]);
                    i += 1;
                }
            }
            '\\' => {
                if let Some(n) = chars.get(i + 1) {
                    literal.push(*n);
                }
                i += 1;
            }
            '_' | '*' => i += 1,
            '[' => {
                let end = chars[i..].iter().position(|&x| x == ']').map(|p| i + p).unwrap_or(chars.len() - 1);
                let inside: String = chars[i + 1..end].iter().collect();
                if let Some(cn) = numfmt_color(&inside.to_ascii_lowercase()) {
                    color = Some(cn);
                } else if let Some(rest) = inside.strip_prefix('$') {
                    literal.push_str(rest.split('-').next().unwrap_or(""));
                }
                i = end;
            }
            '0' | '#' | '?' if !number_done => {
                if !seen_digit {
                    before = std::mem::take(&mut literal);
                }
                seen_digit = true;
                trailing_commas = 0;
                if let Some(e) = exp_digits.as_mut() {
                    *e += 1;
                } else if let Some((_, den)) = fraction.as_mut() {
                    den.push(c);
                } else if in_frac {
                    decimals += 1;
                    if c == '0' {
                        min_decimals = decimals;
                    }
                } else {
                    digits_int += 1;
                    if c == '0' {
                        zeros_int += 1;
                    }
                }
            }
            '.' if seen_digit && !in_frac && !number_done => in_frac = true,
            '.' if !seen_digit && chars.get(i + 1).is_some_and(|x| matches!(x, '0' | '#')) => {
                before = std::mem::take(&mut literal);
                seen_digit = true;
                in_frac = true;
            }
            ',' if seen_digit && !number_done => {
                if in_frac {
                    // ignored
                } else {
                    trailing_commas += 1;
                    if chars.get(i + 1).is_some_and(|x| matches!(x, '0' | '#' | '?')) {
                        grouping = true;
                        trailing_commas = 0;
                    }
                }
            }
            'E' | 'e' if seen_digit && matches!(chars.get(i + 1), Some('+') | Some('-')) => {
                exp_digits = Some(0);
                i += 1;
            }
            '/' if seen_digit && fraction.is_none() => {
                fraction = Some((digits_int, String::new()));
            }
            '%' => {
                percent = true;
                if seen_digit {
                    number_done = true;
                }
                literal.push('%');
            }
            ' ' if seen_digit && fraction.is_none() && chars[i + 1..].contains(&'/') => {}
            c => {
                if seen_digit && !number_done {
                    number_done = true;
                }
                literal.push(c);
            }
        }
        i += 1;
    }
    let mut out = String::new();
    if !before.is_empty() {
        let sym = before.trim();
        if before.contains('$') || before.contains('₩') || before.contains('€') || before.contains('£') || before.contains('¥') {
            let _ = write!(out, "<number:currency-symbol>{}</number:currency-symbol>", xml_escape(sym));
            if before.ends_with(' ') {
                out.push_str("<number:text> </number:text>");
            }
        } else {
            let _ = write!(out, "<number:text>{}</number:text>", xml_escape(&before));
        }
    }
    let is_currency = out.contains("currency-symbol");
    let group = if grouping { " number:grouping=\"true\"" } else { "" };
    let factor = if trailing_commas > 0 { format!(" number:display-factor=\"{}\"", 1000f64.powi(trailing_commas as i32)) } else { String::new() };
    if let Some((whole, den)) = fraction {
        let num_digits = digits_int - whole;
        let den_attr = if den.chars().all(|c| c.is_ascii_digit()) && !den.is_empty() {
            format!(" number:denominator-value=\"{den}\"")
        } else {
            format!(" number:min-denominator-digits=\"{}\"", den.len().max(1))
        };
        let _ = write!(
            out,
            "<number:fraction number:min-integer-digits=\"{}\" number:min-numerator-digits=\"{}\"{den_attr}/>",
            whole.min(1),
            num_digits.max(1)
        );
    } else if let Some(e) = exp_digits {
        let _ = write!(
            out,
            "<number:scientific-number number:decimal-places=\"{decimals}\" number:min-decimal-places=\"{min_decimals}\" number:min-integer-digits=\"{}\" number:min-exponent-digits=\"{}\"/>",
            zeros_int.max(1),
            e.max(1)
        );
    } else if seen_digit {
        let _ = write!(
            out,
            "<number:number number:decimal-places=\"{decimals}\" number:min-decimal-places=\"{min_decimals}\" number:min-integer-digits=\"{zeros_int}\"{group}{factor}/>"
        );
    }
    let lit = literal.trim_end_matches('%').to_string();
    if percent {
        if !lit.is_empty() {
            let _ = write!(out, "<number:text>{}</number:text>", xml_escape(&lit));
        }
        out.push_str("<number:text>%</number:text>");
        return ("percentage-style", out, color);
    }
    if !literal.is_empty() {
        let _ = write!(out, "<number:text>{}</number:text>", xml_escape(&literal));
    }
    (if is_currency { "currency-style" } else { "number-style" }, out, color)
}

fn numfmt_color(name: &str) -> Option<&'static str> {
    Some(match name {
        "red" => "#ff0000",
        "blue" => "#0000ff",
        "green" => "#00ff00",
        "yellow" => "#ffff00",
        "black" => "#000000",
        "white" => "#ffffff",
        "magenta" => "#ff00ff",
        "cyan" => "#00ffff",
        _ => return None,
    })
}

/// Data style XML for a format code under `name` (helper styles get suffixes).
fn data_style_xml(name: &str, code: &str) -> String {
    let secs: Vec<String> = code_sections(code).into_iter().collect();
    let mut out = String::new();
    let element = |nm: &str, sec: &str, maps: &str| -> String {
        let (kind, inner, color) = section_style(sec);
        let (tag, extra) = match kind {
            "time-style-elapsed" => ("time-style", " number:truncate-on-overflow=\"false\""),
            k => (k, ""),
        };
        let color_xml = color.map(|c| format!("<style:text-properties fo:color=\"{c}\"/>")).unwrap_or_default();
        format!("<number:{tag} style:name=\"{nm}\"{extra}>{color_xml}{inner}{maps}</number:{tag}>")
    };
    match secs.len() {
        0 | 1 => out.push_str(&element(name, code, "")),
        _ => {
            let pos = format!("{name}P0");
            out.push_str(&element(&pos, &secs[0], ""));
            let mut maps = format!("<style:map style:condition=\"value()&gt;=0\" style:apply-style-name=\"{pos}\"/>");
            let main_sec = if secs.len() >= 3 && !secs[2].is_empty() {
                let neg = format!("{name}P1");
                out.push_str(&element(&neg, &secs[1], ""));
                maps = format!(
                    "<style:map style:condition=\"value()&gt;0\" style:apply-style-name=\"{pos}\"/><style:map style:condition=\"value()&lt;0\" style:apply-style-name=\"{neg}\"/>"
                );
                secs[2].clone()
            } else {
                // A negative section shown without its own minus sign.
                let s = secs[1].clone();
                if s.contains('-') || s.contains('(') {
                    s
                } else {
                    format!("-{s}")
                }
            };
            out.push_str(&element(name, &main_sec, &maps));
        }
    }
    out
}

/// The attributes of a style:text-properties.
fn text_props_xml(s: &Style) -> String {
    let mut tp = String::new();
    if s.bold == Some(true) {
        tp.push_str(" fo:font-weight=\"bold\" style:font-weight-asian=\"bold\" style:font-weight-complex=\"bold\"");
    }
    if s.italic == Some(true) {
        tp.push_str(" fo:font-style=\"italic\" style:font-style-asian=\"italic\"");
    }
    if s.underline == Some(true) {
        if s.underline_kind.as_deref().is_some_and(|k| k.starts_with("double")) {
            tp.push_str(" style:text-underline-type=\"double\"");
        }
        tp.push_str(" style:text-underline-style=\"solid\" style:text-underline-width=\"auto\" style:text-underline-color=\"font-color\"");
    }
    if s.strike == Some(true) {
        tp.push_str(" style:text-line-through-style=\"solid\"");
    }
    if let Some(c) = &s.color {
        let _ = write!(tp, " fo:color=\"{}\"", xml_escape(c));
    }
    if let Some(z) = s.size {
        let _ = write!(tp, " fo:font-size=\"{z}pt\" style:font-size-asian=\"{z}pt\"");
    }
    if let Some(f) = &s.font {
        let _ = write!(tp, " fo:font-family=\"{}\" style:font-family-asian=\"{}\"", xml_escape(f), xml_escape(f));
    }
    match s.vert.as_deref() {
        Some("super") => tp.push_str(" style:text-position=\"super 58%\""),
        Some("sub") => tp.push_str(" style:text-position=\"sub 58%\""),
        _ => {}
    }
    tp
}

fn cell_style_xml(name: &str, s: &Style, data_style: Option<&str>) -> String {
    let mut out = format!("<style:style style:name=\"{name}\" style:family=\"table-cell\" style:parent-style-name=\"Default\"");
    if let Some(ds) = data_style {
        let _ = write!(out, " style:data-style-name=\"{ds}\"");
    }
    if let Some(look) = crate::looks::beyond_ods(s) {
        let _ = write!(out, " omni:look=\"{}\"", xml_escape(&look));
    }
    out.push('>');
    let mut cp = String::new();
    if s.shrink == Some(true) {
        cp.push_str(" style:shrink-to-fit=\"true\"");
    }
    if s.h_align.as_deref() == Some("fill") {
        cp.push_str(" style:repeat-content=\"true\"");
    }
    if let Some(f) = &s.fill {
        let _ = write!(cp, " fo:background-color=\"{}\"", xml_escape(f));
    }
    if s.wrap == Some(true) {
        cp.push_str(" fo:wrap-option=\"wrap\"");
    }
    if let Some(v) = &s.v_align {
        let v = match v.as_str() {
            "justify" | "distributed" => "top",
            v => v,
        };
        let _ = write!(cp, " style:vertical-align=\"{v}\"");
    }
    if s.rotate.is_some_and(|r| r >= 255.0) {
        cp.push_str(" style:direction=\"ttb\"");
    } else if let Some(r) = s.rotate {
        let _ = write!(cp, " style:rotation-angle=\"{}\"", r);
    }
    if let Some(b) = &s.border {
        for (key, side) in [
            ("fo:border-top", &b.top),
            ("fo:border-right", &b.right),
            ("fo:border-bottom", &b.bottom),
            ("fo:border-left", &b.left),
            ("style:diagonal-tl-br", &b.diag_down),
            ("style:diagonal-bl-tr", &b.diag_up),
        ] {
            if let Some(side) = side {
                let _ = write!(cp, " {key}=\"{}\"", xml_escape(&border_to(side)));
            }
        }
    }
    match (s.locked == Some(false), s.hidden == Some(true)) {
        (true, false) => cp.push_str(" style:cell-protect=\"none\""),
        (true, true) => cp.push_str(" style:cell-protect=\"formula-hidden\""),
        (false, true) => cp.push_str(" style:cell-protect=\"hidden-and-protected\""),
        _ => {}
    }
    if !cp.is_empty() {
        let _ = write!(out, "<style:table-cell-properties{cp}/>");
    }
    let mut pp = String::new();
    if let Some(a) = &s.h_align {
        let v = match a.as_str() {
            "center" | "centerAcross" => "center",
            "right" => "end",
            "justify" | "distributed" => "justify",
            _ => "start",
        };
        let _ = write!(pp, " fo:text-align=\"{v}\"");
    }
    if let Some(i) = s.indent {
        let _ = write!(pp, " fo:margin-left=\"{}\"", px_to_in(i * 9.0));
    }
    match s.read_order.as_deref() {
        Some("rtl") => pp.push_str(" style:writing-mode=\"rl-tb\""),
        Some("ltr") => pp.push_str(" style:writing-mode=\"lr-tb\""),
        _ => {}
    }
    if !pp.is_empty() {
        let _ = write!(out, "<style:paragraph-properties{pp}/>");
    }
    let tp = text_props_xml(s);
    if !tp.is_empty() {
        let _ = write!(out, "<style:text-properties{tp}/>");
    }
    out.push_str("</style:style>");
    out
}

const NS: &str = concat!(
    " xmlns:office=\"urn:oasis:names:tc:opendocument:xmlns:office:1.0\"",
    " xmlns:style=\"urn:oasis:names:tc:opendocument:xmlns:style:1.0\"",
    " xmlns:text=\"urn:oasis:names:tc:opendocument:xmlns:text:1.0\"",
    " xmlns:table=\"urn:oasis:names:tc:opendocument:xmlns:table:1.0\"",
    " xmlns:fo=\"urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0\"",
    " xmlns:xlink=\"http://www.w3.org/1999/xlink\"",
    " xmlns:dc=\"http://purl.org/dc/elements/1.1/\"",
    " xmlns:meta=\"urn:oasis:names:tc:opendocument:xmlns:meta:1.0\"",
    " xmlns:number=\"urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0\"",
    " xmlns:svg=\"urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0\"",
    " xmlns:draw=\"urn:oasis:names:tc:opendocument:xmlns:drawing:1.0\"",
    " xmlns:presentation=\"urn:oasis:names:tc:opendocument:xmlns:presentation:1.0\"",
    " xmlns:of=\"urn:oasis:names:tc:opendocument:xmlns:of:1.2\"",
    " xmlns:config=\"urn:oasis:names:tc:opendocument:xmlns:config:1.0\"",
    " xmlns:loext=\"urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0\"",
    " xmlns:calcext=\"urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0\"",
    " xmlns:tableooo=\"http://openoffice.org/2009/table\"",
    " xmlns:omni=\"urn:myomnidocs:xmlns:spreadsheet:1.0\"",
    " office:version=\"1.3\""
);

fn iso_date(serial: f64) -> String {
    let (y, m, d) = dates::ymd(serial);
    if serial.fract() == 0.0 {
        format!("{y:04}-{m:02}-{d:02}")
    } else {
        let (h, mi, s, ms) = dates::hms(serial);
        if ms != 0 {
            format!("{y:04}-{m:02}-{d:02}T{h:02}:{mi:02}:{s:02}.{ms:03}")
        } else {
            format!("{y:04}-{m:02}-{d:02}T{h:02}:{mi:02}:{s:02}")
        }
    }
}

fn duration(v: f64) -> String {
    let neg = v < 0.0;
    let total_ms = (v.abs() * 86_400_000.0).round() as i64;
    let h = total_ms / 3_600_000;
    let m = total_ms / 60_000 % 60;
    let s = total_ms / 1000 % 60;
    let ms = total_ms % 1000;
    let sec = if ms != 0 { format!("{s:02}.{ms:03}") } else { format!("{s:02}") };
    format!("{}PT{h:02}H{m:02}M{sec}S", if neg { "-" } else { "" })
}

/// Only the date / time parts of a code (no y, m, d → time).
fn is_time_only(code: &str) -> bool {
    let l = code.to_ascii_lowercase();
    let mut q = false;
    let mut has_date = false;
    for c in l.chars() {
        match c {
            '"' => q = !q,
            'y' | 'd' if !q => has_date = true,
            _ => {}
        }
    }
    // "m" alone is a month only without hours.
    !has_date && (l.contains('h') || l.contains('s'))
}

fn note_xml(n: &Note) -> String {
    let mut out = String::from("<office:annotation>");
    if !n.author.is_empty() {
        let _ = write!(out, "<dc:creator>{}</dc:creator>", xml_escape(&n.author));
    }
    for line in n.text.split('\n') {
        let _ = write!(out, "<text:p>{}</text:p>", xml_escape(line));
    }
    out.push_str("</office:annotation>");
    out
}

/// Escaped text with runs of spaces kept (text:s).
fn text_xml(s: &str) -> String {
    let mut out = String::new();
    let mut spaces = 0usize;
    let flush = |out: &mut String, spaces: &mut usize| {
        if *spaces > 0 {
            out.push(' ');
            if *spaces > 1 {
                let _ = write!(out, "<text:s text:c=\"{}\"/>", *spaces - 1);
            }
            *spaces = 0;
        }
    };
    for (i, ch) in s.chars().enumerate() {
        if ch == ' ' {
            if i == 0 {
                out.push_str("<text:s/>");
                continue;
            }
            spaces += 1;
            continue;
        }
        flush(&mut out, &mut spaces);
        match ch {
            '\t' => out.push_str("<text:tab/>"),
            c => out.push_str(&xml_escape(&c.to_string())),
        }
    }
    if spaces > 0 {
        let _ = write!(out, "<text:s text:c=\"{spaces}\"/>");
    }
    out
}

pub(crate) const OMNI_NS: &str = "urn:myomnidocs:xmlns:spreadsheet:1.0";

pub fn write(wb: &Workbook) -> Result<Vec<u8>, String> {
    let links = crate::links::all(&wb.doc);
    targets(&links);
    // Threaded comments get an ordinary annotation for other programs.
    let noted = super::ods_extras::with_thread_notes(wb).map(|sheets| Doc { sheets, ..wb.doc.clone() });
    let doc = noted.as_ref().unwrap_or(&wb.doc);
    // Styles in use.
    let mut used: Vec<u32> = Vec::new();
    {
        let mut seen = std::collections::HashSet::new();
        for s in &doc.sheets {
            for style in s.cells.values().map(|c| c.style).chain(s.col_styles.values().copied()).chain(s.row_styles.values().copied()) {
                if style != 0 && seen.insert(style) {
                    used.push(style);
                }
            }
        }
        used.sort_unstable();
    }
    let mut auto = String::new();
    let mut ds_for_fmt: HashMap<String, String> = HashMap::new();
    for &i in &used {
        let st = wb.styles.get(i);
        let ds = match st.num_fmt.as_deref() {
            Some(code) if code != "General" => {
                let n = ds_for_fmt.len();
                let name = ds_for_fmt.entry(code.to_string()).or_insert_with(|| format!("N{}", n + 100)).clone();
                if ds_for_fmt.len() > n {
                    auto.push_str(&data_style_xml(&name, code));
                }
                Some(name)
            }
            _ => None,
        };
        auto.push_str(&crate::misc::ods::with_parent(cell_style_xml(&format!("ce{i}"), st, ds.as_deref()), st));
    }
    // Column / row / table styles.
    let mut col_names: HashMap<u64, String> = HashMap::new();
    let mut span_names: HashMap<String, String> = HashMap::new();
    let mut row_names: HashMap<u64, String> = HashMap::new();
    let mut tables = String::new();
    // The looks conditional formats give, as named styles.
    let mut rule_styles: Vec<(String, Style)> = Vec::new();
    let mut chart_objects: Vec<(String, String)> = Vec::new();
    // Objects of shapes are numbered after the charts'.
    let mut drawing = slidecore::odp::DrawingWriter::new(doc.sheets.iter().map(|s| s.charts.len()).sum());
    let drawing_theme = super::ods_shapes::theme(wb);
    // Table names in use (scenario tables need names of their own).
    let mut taken: std::collections::HashSet<String> = doc.sheets.iter().map(|s| s.name.to_lowercase()).collect();
    let (mut page_layouts, mut masters) = (String::new(), String::new());
    for (si, s) in doc.sheets.iter().enumerate() {
        let tname = format!("ta{si}");
        let master = if s.page.is_default() {
            "Default".to_string()
        } else {
            let (l, m) = crate::pagefiles::ods_page_style(si, s);
            page_layouts.push_str(&l);
            masters.push_str(&m);
            format!("Mp{si}")
        };
        let _ = write!(
            auto,
            "<style:style style:name=\"{tname}\" style:family=\"table\" style:master-page-name=\"{master}\"><style:table-properties table:display=\"{}\"{}/></style:style>",
            !s.hidden,
            s.color.as_ref().map(|c| format!(" table:tab-color=\"{0}\"", xml_escape(c))).unwrap_or_default() + if s.misc.view.rtl { " style:writing-mode=\"rl-tb\"" } else { "" }
        );
        let (rows, cols) = s.extent();
        let last = |m: Option<&u32>| m.map_or(0, |r| r + 1);
        let placed = super::ods_shapes::place(wb, si, s, &mut drawing, &drawing_theme, s.charts.len());
        let rows = rows
            .max(placed.extent().0)
            .max(last(s.row_heights.keys().next_back()))
            .max(last(s.hidden_rows.iter().next_back()))
            .max(last(s.row_levels.keys().next_back()))
            .max(last(s.row_styles.keys().next_back()))
            .max(last(s.collapsed_rows.iter().next_back()))
            .max(last(s.page.row_breaks.iter().next_back()))
            .max(s.validation.iter().map(|v| v.range.r2 + 1).max().unwrap_or(0))
            .max(1);
        let cols = cols
            .max(placed.extent().1)
            .max(last(s.col_widths.keys().next_back()))
            .max(last(s.hidden_cols.iter().next_back()))
            .max(last(s.col_levels.keys().next_back()))
            .max(last(s.collapsed_cols.iter().next_back()))
            .max(last(s.page.col_breaks.iter().next_back()))
            .max(s.validation.iter().map(|v| v.range.c2 + 1).max().unwrap_or(0))
            .max(1);
        let protect = s.protection.as_ref().map(|p| format!(" table:protected=\"true\"{}", key_attrs(&p.password))).unwrap_or_default();
        let print_ranges = crate::pagefiles::ods_print_ranges(s).map(|r| format!(" table:print-ranges=\"{}\"", xml_escape(&r))).unwrap_or_default();
        let extra = super::ods_extras::extras_json(s).map(|j| format!(" omni:extra=\"{}\"", xml_escape(&j))).unwrap_or_default();
        let _ = write!(tables, "<table:table table:name=\"{}\" table:style-name=\"{tname}\"{protect}{print_ranges}{extra}>", xml_escape(&s.name));
        if let Some(p) = &s.protection {
            tables.push_str(&super::ods_features::protection_xml(p));
        }
        tables.push_str(&super::ods_charts::shapes_xml(wb, si, &mut chart_objects, &placed.table));
        let mut col_style = |w: f64, brk: bool, auto: &mut String| -> String {
            let key = (w * 100.0).round() as u64 * 2 + u64::from(brk);
            let n = col_names.len();
            col_names
                .entry(key)
                .or_insert_with(|| {
                    let name = format!("co{n}");
                    let _ = write!(
                        auto,
                        "<style:style style:name=\"{name}\" style:family=\"table-column\"><style:table-column-properties fo:break-before=\"{}\" style:column-width=\"{}\"/></style:style>",
                        if brk { "page" } else { "auto" },
                        px_to_in(w)
                    );
                    name
                })
                .clone()
        };
        // Columns, merged into runs.
        let mut c = 0;
        let mut depth = 0u8;
        let col_level = |c: u32| s.col_levels.get(&c).copied().unwrap_or(0);
        let styled = last(s.col_styles.keys().next_back());
        while c < cols.max(styled) {
            let w = s.col_width(c);
            let look = s.col_styles.get(&c);
            let hidden = s.hidden_cols.contains(&c);
            let level = col_level(c);
            let mut n = 1;
            let brk = s.page.col_breaks.contains(&c);
            while c + n < cols.max(styled) && s.col_styles.get(&(c + n)) == look && s.col_width(c + n) == w && s.hidden_cols.contains(&(c + n)) == hidden && col_level(c + n) == level && !s.page.col_breaks.contains(&(c + n)) {
                n += 1;
            }
            regroup(&mut tables, "table-column-group", &mut depth, level, &s.col_levels, &s.collapsed_cols, s.summary_right, c);
            let name = col_style(w, brk, &mut auto);
            let _ = write!(
                tables,
                "<table:table-column table:style-name=\"{name}\"{}{} table:default-cell-style-name=\"{}\"/>",
                if n > 1 { format!(" table:number-columns-repeated=\"{n}\"") } else { String::new() },
                if hidden { " table:visibility=\"collapse\"" } else { "" },
                look.filter(|s| **s != 0).map_or("Default".to_string(), |s| format!("ce{s}"))
            );
            c += n;
        }
        regroup(&mut tables, "table-column-group", &mut depth, 0, &s.col_levels, &s.collapsed_cols, s.summary_right, c);
        let covered: std::collections::HashSet<(u32, u32)> = s
            .merges
            .iter()
            .flat_map(|m| (m.r1..=m.r2).flat_map(move |r| (m.c1..=m.c2).map(move |c| (r, c))).filter(move |&(r, c)| (r, c) != (m.r1, m.c1)))
            .collect();
        // Rows with nothing of their own are written together.
        let mut busy: std::collections::BTreeSet<u32> = s.cells.iter().filter(|(k, x)| !s.is_idle(k.0, k.1, x)).map(|(k, _)| k.0).collect();
        busy.extend(placed.cells.keys().map(|k| k.0));
        busy.extend(covered.iter().map(|k| k.0));
        busy.extend(s.merges.iter().map(|m| m.r1));
        busy.extend(s.row_heights.keys());
        busy.extend(s.row_levels.keys());
        busy.extend(s.row_styles.keys());
        busy.extend(&s.hidden_rows);
        busy.extend(&s.filtered_rows);
        busy.extend(&s.collapsed_rows);
        busy.extend(&s.page.row_breaks);
        // Where a data validation rule begins or ends, other rows begin.
        let turns: std::collections::BTreeSet<u32> = s.validation.iter().flat_map(|v| [v.range.r1, v.range.r2 + 1]).collect();
        let mut next_row = 0;
        while next_row < rows {
            let r = next_row;
            let same = if busy.contains(&r) { 1 } else { busy.range(r..).next().copied().unwrap_or(rows).min(turns.range(r + 1..).next().copied().unwrap_or(rows)).min(rows) - r };
            next_row += same;
            let checks: Vec<(usize, u32, u32)> = s.validation.iter().enumerate().filter(|(_, v)| v.range.r1 <= r && r <= v.range.r2).map(|(i, v)| (i, v.range.c1, v.range.c2)).collect();
            let check_at = |c: u32| checks.iter().find(|x| x.1 <= c && c <= x.2).map(|x| x.0);
            regroup(&mut tables, "table-row-group", &mut depth, s.row_levels.get(&r).copied().unwrap_or(0), &s.row_levels, &s.collapsed_rows, s.summary_below, r);
            let h = s.row_height(r);
            let brk = s.page.row_breaks.contains(&r);
            let key = (h * 100.0).round() as u64 * 4 + u64::from(brk) * 2 + u64::from(!s.row_heights.contains_key(&r));
            let n = row_names.len();
            let rname = row_names
                .entry(key)
                .or_insert_with(|| {
                    let name = format!("ro{n}");
                    let _ = write!(
                        auto,
                        "<style:style style:name=\"{name}\" style:family=\"table-row\"><style:table-row-properties style:row-height=\"{}\" fo:break-before=\"{}\" style:use-optimal-row-height=\"{}\"/></style:style>",
                        px_to_in(h),
                        if brk { "page" } else { "auto" },
                        !s.row_heights.contains_key(&r)
                    );
                    name
                })
                .clone();
            let _ = write!(
                tables,
                "<table:table-row table:style-name=\"{rname}\"{}{}{}>",
                s.row_styles.get(&r).map_or(String::new(), |x| format!(" table:default-cell-style-name=\"{}\"", if *x == 0 { "Default".to_string() } else { format!("ce{x}") })),
                if same > 1 { format!(" table:number-rows-repeated=\"{same}\"") } else { String::new() },
                if s.filtered_rows.contains(&r) {
                    " table:visibility=\"filter\""
                } else if s.hidden_rows.contains(&r) {
                    " table:visibility=\"collapse\""
                } else {
                    ""
                }
            );
            let mut c = 0;
            let mut empty_run = 0u32;
            let mut empty_check: Option<usize> = None;
            let flush_empty = |tables: &mut String, run: &mut u32, check: Option<usize>| {
                if *run > 0 {
                    let rule = super::ods_rules::check_attr(si, check);
                    if *run > 1 {
                        let _ = write!(tables, "<table:table-cell{rule} table:number-columns-repeated=\"{run}\"/>");
                    } else {
                        let _ = write!(tables, "<table:table-cell{rule}/>");
                    }
                    *run = 0;
                }
            };
            while c < cols {
                if covered.contains(&(r, c)) {
                    flush_empty(&mut tables, &mut empty_run, empty_check);
                    match placed.cells.get(&(r, c)) {
                        Some(x) => {
                            let _ = write!(tables, "<table:covered-table-cell>{x}</table:covered-table-cell>");
                        }
                        None => tables.push_str("<table:covered-table-cell/>"),
                    }
                    c += 1;
                    continue;
                }
                let merge = s.merges.iter().find(|m| m.r1 == r && m.c1 == c);
                let check = check_at(c);
                let rule = super::ods_rules::check_attr(si, check);
                let over = placed.cells.get(&(r, c)).map(String::as_str).unwrap_or("");
                let Some(cell) = s.get(r, c).filter(|x| !s.is_idle(r, c, x)) else {
                    if let Some(m) = merge {
                        flush_empty(&mut tables, &mut empty_run, empty_check);
                        let _ = write!(
                            tables,
                            "<table:table-cell{rule} table:number-columns-spanned=\"{}\" table:number-rows-spanned=\"{}\">{over}</table:table-cell>",
                            m.cols(),
                            m.rows()
                        );
                    } else if !over.is_empty() {
                        flush_empty(&mut tables, &mut empty_run, empty_check);
                        let _ = write!(tables, "<table:table-cell{rule}>{over}</table:table-cell>");
                    } else {
                        if check != empty_check {
                            flush_empty(&mut tables, &mut empty_run, empty_check);
                            empty_check = check;
                        }
                        empty_run += 1;
                    }
                    c += 1;
                    continue;
                };
                flush_empty(&mut tables, &mut empty_run, empty_check);
                let mut a = rule;
                if cell.style != 0 {
                    let _ = write!(a, " table:style-name=\"ce{}\"", cell.style);
                } else if s.base_style(r, c) != 0 {
                    a.push_str(" table:style-name=\"Default\"");
                }
                if let Some(m) = merge {
                    let _ = write!(a, " table:number-columns-spanned=\"{}\" table:number-rows-spanned=\"{}\"", m.cols(), m.rows());
                }
                if let Some(f) = &cell.formula {
                    let _ = write!(a, " table:formula=\"{}\"", xml_escape(&to_openformula(f)));
                    let size = match cell.spill_size {
                        Some((h, w)) if h * w > 1 && !matches!(cell.value, Value::Err(ErrKind::Spill)) => Some((h, w)),
                        _ => crate::formula::legacy::needs_array(f, &|n| crate::links::many_cells(doc, si, n)).then_some((1, 1)),
                    };
                    if let Some((h, w)) = size {
                        let _ = write!(a, " table:number-matrix-columns-spanned=\"{w}\" table:number-matrix-rows-spanned=\"{h}\"");
                    }
                }
                let fmt = wb.styles.num_fmt(cell.style);
                match &cell.value {
                    Value::Num(n) => {
                        if numfmt::is_date_format(fmt) {
                            if is_time_only(fmt) {
                                let _ = write!(a, " office:value-type=\"time\" office:time-value=\"{}\"", duration(*n));
                            } else {
                                let _ = write!(a, " office:value-type=\"date\" office:date-value=\"{}\"", iso_date(*n));
                            }
                        } else if fmt.contains('%') && !fmt.contains('"') {
                            let _ = write!(a, " office:value-type=\"percentage\" office:value=\"{n}\"");
                        } else {
                            let _ = write!(a, " office:value-type=\"float\" office:value=\"{n}\"");
                        }
                    }
                    Value::Bool(b) => {
                        let _ = write!(a, " office:value-type=\"boolean\" office:boolean-value=\"{b}\"");
                    }
                    Value::Str(_) => a.push_str(" office:value-type=\"string\""),
                    Value::Err(e) if cell.formula.is_some() => {
                        let _ = write!(a, " office:value-type=\"string\" office:string-value=\"{}\"", e.text());
                    }
                    _ => {}
                }
                let _ = write!(tables, "<table:table-cell{a}>");
                if let Some(n) = &cell.note {
                    tables.push_str(&note_xml(n));
                }
                tables.push_str(over);
                if let Some(p) = cell.formula.is_none().then(|| super::ods_shapes::cell_picture(s, &cell.value, r, c, merge, &mut drawing)).flatten() {
                    tables.push_str(&p);
                }
                let display = match &cell.value {
                    Value::Str(s) => crate::value::display_text(s).into_owned(),
                    _ => wb.display(si, r, c),
                };
                if let Some(parts) = crate::looks::pieces(cell, &wb.styles) {
                    let mut line = String::new();
                    for (t, look) in &parts {
                        let base = wb.styles.get(cell.style);
                        let name = {
                            let mut look = look.clone();
                            // What the cell has and the part has not has to be said.
                            let off = crate::looks::part(base, &look);
                            if off.font.is_some() || look.font.is_none() && base.font.is_none() {
                                look.font = look.font.clone().or(off.font.clone());
                            }
                            let mut tp = text_props_xml(&look);
                            for (gone, say) in [
                                (off.bold == Some(false), " fo:font-weight=\"normal\" style:font-weight-asian=\"normal\""),
                                (off.italic == Some(false), " fo:font-style=\"normal\" style:font-style-asian=\"normal\""),
                                (off.underline == Some(false), " style:text-underline-style=\"none\""),
                                (off.strike == Some(false), " style:text-line-through-style=\"none\""),
                                (off.vert.as_deref() == Some("none"), " style:text-position=\"0% 100%\""),
                            ] {
                                if gone {
                                    tp.push_str(say);
                                }
                            }
                            let n = span_names.len();
                            span_names
                                .entry(tp.clone())
                                .or_insert_with(|| {
                                    let name = format!("rt{n}");
                                    let _ = write!(auto, "<style:style style:name=\"{name}\" style:family=\"text\"><style:text-properties{tp}/></style:style>");
                                    name
                                })
                                .clone()
                        };
                        for (i, piece) in t.split('\n').enumerate() {
                            if i > 0 {
                                let _ = write!(tables, "<text:p>{line}</text:p>");
                                line.clear();
                            }
                            if !piece.is_empty() {
                                let _ = write!(line, "<text:span text:style-name=\"{name}\">{}</text:span>", text_xml(piece));
                            }
                        }
                    }
                    let _ = write!(tables, "<text:p>{line}</text:p>");
                } else if !display.is_empty() || cell.link.is_some() {
                    for line in display.split('\n') {
                        match &cell.link {
                            Some(url) => {
                                let _ = write!(
                                    tables,
                                    "<text:p><text:a xlink:href=\"{}\" xlink:type=\"simple\">{}</text:a></text:p>",
                                    xml_escape(url),
                                    text_xml(line)
                                );
                            }
                            None => {
                                let _ = write!(tables, "<text:p>{}</text:p>", text_xml(line));
                            }
                        }
                    }
                }
                tables.push_str("</table:table-cell>");
                c += 1;
            }
            if empty_check.is_some() {
                flush_empty(&mut tables, &mut empty_run, empty_check);
            }
            tables.push_str("</table:table-row>");
        }
        regroup(&mut tables, "table-row-group", &mut depth, 0, &s.row_levels, &s.collapsed_rows, s.summary_below, rows);
        tables.push_str(&names_mark(si));
        let (rules, looks) = super::ods_rules::conditional_xml(s, si);
        tables.push_str(&rules);
        tables.push_str(&super::ods_spark::sparklines_xml(s));
        rule_styles.extend(looks);
        tables.push_str("</table:table>");
        for sc in &s.scenarios {
            tables.push_str(&super::ods_features::scenario_table(s, sc, &mut taken));
        }
    }
    if doc.sheets.iter().any(|s| !s.scenarios.is_empty()) {
        auto.push_str(&super::ods_features::scenario_style_xml());
    }
    let drawing = drawing.finish();
    auto.push_str(&drawing.auto);
    let pivots = super::ods_pivot::pivots_xml(doc);
    let dbranges = super::ods_tables::database_ranges_xml(&doc.sheets);
    // Defined names.
    let mut named = String::new();
    let mut own_names = vec![String::new(); doc.sheets.len()];
    for n in &doc.names {
        let Some(e) = &n.expr else { continue };
        let home = n.scope.as_deref().and_then(|s| doc.sheet_index(s));
        let base = &doc.sheets[home.unwrap_or(0)].name;
        let named = match home {
            Some(i) => &mut own_names[i],
            None => &mut named,
        };
        let comment = if n.comment.is_empty() { String::new() } else { format!(" omni:comment=\"{}\"", xml_escape(&n.comment)) };
        if let Expr::Ref(r) = &**e {
            let mut inner = String::new();
            of_ref(r, &mut inner);
            let inner = inner.trim_start_matches('[').trim_end_matches(']').to_string();
            // A named range needs its sheet.
            let addr = if r.sheet.is_some() { inner } else { format!("${}{}", quote_sheet(base), inner) };
            let _ = write!(
                named,
                "<table:named-range table:name=\"{}\" table:base-cell-address=\"{}\" table:cell-range-address=\"{}\"{comment}/>",
                xml_escape(&n.name),
                xml_escape(&format!("${}.$A$1", quote_sheet(base))),
                xml_escape(&addr)
            );
        } else {
            let _ = write!(
                named,
                "<table:named-expression table:name=\"{}\" table:base-cell-address=\"{}\" table:expression=\"{}\"{comment}/>",
                xml_escape(&n.name),
                xml_escape(&format!("${}.$A$1", quote_sheet(base))),
                xml_escape(&to_openformula(e))
            );
        }
    }
    for (i, own) in own_names.iter().enumerate() {
        let own = if own.is_empty() { String::new() } else { format!("<table:named-expressions>{own}</table:named-expressions>") };
        tables = tables.replace(&names_mark(i), &own);
    }
    tables.push_str(&sources_xml(&links));
    let changes = super::ods_changes::changes_xml(doc);
    let calc = calc_xml(&crate::misc::calc(doc)) + &super::ods_rules::validations_xml(&doc.sheets);
    let named = if named.is_empty() { String::new() } else { format!("<table:named-expressions>{named}</table:named-expressions>") };
    let book_protect = match &doc.protection {
        Some(p) if p.structure => format!(" table:structure-protected=\"true\"{}", key_attrs(&p.password)),
        _ => String::new(),
    };
    let content = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<office:document-content{NS}><office:automatic-styles>{auto}</office:automatic-styles><office:body><office:spreadsheet{book_protect}>{changes}{calc}{tables}{named}{dbranges}{pivots}</office:spreadsheet></office:body></office:document-content>"
    );
    let mut named_styles = crate::misc::ods::named_xml(wb, &|n, s| cell_style_xml(n, s, None));
    for (name, look) in &rule_styles {
        let ds = look.num_fmt.as_deref().filter(|f| *f != "General").map(|code| {
            named_styles.push_str(&data_style_xml(&format!("N_{name}"), code));
            format!("N_{name}")
        });
        named_styles.push_str(&cell_style_xml(name, look, ds.as_deref()));
    }
    let drawn = &drawing.named;
    let styles = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<office:document-styles{NS}><office:styles><style:default-style style:family=\"table-cell\"><style:paragraph-properties style:tab-stop-distance=\"0.5in\"/><style:text-properties fo:font-size=\"11pt\"/></style:default-style><style:style style:name=\"Default\" style:family=\"table-cell\"/>{named_styles}{drawn}</office:styles><office:automatic-styles><style:page-layout style:name=\"pm1\"><style:page-layout-properties style:writing-mode=\"lr-tb\"/></style:page-layout>{page_layouts}</office:automatic-styles><office:master-styles><style:master-page style:name=\"Default\" style:page-layout-name=\"pm1\"/>{masters}</office:master-styles></office:document-styles>"
    );
    let manifest_more = super::ods_shapes::manifest(&drawing);
    let mut meta = format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<office:document-meta{NS}><office:meta><meta:generator>MyOmniDocs</meta:generator>");
    if !doc.props.title.is_empty() {
        let _ = write!(meta, "<dc:title>{}</dc:title>", xml_escape(&doc.props.title));
    }
    if !doc.props.author.is_empty() {
        let _ = write!(meta, "<meta:initial-creator>{0}</meta:initial-creator><dc:creator>{0}</dc:creator>", xml_escape(&doc.props.author));
    }
    meta.push_str("</office:meta></office:document-meta>");
    // Settings: active sheet and frozen panes.
    let mut entries = String::new();
    for s in doc.sheets.iter() {
        let (fr, fc) = s.freeze;
        if fr == 0 && fc == 0 {
            continue;
        }
        let item = |k: &str, t: &str, v: String| format!("<config:config-item config:name=\"{k}\" config:type=\"{t}\">{v}</config:config-item>");
        let _ = write!(
            entries,
            "<config:config-item-map-entry config:name=\"{}\">{}{}{}{}{}{}{}{}</config:config-item-map-entry>",
            xml_escape(&s.name),
            item("HorizontalSplitMode", "short", if fc > 0 { "2".into() } else { "0".into() }),
            item("VerticalSplitMode", "short", if fr > 0 { "2".into() } else { "0".into() }),
            item("HorizontalSplitPosition", "int", fc.to_string()),
            item("VerticalSplitPosition", "int", fr.to_string()),
            item("ActiveSplitRange", "short", "2".into()),
            item("PositionLeft", "int", "0".into()),
            item("PositionRight", "int", fc.to_string()),
            item("PositionBottom", "int", fr.to_string()),
        );
    }
    let active = doc.sheets.get(doc.active).map(|s| s.name.clone()).unwrap_or_default();
    let settings = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<office:document-settings{NS}><office:settings><config:config-item-set config:name=\"ooo:view-settings\"><config:config-item-map-indexed config:name=\"Views\"><config:config-item-map-entry><config:config-item config:name=\"ViewId\" config:type=\"string\">view1</config:config-item><config:config-item-map-named config:name=\"Tables\">{entries}</config:config-item-map-named><config:config-item config:name=\"ActiveTable\" config:type=\"string\">{}</config:config-item></config:config-item-map-entry></config:config-item-map-indexed></config:config-item-set></office:settings></office:document-settings>",
        xml_escape(&active)
    );
    let manifest = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<manifest:manifest xmlns:manifest=\"urn:oasis:names:tc:opendocument:xmlns:manifest:1.0\" manifest:version=\"1.3\"><manifest:file-entry manifest:full-path=\"/\" manifest:version=\"1.3\" manifest:media-type=\"application/vnd.oasis.opendocument.spreadsheet\"/><manifest:file-entry manifest:full-path=\"content.xml\" manifest:media-type=\"text/xml\"/><manifest:file-entry manifest:full-path=\"styles.xml\" manifest:media-type=\"text/xml\"/><manifest:file-entry manifest:full-path=\"meta.xml\" manifest:media-type=\"text/xml\"/><manifest:file-entry manifest:full-path=\"settings.xml\" manifest:media-type=\"text/xml\"/></manifest:manifest>";
    let mut zip = ZipOut::new();
    zip.add("mimetype", b"application/vnd.oasis.opendocument.spreadsheet", true)?;
    zip.add_text("META-INF/manifest.xml", &super::ods_charts::manifest_with(manifest, &chart_objects).replace("</manifest:manifest>", &format!("{manifest_more}</manifest:manifest>")))?;
    zip.add_text("content.xml", &content)?;
    zip.add_text("styles.xml", &styles)?;
    zip.add_text("meta.xml", &meta)?;
    zip.add_text("settings.xml", &settings)?;
    for (path, text) in &chart_objects {
        zip.add_text(path, text)?;
    }
    for (path, bytes) in &drawing.pictures {
        zip.add(path, bytes, true)?;
    }
    for (path, _, bytes) in &drawing.files {
        zip.add(path, bytes, false)?;
    }
    for (n, _, text) in &drawing.objects {
        zip.add_text(&format!("Object {n}/content.xml"), text)?;
    }
    zip.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn a1(of: &str) -> String {
        crate::formula::print(&crate::formula::parse(&from_openformula(of)).unwrap())
    }
    fn of(a1: &str) -> String {
        to_openformula(&crate::formula::parse(a1).unwrap())
    }

    #[test]
    fn openformula_to_a1() {
        assert_eq!(a1("of:=SUM([.A1:.B2];[$Sheet2.C3])"), "SUM(A1:B2,Sheet2!C3)");
        assert_eq!(a1("of:=['My sheet'.A1:'My sheet'.B3]*2"), "'My sheet'!A1:B3*2");
        assert_eq!(a1("of:=[$'It''s'.$A$1]+[.$B2]"), "'It''s'!$A$1+$B2");
        assert_eq!(a1("of:=IF([.A1]>0;\"a;b\";\"[x]\")"), "IF(A1>0,\"a;b\",\"[x]\")");
        assert_eq!(a1("of:=SUM({1;2|3;4})"), "SUM({1,2;3,4})");
        assert_eq!(a1("of:=[.A1:.A1]"), "A1:A1");
        assert_eq!(a1("of:=SUM([.A:.A])"), "SUM(A:A)");
        assert_eq!(a1("=A1+1"), "A1+1");
    }

    #[test]
    fn a1_to_openformula() {
        assert_eq!(of("SUM(A1:B2,Sheet2!C3)"), "of:=SUM([.A1:.B2];[$Sheet2.C3])");
        assert_eq!(of("'My sheet'!$A$1*2"), "of:=[$'My sheet'.$A$1]*2");
        assert_eq!(of("{1,2;3,4}"), "of:={1;2|3;4}");
        assert_eq!(of("IF(TRUE,1,)"), "of:=IF(TRUE();1;)");
        assert_eq!(of("#REF!+Sheet2!#REF!"), "of:=#REF!+[$Sheet2.#REF!]");
        // Both ways.
        for f in ["A1+B1*2", "SUM(Sheet2!A1:B5)/COUNT(A:A)", "\"x\"&C3", "-A1^2%"] {
            assert_eq!(a1(&of(f)), f);
        }
    }

    fn sample() -> Workbook {
        let mut wb = Workbook::new("en");
        wb.doc.sheets.push(Arc::new(Sheet::new("Sheet2")));
        wb.set_input(0, 0, 0, "1.5").unwrap();
        wb.set_input(0, 0, 1, "2").unwrap();
        wb.set_input(0, 0, 2, "=A1+B1*2").unwrap();
        wb.set_input(0, 0, 3, "=Sheet2!A1").unwrap();
        wb.set_input(0, 1, 0, "hello  world").unwrap();
        wb.set_input(0, 1, 1, "50%").unwrap();
        wb.set_input(0, 1, 2, "2026-12-18").unwrap();
        wb.set_input(0, 1, 3, "TRUE").unwrap();
        wb.set_input(0, 2, 0, "14:30").unwrap();
        wb.set_input(0, 2, 1, "1,234.5").unwrap();
        wb.set_input(0, 2, 2, "line1\nline2").unwrap();
        wb.set_input(1, 0, 0, "7").unwrap();
        let bold = wb.styles.add(Style { bold: Some(true), fill: Some("#ffcc00".into()), h_align: Some("center".into()), ..Default::default() });
        {
            let s = wb.doc.sheet_mut(0);
            s.cell_mut(0, 0).style = bold;
            s.merges.push(Rect::new(3, 0, 4, 2));
            s.col_widths.insert(0, 150.0);
            s.row_heights.insert(1, 40.0);
            s.hidden_rows.insert(5);
            s.cell_mut(5, 0).input = "x".into();
            s.cell_mut(5, 0).value = Value::Str("x".into());
            s.cell_mut(1, 0).note = Some(Note { author: "Kim".into(), text: "first\nsecond".into() });
            s.cell_mut(1, 0).link = Some("https://example.com/a?b=1&c=2".into());
            s.freeze = (1, 0);
        }
        wb.doc.props.title = "Budget".into();
        wb.doc.props.author = "Kim".into();
        wb.doc.names.push(DefName::new("Total", "Sheet1!$B$1:$B$3"));
        wb.recalc_all();
        wb
    }

    #[test]
    fn round_trip() {
        let wb = sample();
        let bytes = write(&wb).unwrap();
        assert_eq!(&bytes[30..38], b"mimetype");
        let l = read(&bytes).unwrap();
        let s = &l.doc.sheets[0];
        assert_eq!(l.doc.sheets.len(), 2);
        assert_eq!(l.doc.sheets[1].name, "Sheet2");
        assert_eq!(s.value(0, 0), &Value::Num(1.5));
        assert_eq!(s.get(0, 2).unwrap().input, "=A1+B1*2");
        assert_eq!(s.value(0, 2), &Value::Num(5.5));
        assert_eq!(s.get(0, 3).unwrap().input, "=Sheet2!A1");
        assert_eq!(s.value(1, 0), &Value::Str("hello  world".into()));
        assert_eq!(s.value(1, 1), &Value::Num(0.5));
        assert_eq!(l.styles.num_fmt(s.get(1, 1).unwrap().style), "0%");
        assert_eq!(s.value(1, 2), &Value::Num(46374.0));
        assert_eq!(l.styles.num_fmt(s.get(1, 2).unwrap().style), "yyyy-mm-dd");
        assert_eq!(s.get(1, 2).unwrap().input, "2026-12-18");
        assert_eq!(s.value(1, 3), &Value::Bool(true));
        match s.value(2, 0) {
            Value::Num(n) => assert!((n - 14.5 / 24.0).abs() < 1e-9),
            v => panic!("{v:?}"),
        }
        assert_eq!(l.styles.num_fmt(s.get(2, 0).unwrap().style), "h:mm");
        assert_eq!(s.value(2, 1), &Value::Num(1234.5));
        assert_eq!(l.styles.num_fmt(s.get(2, 1).unwrap().style), "#,##0.00");
        assert_eq!(s.value(2, 2), &Value::Str("line1\nline2".into()));
        let st = l.styles.get(s.get(0, 0).unwrap().style);
        assert_eq!(st.bold, Some(true));
        assert_eq!(st.fill.as_deref(), Some("#ffcc00"));
        assert_eq!(st.h_align.as_deref(), Some("center"));
        assert_eq!(s.merges, vec![Rect::new(3, 0, 4, 2)]);
        assert!((s.col_width(0) - 150.0).abs() <= 1.0);
        assert!((s.row_height(1) - 40.0).abs() <= 1.0);
        assert!(s.hidden_rows.contains(&5));
        let note = s.get(1, 0).unwrap().note.clone().unwrap();
        assert_eq!((note.author.as_str(), note.text.as_str()), ("Kim", "first\nsecond"));
        assert_eq!(s.get(1, 0).unwrap().link.as_deref(), Some("https://example.com/a?b=1&c=2"));
        assert_eq!(s.freeze, (1, 0));
        assert_eq!(l.doc.props.title, "Budget");
        assert_eq!(l.doc.props.author, "Kim");
        assert_eq!(l.doc.names[0].name, "Total");
        assert_eq!(l.doc.names[0].refers, "Sheet1!$B$1:$B$3");
        assert_eq!(l.doc.sheets[1].value(0, 0), &Value::Num(7.0));
    }

    #[test]
    fn formats_round_trip() {
        let mut wb = Workbook::new("en");
        let codes = [
            "#,##0;[Red]-#,##0",
            "0.00%",
            "yyyy\"년\" m\"월\" d\"일\"",
            "[$₩-412]#,##0",
            "$#,##0.00",
            "0.00E+00",
            "# ?/?",
            "h:mm:ss AM/PM",
            "[h]:mm",
            "@",
            "dddd, mmmm d",
        ];
        for (k, code) in codes.iter().enumerate() {
            let st = wb.styles.add(Style { num_fmt: Some(code.to_string()), ..Default::default() });
            let s = wb.doc.sheet_mut(0);
            s.cell_mut(k as u32, 0).value = Value::Num(46374.25);
            s.cell_mut(k as u32, 0).input = "x".into();
            s.cell_mut(k as u32, 0).style = st;
        }
        let l = read(&write(&wb).unwrap()).unwrap();
        let s = &l.doc.sheets[0];
        for (k, code) in codes.iter().enumerate() {
            let got = l.styles.num_fmt(s.get(k as u32, 0).unwrap().style).to_string();
            let want = numfmt::format(&Value::Num(-1234.5), code).text;
            let have = numfmt::format(&Value::Num(-1234.5), &got).text;
            assert_eq!(have, want, "{code} came back as {got}");
            let want = numfmt::format(&Value::Num(46374.25), code).text;
            let have = numfmt::format(&Value::Num(46374.25), &got).text;
            assert_eq!(have, want, "{code} came back as {got}");
        }
    }

    #[test]
    fn hidden_sheet_and_repeats() {
        let content = r#"<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"><office:automatic-styles><style:style style:name="t1" style:family="table"><style:table-properties table:display="false"/></style:style></office:automatic-styles><office:body><office:spreadsheet><table:table table:name="A" table:style-name="t1"><table:table-column table:number-columns-repeated="1024"/><table:table-row><table:table-cell office:value-type="float" office:value="3" table:number-columns-repeated="3"><text:p>3</text:p></table:table-cell><table:table-cell table:number-columns-repeated="1021"/></table:table-row><table:table-row table:number-rows-repeated="1048575"><table:table-cell table:number-columns-repeated="1024"/></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>"#;
        let mut z = ZipOut::new();
        z.add("mimetype", b"application/vnd.oasis.opendocument.spreadsheet", true).unwrap();
        z.add_text("content.xml", content).unwrap();
        let l = read(&z.finish().unwrap()).unwrap();
        let s = &l.doc.sheets[0];
        assert!(s.hidden);
        assert_eq!(s.cells.len(), 3);
        assert_eq!(s.value(0, 2), &Value::Num(3.0));
        assert!(read(b"PK nope").is_err());
    }

    #[test]
    fn durations_and_dates() {
        assert!((parse_duration("PT14H30M00S").unwrap() - 14.5 / 24.0).abs() < 1e-12);
        assert!((parse_duration("P1DT2H").unwrap() - 26.0 / 24.0).abs() < 1e-12);
        assert_eq!(parse_date_value("2026-12-18"), Some(46374.0));
        assert_eq!(parse_date_value("2026-12-18T12:00:00"), Some(46374.5));
        assert_eq!(duration(0.5), "PT12H00M00S");
        assert_eq!(iso_date(46374.5), "2026-12-18T12:00:00");
        assert_eq!(text_xml(" a  b"), "<text:s/>a <text:s text:c=\"1\"/>b");
    }

    #[test]
    fn style_details_round_trip() {
        let mut wb = Workbook::new("en");
        let side = BorderSide { style: "medium".into(), color: Some("#ff0000".into()) };
        let st = wb.styles.add(Style {
            italic: Some(true),
            underline: Some(true),
            strike: Some(true),
            font: Some("Nanum Gothic".into()),
            size: Some(14.0),
            color: Some("#112233".into()),
            v_align: Some("top".into()),
            wrap: Some(true),
            border: Some(Borders { top: Some(side.clone()), bottom: Some(BorderSide { style: "double".into(), color: None }), ..Default::default() }),
            ..Default::default()
        });
        wb.set_input(0, 0, 0, "styled").unwrap();
        wb.doc.sheet_mut(0).cell_mut(0, 0).style = st;
        wb.doc.sheet_mut(0).color = Some("#00ff00".into());
        let l = read(&write(&wb).unwrap()).unwrap();
        let got = l.styles.get(l.doc.sheets[0].get(0, 0).unwrap().style);
        assert_eq!(got.italic, Some(true));
        assert_eq!(got.underline, Some(true));
        assert_eq!(got.strike, Some(true));
        assert_eq!(got.font.as_deref(), Some("Nanum Gothic"));
        assert_eq!(got.size, Some(14.0));
        assert_eq!(got.color.as_deref(), Some("#112233"));
        assert_eq!(got.v_align.as_deref(), Some("top"));
        assert_eq!(got.wrap, Some(true));
        let b = got.border.clone().unwrap();
        assert_eq!(b.top, Some(side));
        assert_eq!(b.bottom.unwrap().style, "double");
        assert_eq!(l.doc.sheets[0].color.as_deref(), Some("#00ff00"));
    }

    #[test]
    fn formula_errors_and_spans() {
        let content = r##"<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet><table:table table:name="S"><table:table-row><table:table-cell table:formula="of:=1/0" office:value-type="string" office:string-value="#DIV/0!"><text:p>#DIV/0!</text:p></table:table-cell><table:table-cell table:number-columns-spanned="2" table:number-rows-spanned="2" office:value-type="string"><text:p>a<text:s text:c="2"/>b<text:a xlink:href="http://x.y" xmlns:xlink="http://www.w3.org/1999/xlink">!</text:a></text:p></table:table-cell><table:covered-table-cell/></table:table-row><table:table-row><table:table-cell/><table:covered-table-cell table:number-columns-repeated="2"/><table:table-cell office:value-type="time" office:time-value="PT01H30M00S"/></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>"##;
        let mut z = ZipOut::new();
        z.add("mimetype", b"application/vnd.oasis.opendocument.spreadsheet", true).unwrap();
        z.add_text("content.xml", content).unwrap();
        let l = read(&z.finish().unwrap()).unwrap();
        let s = &l.doc.sheets[0];
        assert_eq!(s.value(0, 0), &Value::Err(ErrKind::Div0));
        assert_eq!(s.get(0, 0).unwrap().input, "=1/0");
        assert_eq!(s.value(0, 1), &Value::Str("a  b!".into()));
        assert_eq!(s.get(0, 1).unwrap().link.as_deref(), Some("http://x.y"));
        assert_eq!(s.merges, vec![Rect::new(0, 1, 1, 2)]);
        assert_eq!(s.value(1, 3), &Value::Num(1.5 / 24.0));
        assert_eq!(l.styles.num_fmt(s.get(1, 3).unwrap().style), "[h]:mm:ss");
    }

    #[test]
    fn hidden_columns_and_sheets() {
        let mut wb = Workbook::new("en");
        wb.set_input(0, 0, 3, "d").unwrap();
        wb.doc.sheets.push(Arc::new(Sheet::new("Hidden one")));
        {
            let s = wb.doc.sheet_mut(0);
            s.hidden_cols.insert(1);
            s.col_widths.insert(2, 30.0);
        }
        wb.doc.sheet_mut(1).hidden = true;
        let l = read(&write(&wb).unwrap()).unwrap();
        assert!(l.doc.sheets[0].hidden_cols.contains(&1));
        assert!(!l.doc.sheets[0].hidden_cols.contains(&2));
        assert!((l.doc.sheets[0].col_width(2) - 30.0).abs() <= 1.0);
        assert!(l.doc.sheets[1].hidden);
        assert_eq!(l.doc.sheets[1].name, "Hidden one");
    }

    #[test]
    fn outline_and_protection_round_trip() {
        let mut wb = Workbook::new("en");
        for r in 0..8 {
            wb.set_input(0, r, 0, &format!("{}", r + 1)).unwrap();
        }
        let unlocked = wb.styles.add(Style { locked: Some(false), ..Default::default() });
        let hidden = wb.styles.add(Style { hidden: Some(true), ..Default::default() });
        {
            let s = wb.doc.sheet_mut(0);
            // Rows 2-5 at level 1 with rows 3-4 at level 2 (collapsed: summary row 5 is marked).
            for r in 1..=4 {
                s.row_levels.insert(r, 1);
            }
            for r in 2..=3 {
                s.row_levels.insert(r, 2);
                s.hidden_rows.insert(r);
            }
            s.collapsed_rows.insert(4);
            s.col_levels.insert(1, 1);
            s.col_levels.insert(2, 1);
            s.hidden_cols.insert(1);
            s.hidden_cols.insert(2);
            s.collapsed_cols.insert(3);
            s.cell_mut(0, 0).style = unlocked;
            s.cell_mut(1, 0).style = hidden;
            s.protection = Some(SheetProtection {
                password: Password { hash: Some(crate::protect::legacy_hash("pw")), ..Default::default() },
                ..Default::default()
            });
        }
        wb.doc.protection = Some(BookProtection { password: Password::default(), structure: true, windows: false });
        let bytes = write(&wb).unwrap();
        let l = read(&bytes).unwrap();
        let s = &l.doc.sheets[0];
        assert_eq!(s.row_levels, wb.doc.sheets[0].row_levels);
        assert_eq!(s.collapsed_rows, wb.doc.sheets[0].collapsed_rows);
        assert_eq!(s.col_levels, wb.doc.sheets[0].col_levels);
        assert_eq!(s.collapsed_cols, wb.doc.sheets[0].collapsed_cols);
        assert!(s.hidden_rows.contains(&2) && s.hidden_rows.contains(&3));
        let p = s.protection.as_ref().expect("protected");
        assert!(crate::protect::verify(&p.password, "pw"));
        assert!(!crate::protect::verify(&p.password, "nope"));
        assert_eq!(l.styles.get(s.get(0, 0).unwrap().style).locked, Some(false));
        assert_eq!(l.styles.get(s.get(1, 0).unwrap().style).hidden, Some(true));
        assert!(s.locked(&l.styles, 1, 0) && !s.locked(&l.styles, 0, 0));
        let b = l.doc.protection.as_ref().expect("book protected");
        assert!(b.structure && !b.password.is_set());
        // An unprotected book stays unprotected.
        let l2 = read(&write(&Workbook::new("en")).unwrap()).unwrap();
        assert!(l2.doc.protection.is_none() && l2.doc.sheets[0].protection.is_none());
    }
    #[test]
    fn pivots_scenarios_and_allowed_actions_round_trip() {
        use crate::model::{At, Pivot, PivotFilter, PivotValue, Scenario};
        let mut wb = Workbook::new("en");
        let rows = [["Region", "Year", "Product", "Sales"], ["East", "2026", "A", "10"], ["West", "2026", "B", "20"], ["East", "2025", "B", "5"], ["North", "2026", "A", "7"]];
        for (r, row) in rows.iter().enumerate() {
            for (c, v) in row.iter().enumerate() {
                wb.set_input(0, r as u32, c as u32, v).unwrap();
            }
        }
        wb.set_input(0, 10, 0, "100").unwrap();
        let p = Pivot {
            id: "pivot7".into(),
            name: "Sales by region".into(),
            source: "Sheet1!A1:D5".into(),
            r: 0,
            c: 6,
            rows: vec!["Region".into(), "Product".into()],
            cols: vec![],
            values: vec![PivotValue { field: "Sales".into(), func: "sum".into(), name: "Sum of Sales".into(), ..Default::default() }, PivotValue { field: "Sales".into(), func: "max".into(), name: String::new(), ..Default::default() }],
            filters: vec![PivotFilter { field: "Year".into(), items: Some(vec!["2026".into()]), ..Default::default() }, PivotFilter { field: "Region".into(), items: Some(vec!["East".into(), "West".into()]), ..Default::default() }],
            row_totals: false,
            col_totals: true,
            subtotals: true,
            range: Some(Rect::new(0, 6, 9, 8)),
            ..Default::default()
        };
        let sc1 = Scenario { name: "Best".into(), comment: "high & mighty".into(), cells: vec![At { r: 10, c: 0 }, At { r: 1, c: 3 }], values: vec!["150".into(), "x <y>".into()] };
        let sc2 = Scenario { name: "Sheet1".into(), comment: String::new(), cells: vec![At { r: 10, c: 0 }], values: vec!["1.5".into()] };
        {
            let s = wb.doc.sheet_mut(0);
            s.pivots.push(p.clone());
            s.scenarios = vec![sc1.clone(), sc2.clone()];
            s.protection = Some(SheetProtection { select_locked: false, insert_rows: true, delete_columns: true, sort: true, pivot_tables: true, format_cells: true, ..Default::default() });
        }
        let bytes = write(&wb).unwrap();
        let content = ZipIn::open(&bytes).unwrap().text("content.xml").unwrap();
        assert!(content.contains("<table:data-pilot-tables>") && content.contains("table:orientation=\"page\"") && content.contains("table:selected-page=\"2026\""));
        assert!(content.contains("<table:scenario ") && content.contains("table-protection"));
        let l = read(&bytes).unwrap();
        assert_eq!(l.doc.sheets.len(), 1, "scenario tables are not sheets");
        let s = &l.doc.sheets[0];
        assert_eq!(s.pivots, vec![p]);
        assert_eq!(s.scenarios, vec![sc1, sc2]);
        let pr = s.protection.as_ref().unwrap();
        assert!(!pr.select_locked && pr.select_unlocked && pr.insert_rows && !pr.insert_columns && pr.delete_columns && pr.sort && pr.pivot_tables && pr.format_cells && !pr.objects);
        assert_eq!(s.get(10, 0).unwrap().value, Value::Num(100.0));
    }
}
