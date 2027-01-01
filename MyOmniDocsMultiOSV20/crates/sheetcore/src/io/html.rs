//! HTML: export (one styled table per sheet) and reading tables back.

use super::Loaded;
use crate::addr::col_name;
use crate::model::{BorderSide, Doc, Props, Style, Styles};
use crate::util::html_escape;
use crate::value::Value;
use crate::Workbook;
use std::sync::Arc;

fn border_css(side: &BorderSide) -> String {
    let (w, kind) = match side.style.as_str() {
        "medium" => ("2px", "solid"),
        "mediumDashed" | "mediumDashDot" | "mediumDashDotDot" | "slantDashDot" => ("2px", "dashed"),
        "dashDot" | "dashDotDot" => ("1px", "dashed"),
        "thick" => ("3px", "solid"),
        "dashed" => ("1px", "dashed"),
        "dotted" | "hair" => ("1px", "dotted"),
        "double" => ("3px", "double"),
        _ => ("1px", "solid"),
    };
    format!("{w} {kind} {}", side.color.as_deref().unwrap_or("#000000"))
}

/// The font of a style as CSS declarations.
fn font_css(s: &Style, css: &mut Vec<String>) {
    if let Some(f) = &s.font {
        css.push(format!("font-family:'{}'", f.replace('\'', "")));
    }
    if let Some(z) = s.size {
        css.push(format!("font-size:{z}pt"));
    }
    if s.bold == Some(true) {
        css.push("font-weight:bold".into());
    }
    if s.italic == Some(true) {
        css.push("font-style:italic".into());
    }
    match (s.underline == Some(true), s.strike == Some(true)) {
        (true, true) => css.push("text-decoration:underline line-through".into()),
        (true, false) => css.push("text-decoration:underline".into()),
        (false, true) => css.push("text-decoration:line-through".into()),
        _ => {}
    }
    if s.underline == Some(true) && s.underline_kind.as_deref().is_some_and(|k| k.starts_with("double")) {
        css.push("text-decoration-style:double".into());
    }
    if let Some(c) = &s.color {
        css.push(format!("color:{c}"));
    }
    match s.vert.as_deref() {
        Some("super") => css.push("vertical-align:super;font-size:smaller".into()),
        Some("sub") => css.push("vertical-align:sub;font-size:smaller".into()),
        _ => {}
    }
}

/// A gradient or a pattern, over the fill colour.
fn paint_css(s: &Style) -> Option<String> {
    if let Some(g) = &s.gradient {
        let stops: Vec<String> = g.stops.iter().map(|(at, c)| format!("{c} {}%", (at * 1000.0).round() / 10.0)).collect();
        return Some(if g.kind.as_deref() == Some("path") {
            format!("background:radial-gradient({})", stops.join(","))
        } else {
            // The files measure clockwise from the right, CSS from the top.
            format!("background:linear-gradient({}deg,{})", g.angle + 90.0, stops.join(","))
        });
    }
    let p = s.pattern.as_ref()?;
    let (c, back) = (p.color.as_deref().unwrap_or("#000000"), s.fill.as_deref().unwrap_or("transparent"));
    let k = p.kind.as_str();
    let on = if k.starts_with("dark") { 2 } else { 1 };
    let lines = |angle: i32| format!("repeating-linear-gradient({angle}deg,{c} 0 {on}px,transparent {on}px 4px)");
    let image = match k {
        k if k.ends_with("Horizontal") => lines(0),
        k if k.ends_with("Vertical") => lines(90),
        k if k.ends_with("Down") => lines(45),
        k if k.ends_with("Up") => lines(135),
        k if k.ends_with("Grid") => format!("{},{}", lines(0), lines(90)),
        k if k.ends_with("Trellis") => format!("{},{}", lines(45), lines(135)),
        // The greys: so much of the pattern's colour.
        k => {
            let part = match k {
                "darkGray" => 75.0,
                "mediumGray" => 50.0,
                "lightGray" => 25.0,
                "gray125" => 12.5,
                _ => 6.25,
            };
            return Some(format!("background:color-mix(in srgb,{c} {part}%,{})", s.fill.as_deref().unwrap_or("#ffffff")));
        }
    };
    Some(format!("background:{image},{back}"))
}

pub(crate) fn style_css(s: &Style, value: &Value) -> String {
    let mut css = Vec::new();
    font_css(&Style { vert: None, ..s.clone() }, &mut css);
    if let Some(f) = &s.fill {
        css.push(format!("background:{f}"));
    }
    css.extend(paint_css(s));
    match s.rotate {
        Some(r) if r == 255.0 => css.push("writing-mode:vertical-rl;text-orientation:upright".into()),
        Some(r) if r == 90.0 => css.push("writing-mode:sideways-lr".into()),
        Some(r) if r == -90.0 => css.push("writing-mode:vertical-rl".into()),
        _ => {}
    }
    if let Some(o) = &s.read_order {
        css.push(format!("direction:{o}"));
    }
    let align = match s.h_align.as_deref() {
        Some("center") | Some("centerAcross") => Some("center"),
        Some("right") => Some("right"),
        Some("justify" | "distributed") => Some("justify"),
        Some("left") => Some("left"),
        _ => match value {
            Value::Num(_) => Some("right"),
            Value::Bool(_) | Value::Err(_) => Some("center"),
            _ => None,
        },
    };
    if let Some(a) = align {
        css.push(format!("text-align:{a}"));
    }
    if let Some(v) = &s.v_align {
        css.push(format!("vertical-align:{}", if matches!(v.as_str(), "justify" | "distributed") { "middle" } else { v }));
    }
    if s.wrap == Some(true) {
        css.push("white-space:pre-wrap".into());
    } else {
        css.push("white-space:nowrap".into());
    }
    if let Some(i) = s.indent {
        css.push(format!("padding-left:{}px", 4.0 + i * 9.0));
    }
    if let Some(b) = &s.border {
        for (name, side) in [("top", &b.top), ("right", &b.right), ("bottom", &b.bottom), ("left", &b.left)] {
            if let Some(side) = side {
                css.push(format!("border-{name}:{}", border_css(side)));
            }
        }
    }
    css.join(";")
}

/// The text of a cell, the parts with a look of their own in spans.
fn cell_html(shown: &str, cell: Option<&crate::model::Cell>, style: &Style) -> String {
    let plain = |t: &str| html_escape(t).replace('\n', "<br>");
    let units: Vec<u16> = shown.encode_utf16().collect();
    let runs = match cell.and_then(|c| c.rich.as_ref()) {
        Some(r) if !r.is_empty() && cell.is_some_and(|c| matches!(&c.value, Value::Str(s) if **s == *shown)) => r,
        _ if style.vert.is_some() => {
            let mut css = Vec::new();
            font_css(&Style { vert: style.vert.clone(), ..Default::default() }, &mut css);
            return format!("<span style=\"{}\">{}</span>", css.join(";"), plain(shown));
        }
        _ => return plain(shown),
    };
    let part = |a: usize, b: usize| String::from_utf16_lossy(&units[a.min(units.len())..b.min(units.len())]);
    let mut out = plain(&part(0, runs[0].at as usize));
    for (i, run) in runs.iter().enumerate() {
        let text = part(run.at as usize, runs.get(i + 1).map_or(units.len(), |n| (n.at as usize).max(run.at as usize)));
        if text.is_empty() {
            continue;
        }
        let mut css = Vec::new();
        font_css(&crate::looks::whole(style, &run.style), &mut css);
        out.push_str(&format!("<span style=\"{}\">{}</span>", css.join(";"), plain(&text)));
    }
    out
}

/// A complete HTML document: one table per visible sheet.
pub fn write(wb: &Workbook) -> String {
    let title = if wb.doc.props.title.is_empty() { "Workbook".to_string() } else { wb.doc.props.title.clone() };
    let mut out = String::new();
    out.push_str("<!DOCTYPE html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n");
    out.push_str(&format!("<title>{}</title>\n", html_escape(&title)));
    out.push_str("<style>body{font-family:sans-serif}table{border-collapse:collapse;margin-bottom:24px}td{padding:2px 4px;border:1px solid #d0d0d0;font-size:11pt}</style>\n</head>\n<body>\n");
    for (si, sheet) in wb.doc.sheets.iter().enumerate() {
        if sheet.hidden {
            continue;
        }
        out.push_str(&format!("<h2>{}</h2>\n<table>\n", html_escape(&sheet.name)));
        let (rows, cols) = sheet.extent();
        out.push_str("<colgroup>");
        for c in 0..cols {
            if sheet.hidden_cols.contains(&c) {
                continue;
            }
            out.push_str(&format!("<col style=\"width:{}px\">", sheet.col_width(c).round()));
        }
        out.push_str("</colgroup>\n");
        for r in 0..rows {
            if sheet.hidden_rows.contains(&r) {
                continue;
            }
            let h = sheet.row_height(r);
            out.push_str(&format!("<tr style=\"height:{}px\">", h.round()));
            for c in 0..cols {
                if sheet.hidden_cols.contains(&c) {
                    continue;
                }
                let mut span = String::new();
                if let Some(m) = sheet.merge_at(r, c) {
                    if (m.r1, m.c1) != (r, c) {
                        continue;
                    }
                    let cs = (m.c1..=m.c2).filter(|x| !sheet.hidden_cols.contains(x)).count();
                    let rs = (m.r1..=m.r2).filter(|x| !sheet.hidden_rows.contains(x)).count();
                    if cs > 1 {
                        span.push_str(&format!(" colspan=\"{cs}\""));
                    }
                    if rs > 1 {
                        span.push_str(&format!(" rowspan=\"{rs}\""));
                    }
                }
                let cell = sheet.get(r, c);
                let (style, value) = match cell {
                    Some(cell) => (wb.styles.get(cell.style).clone(), cell.value.clone()),
                    None => (Style::default(), Value::Empty),
                };
                let css = style_css(&style, &value);
                let text = cell_html(&wb.display(si, r, c), cell, &style);
                let body = match cell.and_then(|x| x.link.as_ref()) {
                    Some(url) => format!("<a href=\"{}\">{text}</a>", html_escape(url)),
                    None => text,
                };
                let title = match cell.and_then(|x| x.note.as_ref()) {
                    Some(n) => format!(" title=\"{}\"", html_escape(&n.text)),
                    None => String::new(),
                };
                out.push_str(&format!("<td{span}{title} data-cell=\"{}{}\" style=\"{css}\">{body}</td>", col_name(c), r + 1));
            }
            out.push_str("</tr>\n");
        }
        out.push_str("</table>\n");
    }
    out.push_str("</body>\n</html>\n");
    out
}

/// Decodes character references.
fn decode_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(p) = rest.find('&') {
        out.push_str(&rest[..p]);
        rest = &rest[p..];
        let end = rest[..rest.len().min(12)].find(';');
        let Some(end) = end else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let name = &rest[1..end];
        let ch = match name {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            _ => {
                if let Some(hex) = name.strip_prefix("#x").or_else(|| name.strip_prefix("#X")) {
                    u32::from_str_radix(hex, 16).ok().and_then(char::from_u32)
                } else if let Some(dec) = name.strip_prefix('#') {
                    dec.parse::<u32>().ok().and_then(char::from_u32)
                } else {
                    None
                }
            }
        };
        match ch {
            Some(c) => {
                out.push(c);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Text with white space runs collapsed (line breaks from <br> kept).
fn clean(s: &str) -> String {
    let lines: Vec<String> = s.split('\u{1}').map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).collect();
    decode_entities(&lines.join("\n")).trim().to_string()
}

fn attr_num(tag: &str, name: &str) -> Option<usize> {
    let lower = tag.to_ascii_lowercase();
    let p = lower.find(&format!("{name}="))?;
    let rest = &tag[p + name.len() + 1..];
    let rest = rest.trim_start_matches(['"', '\'']);
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

/// Tables → rows → cell texts (colspan / rowspan leave empty cells).
pub fn read_tables(html: &str) -> Vec<Vec<Vec<String>>> {
    let mut tables: Vec<Vec<Vec<String>>> = Vec::new();
    // Stack of open tables; each holds its rows and pending rowspans (col → remaining, ).
    struct Open {
        rows: Vec<Vec<String>>,
        spans: Vec<usize>,
    }
    let mut stack: Vec<Open> = Vec::new();
    let mut cell: Option<(String, usize, usize)> = None;
    let mut i = 0;
    let bytes = html.as_bytes();
    let mut skip_until: Option<&str> = None;
    // Spans can ask for any number of cells: a table stops where a sheet (and the memory) would.
    let mut room = 4_000_000usize;
    let mut finish_cell = |stack: &mut Vec<Open>, cell: &mut Option<(String, usize, usize)>| {
        if let (Some(t), Some((text, cs, rs))) = (stack.last_mut(), cell.take()) {
            if t.rows.is_empty() {
                t.rows.push(Vec::new());
            }
            let row = t.rows.last_mut().unwrap();
            // Skip columns still covered by a rowspan from above.
            while t.spans.get(row.len()).is_some_and(|&n| n > 0) {
                row.push(String::new());
            }
            let start = row.len();
            let cs = cs.min((crate::addr::MAX_COLS as usize).saturating_sub(start)).min(room);
            if cs == 0 {
                return;
            }
            room -= cs;
            row.push(clean(&text));
            for _ in 1..cs {
                row.push(String::new());
            }
            if t.spans.len() < row.len() {
                t.spans.resize(row.len(), 0);
            }
            if rs > 1 {
                for k in start..start + cs.max(1) {
                    t.spans[k] = t.spans[k].max(rs);
                }
            }
        }
    };
    while i < bytes.len() {
        if bytes[i] == b'<' {
            let end = match html[i..].find('>') {
                Some(p) => i + p,
                None => break,
            };
            let tag = &html[i + 1..end];
            let lower = tag.to_ascii_lowercase();
            let name: String = lower.trim_start_matches('/').chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
            let closing = lower.starts_with('/');
            i = end + 1;
            if let Some(stop) = skip_until {
                if closing && name == stop {
                    skip_until = None;
                }
                continue;
            }
            if lower.starts_with("!--") {
                if let Some(p) = html[i - tag.len() - 1..].find("-->") {
                    i = i - tag.len() - 1 + p + 3;
                }
                continue;
            }
            match (name.as_str(), closing) {
                ("script", false) | ("style", false) => skip_until = Some(if name == "script" { "script" } else { "style" }),
                ("table", false) => stack.push(Open { rows: Vec::new(), spans: Vec::new() }),
                ("table", true) => {
                    finish_cell(&mut stack, &mut cell);
                    if let Some(t) = stack.pop() {
                        let mut rows = t.rows;
                        while rows.last().is_some_and(|r| r.is_empty()) {
                            rows.pop();
                        }
                        tables.push(rows);
                    }
                }
                ("tr", false) => {
                    finish_cell(&mut stack, &mut cell);
                    if let Some(t) = stack.last_mut() {
                        // A new row: rowspans count down.
                        if !t.rows.is_empty() {
                            for n in t.spans.iter_mut() {
                                *n = n.saturating_sub(1);
                            }
                        }
                        t.rows.push(Vec::new());
                    }
                }
                ("tr", true) => {
                    finish_cell(&mut stack, &mut cell);
                    if let Some(t) = stack.last_mut() {
                        let row = t.rows.last_mut();
                        if let Some(row) = row {
                            while t.spans.get(row.len()).is_some_and(|&n| n > 0) {
                                row.push(String::new());
                            }
                        }
                    }
                }
                ("td", false) | ("th", false) => {
                    finish_cell(&mut stack, &mut cell);
                    if !stack.is_empty() {
                        let cs = attr_num(tag, "colspan").unwrap_or(1).clamp(1, 1000);
                        let rs = attr_num(tag, "rowspan").unwrap_or(1).clamp(1, 10000);
                        cell = Some((String::new(), cs, rs));
                    }
                }
                ("td", true) | ("th", true) => finish_cell(&mut stack, &mut cell),
                ("br", _) => {
                    if let Some((t, _, _)) = cell.as_mut() {
                        t.push('\u{1}');
                    }
                }
                ("p", true) | ("div", true) => {
                    if let Some((t, _, _)) = cell.as_mut() {
                        if !t.trim().is_empty() {
                            t.push('\u{1}');
                        }
                    }
                }
                _ => {}
            }
        } else {
            let next = html[i..].find('<').map(|p| i + p).unwrap_or(html.len());
            if skip_until.is_none() {
                if let Some((t, _, _)) = cell.as_mut() {
                    t.push_str(&html[i..next]);
                }
            }
            i = next;
        }
    }
    finish_cell(&mut stack, &mut cell);
    while let Some(t) = stack.pop() {
        tables.push(t.rows);
    }
    tables
}

pub fn read(bytes: &[u8]) -> Result<Loaded, String> {
    let text = crate::util::decode_text(bytes);
    let tables = read_tables(&text);
    if tables.is_empty() {
        return Err("no table found in the HTML file".into());
    }
    let mut styles = Styles::default();
    let mut sheets = Vec::new();
    for (k, rows) in tables.iter().enumerate() {
        let rows: Vec<Vec<String>> = rows.iter().map(|r| r.iter().map(|c| c.trim_end_matches('\u{1}').to_string()).collect()).collect();
        let sheet = super::csv::sheet_from_rows(&format!("Sheet{}", k + 1), &rows, &mut styles);
        sheets.push(Arc::new(sheet));
    }
    Ok(Loaded { doc: Doc { sheets, names: vec![], props: Props::default(), active: 0, protection: None }, styles })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::addr::Rect;

    #[test]
    fn export() {
        let mut wb = Workbook::new("en");
        wb.set_input(0, 0, 0, "a < b & c").unwrap();
        wb.set_input(0, 1, 0, "0.5").unwrap();
        wb.set_input(0, 1, 1, "50%").unwrap();
        let bold = wb.styles.add(Style { bold: Some(true), fill: Some("#ffff00".into()), ..Default::default() });
        wb.doc.sheet_mut(0).cell_mut(0, 0).style = bold;
        wb.doc.sheet_mut(0).merges.push(Rect::new(0, 0, 0, 2));
        wb.doc.sheet_mut(0).cell_mut(1, 0).link = Some("https://example.com/?a=1&b=2".into());
        let html = write(&wb);
        assert!(html.starts_with("<!DOCTYPE html>"));
        assert!(html.contains("<table>"));
        assert!(html.contains("colspan=\"3\""));
        assert!(html.contains("a &lt; b &amp; c"));
        assert!(html.contains("font-weight:bold"));
        assert!(html.contains("background:#ffff00"));
        assert!(html.contains(">50%</td>"));
        assert!(html.contains("href=\"https://example.com/?a=1&amp;b=2\""));
    }

    #[test]
    fn tables_with_spans_and_entities() {
        let t = read_tables(
            "<html><body><table><tr><th colspan=2>A &amp; B</th><td>x&nbsp;y</td></tr>\
             <tr><td rowspan=\"2\">r</td><td>1<br>2</td><td>&#54620;&#xAC00;</td></tr><tr><td>3</td><td>4</td></tr></table>\
             <table><tr><td>second</td></tr></table></body></html>",
        );
        assert_eq!(t.len(), 2);
        assert_eq!(t[0][0], vec!["A & B", "", "x y"]);
        assert_eq!(t[0][1][1], "1\n2");
        assert_eq!(t[0][1][2], "한가");
        assert_eq!(t[0][2], vec!["", "3", "4"]);
        assert_eq!(t[1], vec![vec!["second"]]);
    }

    #[test]
    fn round_trip() {
        let mut wb = Workbook::new("en");
        wb.set_input(0, 0, 0, "name").unwrap();
        wb.set_input(0, 0, 1, "1,234").unwrap();
        wb.set_input(0, 1, 0, "2026-12-18").unwrap();
        let l = read(write(&wb).as_bytes()).unwrap();
        let s = &l.doc.sheets[0];
        assert_eq!(s.value(0, 0), &Value::Str("name".into()));
        assert_eq!(s.value(0, 1), &Value::Num(1234.0));
        assert_eq!(s.value(1, 0), &Value::Num(46374.0));
        assert!(read(b"<p>no tables</p>").is_err());
    }

    #[test]
    fn hidden_and_scripts_skipped() {
        let mut wb = Workbook::new("en");
        wb.set_input(0, 0, 0, "shown").unwrap();
        wb.set_input(0, 1, 0, "secret").unwrap();
        wb.doc.sheet_mut(0).hidden_rows.insert(1);
        let html = write(&wb);
        assert!(html.contains("shown") && !html.contains("secret"));
        let t = read_tables("<table><script>var x='<td>no</td>';</script><tr><td>a<!-- <td>c</td> --></td></tr></table>");
        assert_eq!(t, vec![vec![vec!["a"]]]);
    }
}
