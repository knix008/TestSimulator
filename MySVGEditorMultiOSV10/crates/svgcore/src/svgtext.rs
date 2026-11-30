//! SVG as text, done by the Rust side: the safe part of what SVG optimizers do (comments, metadata,
//! unused definitions, empty groups and attributes, whitespace between elements, numbers rounded)
//! and indenting. The text is read into a small lossless tree — names, prefixes and escaped values
//! are kept exactly as written — so whatever is not cleaned comes out as it went in.

use serde::Serialize;

#[derive(Clone, Debug)]
pub enum Node {
    Element(Element),
    /// Character data as written (escaped).
    Text(String),
    Comment(String),
    /// CDATA sections, processing instructions and doctypes, verbatim.
    Raw(String),
}

#[derive(Clone, Debug)]
pub struct Element {
    /// The qualified name as written (e.g. "svg", "sodipodi:namedview").
    pub name: String,
    /// (qualified name, value as written — still escaped, quote character)
    pub attrs: Vec<(String, String, char)>,
    pub children: Vec<Node>,
    /// Written as <x/> (else <x></x> when it has no children).
    pub self_closing: bool,
}

impl Element {
    fn local(&self) -> &str {
        self.name.rsplit(':').next().unwrap_or(&self.name)
    }
    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs.iter().find(|(n, _, _)| n == name).map(|(_, v, _)| v.as_str())
    }
}

/// Reads XML text into nodes (the prolog's nodes and the root element among them).
pub fn parse(text: &str) -> Result<Vec<Node>, String> {
    let mut stack: Vec<Element> = vec![Element { name: String::new(), attrs: Vec::new(), children: Vec::new(), self_closing: false }];
    let b = text.as_bytes();
    let mut i = 0;
    let push = |stack: &mut Vec<Element>, node: Node| stack.last_mut().unwrap().children.push(node);
    while i < b.len() {
        if b[i] != b'<' {
            let end = text[i..].find('<').map_or(b.len(), |k| i + k);
            push(&mut stack, Node::Text(text[i..end].to_string()));
            i = end;
            continue;
        }
        let rest = &text[i..];
        let until = |close: &str, skip: usize| -> Result<usize, String> { rest[skip..].find(close).map(|k| skip + k + close.len()).ok_or_else(|| format!("unclosed markup at {i}")) };
        if rest.starts_with("<!--") {
            let end = until("-->", 4)?;
            push(&mut stack, Node::Comment(rest[..end].to_string()));
            i += end;
        } else if rest.starts_with("<![CDATA[") {
            let end = until("]]>", 9)?;
            push(&mut stack, Node::Raw(rest[..end].to_string()));
            i += end;
        } else if rest.starts_with("<?") {
            let end = until("?>", 2)?;
            push(&mut stack, Node::Raw(rest[..end].to_string()));
            i += end;
        } else if rest.starts_with("<!") {
            // A doctype, maybe with an internal subset in brackets.
            let mut depth = 0;
            let mut end = None;
            for (k, c) in rest.char_indices().skip(2) {
                match c {
                    '[' => depth += 1,
                    ']' => depth -= 1,
                    '>' if depth <= 0 => {
                        end = Some(k + 1);
                        break;
                    }
                    _ => {}
                }
            }
            let end = end.ok_or("unclosed doctype")?;
            push(&mut stack, Node::Raw(rest[..end].to_string()));
            i += end;
        } else if rest.starts_with("</") {
            let end = until(">", 2)?;
            let name = rest[2..end - 1].trim();
            let element = stack.pop().ok_or("unbalanced end tag")?;
            if element.name != name || stack.is_empty() {
                return Err(format!("</{name}> does not close <{}>", element.name));
            }
            push(&mut stack, Node::Element(element));
            i += end;
        } else {
            // A start tag: name, attributes (quoted with ' or "), maybe self-closing.
            let tb = rest.as_bytes();
            let mut k = 1;
            while k < tb.len() && !tb[k].is_ascii_whitespace() && tb[k] != b'>' && tb[k] != b'/' {
                k += 1;
            }
            let name = rest[1..k].to_string();
            if name.is_empty() {
                return Err(format!("a bad tag at {i}"));
            }
            let mut attrs = Vec::new();
            let closed;
            loop {
                while k < tb.len() && tb[k].is_ascii_whitespace() {
                    k += 1;
                }
                if k >= tb.len() {
                    return Err(format!("unclosed <{name}>"));
                }
                if tb[k] == b'>' {
                    closed = false;
                    k += 1;
                    break;
                }
                if tb[k] == b'/' && tb.get(k + 1) == Some(&b'>') {
                    closed = true;
                    k += 2;
                    break;
                }
                let start = k;
                while k < tb.len() && tb[k] != b'=' && !tb[k].is_ascii_whitespace() && tb[k] != b'>' {
                    k += 1;
                }
                let attr = rest[start..k].to_string();
                while k < tb.len() && tb[k].is_ascii_whitespace() {
                    k += 1;
                }
                if tb.get(k) != Some(&b'=') {
                    return Err(format!("attribute {attr} of <{name}> has no value"));
                }
                k += 1;
                while k < tb.len() && tb[k].is_ascii_whitespace() {
                    k += 1;
                }
                let quote = *tb.get(k).ok_or("unclosed tag")?;
                if quote != b'"' && quote != b'\'' {
                    return Err(format!("attribute {attr} of <{name}> is not quoted"));
                }
                let vend = rest[k + 1..].find(quote as char).ok_or("unclosed attribute value")? + k + 1;
                attrs.push((attr, rest[k + 1..vend].to_string(), quote as char));
                k = vend + 1;
            }
            let element = Element { name, attrs, children: Vec::new(), self_closing: closed };
            if closed {
                push(&mut stack, Node::Element(element));
            } else {
                stack.push(element);
            }
            i += k;
        }
    }
    if stack.len() != 1 {
        return Err(format!("<{}> is not closed", stack.last().unwrap().name));
    }
    Ok(stack.pop().unwrap().children)
}

pub fn write(nodes: &[Node], out: &mut String) {
    for node in nodes {
        match node {
            Node::Text(t) | Node::Comment(t) | Node::Raw(t) => out.push_str(t),
            Node::Element(e) => {
                out.push('<');
                out.push_str(&e.name);
                for (n, v, q) in &e.attrs {
                    out.push(' ');
                    out.push_str(n);
                    out.push('=');
                    out.push(*q);
                    out.push_str(v);
                    out.push(*q);
                }
                if e.children.is_empty() && e.self_closing {
                    out.push_str("/>");
                } else {
                    out.push('>');
                    write(&e.children, out);
                    out.push_str("</");
                    out.push_str(&e.name);
                    out.push('>');
                }
            }
        }
    }
}

fn to_text(nodes: &[Node]) -> String {
    let mut out = String::new();
    write(nodes, &mut out);
    out
}

// ───────────────────────── numbers

/// A number as the page writes it (see geom::fmt).
pub fn fmt(n: f64, precision: usize) -> String {
    crate::geom::fmt(n, precision)
}

/// Every number in the text rounded (the regular expression the page uses).
pub fn round_numbers(text: &str, precision: usize) -> String {
    let b = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        let starts = c.is_ascii_digit() || (c == b'.' && b.get(i + 1).is_some_and(u8::is_ascii_digit)) || ((c == b'-' || c == b'+') && b.get(i + 1).is_some_and(|d| d.is_ascii_digit() || (*d == b'.' && b.get(i + 2).is_some_and(u8::is_ascii_digit))));
        if !starts {
            let ch = text[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
            // An id reference ("url(#a1.5)", "#g2") is a name, not numbers.
            if ch == '#' {
                while i < b.len() && (b[i].is_ascii_alphanumeric() || matches!(b[i], b'_' | b'-' | b'.' | b':')) {
                    out.push(b[i] as char);
                    i += 1;
                }
            }
            continue;
        }
        let start = i;
        if c == b'-' || c == b'+' {
            i += 1;
        }
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i < b.len() && b[i] == b'.' && b.get(i + 1).is_some_and(u8::is_ascii_digit) {
            i += 1;
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
            }
        }
        if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
            let save = i;
            i += 1;
            if i < b.len() && (b[i] == b'-' || b[i] == b'+') {
                i += 1;
            }
            if i < b.len() && b[i].is_ascii_digit() {
                while i < b.len() && b[i].is_ascii_digit() {
                    i += 1;
                }
            } else {
                i = save;
            }
        }
        match text[start..i].parse::<f64>() {
            Ok(v) => out.push_str(&fmt(v, precision)),
            Err(_) => out.push_str(&text[start..i]),
        }
    }
    out
}

// ───────────────────────── optimizing

const NUMERIC: &[&str] = &["x", "y", "width", "height", "rx", "ry", "r", "cx", "cy", "x1", "y1", "x2", "y2", "dx", "dy", "stroke-width", "font-size", "offset", "opacity", "fill-opacity", "stroke-opacity", "stop-opacity", "stdDeviation", "refX", "refY", "d", "points", "transform", "viewBox"];

#[derive(Serialize, Default, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub comments: usize,
    pub metadata: usize,
    pub empty_groups: usize,
    pub unused_defs: usize,
    pub empty_attributes: usize,
}

fn strip_comments_and_metadata(nodes: &mut Vec<Node>, report: &mut Report) {
    nodes.retain(|n| match n {
        Node::Comment(_) => {
            report.comments += 1;
            false
        }
        Node::Element(e) if e.local() == "metadata" => {
            report.metadata += 1;
            false
        }
        _ => true,
    });
    for n in nodes {
        if let Node::Element(e) = n {
            strip_comments_and_metadata(&mut e.children, report);
        }
    }
}

/// Definitions nothing refers to (no "#id" anywhere in the document), several passes.
fn remove_unused_defs(nodes: &mut [Node], report: &mut Report) {
    fn pass(nodes: &mut [Node], text: &str, removed: &mut usize) {
        for n in nodes.iter_mut() {
            if let Node::Element(e) = n {
                if e.local() == "defs" {
                    e.children.retain(|c| match c {
                        Node::Element(d) => match d.attr("id") {
                            Some(id) if !id.is_empty() && d.local() != "style" && d.local() != "script" => {
                                let used = text.contains(&format!("#{id}"));
                                if !used {
                                    *removed += 1;
                                }
                                used
                            }
                            _ => true,
                        },
                        _ => true,
                    });
                }
                pass(&mut e.children, text, removed);
            }
        }
    }
    for _ in 0..4 {
        let text = to_text(nodes);
        let mut removed = 0;
        pass(nodes, &text, &mut removed);
        report.unused_defs += removed;
        if removed == 0 {
            break;
        }
    }
}

fn remove_empty_groups(nodes: &mut Vec<Node>, report: &mut Report) -> bool {
    let mut any = false;
    for n in nodes.iter_mut() {
        if let Node::Element(e) = n {
            any |= remove_empty_groups(&mut e.children, report);
        }
    }
    let before = nodes.len();
    nodes.retain(|n| match n {
        Node::Element(e) if e.local() == "g" || e.local() == "defs" => {
            let has_elements = e.children.iter().any(|c| matches!(c, Node::Element(_)));
            let has_text = e.children.iter().any(|c| matches!(c, Node::Text(t) if !t.trim().is_empty()) || matches!(c, Node::Raw(_)));
            let layer = e.attr("id").is_some_and(|id| id.starts_with("layer"));
            has_elements || has_text || layer
        }
        _ => true,
    });
    report.empty_groups += before - nodes.len();
    any || before != nodes.len()
}

fn clean_attributes(nodes: &mut [Node], precision: usize, report: &mut Report) {
    for n in nodes.iter_mut() {
        if let Node::Element(e) = n {
            let before = e.attrs.len();
            e.attrs.retain(|(name, value, _)| name == "id" || !value.trim().is_empty());
            report.empty_attributes += before - e.attrs.len();
            for (name, value, _) in &mut e.attrs {
                let local = name.rsplit(':').next().unwrap_or(name);
                if NUMERIC.contains(&local) && !name.contains(':') {
                    *value = round_numbers(value, precision);
                } else if name == "style" {
                    let rounded = round_numbers(value, precision);
                    *value = rounded.trim_end().trim_end_matches(';').trim_end().to_string();
                }
            }
            clean_attributes(&mut e.children, precision, report);
        }
    }
}

/// Whitespace-only text between elements, except inside text content and style sheets.
fn remove_blank_text(nodes: &mut Vec<Node>, keep: bool) {
    if !keep {
        nodes.retain(|n| !matches!(n, Node::Text(t) if t.trim().is_empty()));
    }
    for n in nodes.iter_mut() {
        if let Node::Element(e) = n {
            let inside = keep || matches!(e.local(), "text" | "style" | "tspan" | "textPath" | "title" | "desc");
            remove_blank_text(&mut e.children, inside);
        }
    }
}

/// The safe cleaning; returns the cleaned text (not indented) and what it removed.
pub fn optimize(text: &str, precision: usize) -> Result<(String, Report), String> {
    let mut nodes = parse(text)?;
    let mut report = Report::default();
    strip_comments_and_metadata(&mut nodes, &mut report);
    remove_unused_defs(&mut nodes, &mut report);
    for _ in 0..6 {
        if !remove_empty_groups(&mut nodes, &mut report) {
            break;
        }
    }
    clean_attributes(&mut nodes, precision, &mut report);
    remove_blank_text(&mut nodes, false);
    Ok((to_text(&nodes), report))
}

// ───────────────────────── indenting

/// Indents XML text: one element per line, two spaces per level; text content (and everything
/// inside elements that hold text) stays on its line, as written.
pub fn pretty(xml: &str) -> String {
    // Tokens: CDATA, comments, tags, text.
    let mut tokens: Vec<&str> = Vec::new();
    let mut i = 0;
    while i < xml.len() {
        let rest = &xml[i..];
        let end = if rest.starts_with("<![CDATA[") {
            rest.find("]]>").map_or(rest.len(), |k| k + 3)
        } else if rest.starts_with("<!--") {
            rest.find("-->").map_or(rest.len(), |k| k + 3)
        } else if rest.starts_with('<') {
            rest.find('>').map_or(rest.len(), |k| k + 1)
        } else {
            rest.find('<').unwrap_or(rest.len())
        };
        tokens.push(&rest[..end]);
        i += end;
    }
    let mut out: Vec<String> = Vec::new();
    let mut depth: usize = 0;
    let mut inline_depth: Option<usize> = None;
    let append = |out: &mut Vec<String>, tok: &str| match out.last_mut() {
        Some(last) => last.push_str(tok),
        None => out.push(tok.to_string()),
    };
    for (k, tok) in tokens.iter().enumerate() {
        let inline = inline_depth.is_some();
        if tok.starts_with("</") {
            depth = depth.saturating_sub(1);
            if inline {
                append(&mut out, tok);
                if inline_depth.is_some_and(|d| depth < d) {
                    inline_depth = None;
                }
            } else {
                out.push(format!("{}{tok}", "  ".repeat(depth)));
            }
            continue;
        }
        if tok.starts_with("<?") || tok.starts_with("<!") {
            if inline { append(&mut out, tok) } else { out.push(format!("{}{tok}", "  ".repeat(depth))) }
            continue;
        }
        if tok.starts_with('<') {
            let self_closing = tok.ends_with("/>");
            if inline {
                append(&mut out, tok);
                if !self_closing {
                    depth += 1;
                }
                continue;
            }
            out.push(format!("{}{tok}", "  ".repeat(depth)));
            if self_closing {
                continue;
            }
            depth += 1;
            let name: String = tok[1..].chars().take_while(|c| c.is_alphanumeric() || matches!(c, ':' | '.' | '-' | '_')).collect();
            let name = name.strip_prefix("svg:").unwrap_or(&name);
            let next = tokens.get(k + 1).copied().unwrap_or("");
            if (!next.starts_with('<') && !next.trim().is_empty()) || matches!(name, "text" | "tspan" | "textPath" | "style" | "title" | "desc" | "script" | "flowRoot") {
                inline_depth = Some(depth);
            }
            continue;
        }
        if inline {
            append(&mut out, tok);
        } else if !tok.trim().is_empty() {
            out.push(format!("{}{}", "  ".repeat(depth), tok.trim()));
        }
    }
    out.join("\n")
}

// ───────────────────────── problems

/// A problem found in the text. `index`: the element's place among all elements in document order
/// (the root is 0), so the page can select it.
#[derive(Serialize, Debug, PartialEq)]
pub struct Problem {
    pub severity: &'static str,
    pub code: &'static str,
    pub params: serde_json::Value,
    pub index: Option<usize>,
}

/// The text of an attribute value with the XML escapes undone.
pub fn unescape(text: &str) -> String {
    if !text.contains('&') {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let tail = &rest[at..];
        let Some(end) = tail.find(';') else {
            out.push_str(tail);
            return out;
        };
        let entity = &tail[1..end];
        let ch = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ => entity.strip_prefix("#x").or_else(|| entity.strip_prefix("#X")).and_then(|h| u32::from_str_radix(h, 16).ok()).or_else(|| entity.strip_prefix('#').and_then(|d| d.parse().ok())).and_then(char::from_u32),
        };
        match ch {
            Some(c) => out.push(c),
            None => out.push_str(&tail[..=end]),
        }
        rest = &tail[end + 1..];
    }
    out.push_str(rest);
    out
}

/// The id a reference points at: url(#id) anywhere, or a value that is just "#id".
pub fn ref_id(value: &str) -> Option<String> {
    if let Some(at) = value.find("url(") {
        let inner = value[at + 4..].trim_start().trim_start_matches(['\'', '"']);
        let id = inner.strip_prefix('#')?;
        let id: String = id.chars().take_while(|c| !matches!(c, '\'' | '"' | ')') && !c.is_whitespace()).collect();
        return (!id.is_empty()).then_some(id);
    }
    value.trim().strip_prefix('#').filter(|id| !id.is_empty()).map(str::to_string)
}

const GRAPHIC: &[&str] = &["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "image", "use", "g", "a", "switch", "foreignObject", "svg"];
const NON_RENDERED: &[&str] = &["defs", "clipPath", "mask", "pattern", "linearGradient", "radialGradient", "marker", "symbol", "filter", "style", "script", "title", "desc", "metadata", "namedview"];

/// The text inside an element (escapes undone).
fn text_content(e: &Element) -> String {
    let mut out = String::new();
    for c in &e.children {
        match c {
            Node::Text(t) => out.push_str(&unescape(t)),
            Node::Raw(r) if r.starts_with("<![CDATA[") => out.push_str(r.trim_start_matches("<![CDATA[").trim_end_matches("]]>")),
            Node::Element(child) => out.push_str(&text_content(child)),
            _ => {}
        }
    }
    out
}

/// The checks that need only the text: repeated ids, references to ids that do not exist, pictures
/// outside the document, empty groups and empty texts. (Invisible and zero-size shapes need the
/// page's computed styles and geometry; the page checks those.)
pub fn check(text: &str) -> Result<Vec<Problem>, String> {
    let nodes = parse(text)?;
    // Every element in document order with its parent's local name and whether it sits in something never drawn.
    struct Item<'a> {
        el: &'a Element,
        parent: &'a str,
        hidden_in: bool,
    }
    fn walk<'a>(nodes: &'a [Node], parent: &'a str, hidden_in: bool, out: &mut Vec<Item<'a>>) {
        for n in nodes {
            if let Node::Element(e) = n {
                out.push(Item { el: e, parent, hidden_in });
                let local = e.local();
                walk(&e.children, local, hidden_in || NON_RENDERED.contains(&local), out);
            }
        }
    }
    let mut items = Vec::new();
    walk(&nodes, "", false, &mut items);
    let mut ids: Vec<(String, usize, usize)> = Vec::new(); // id, count, first index
    for (i, item) in items.iter().enumerate() {
        if let Some(id) = item.el.attr("id") {
            let id = unescape(id);
            match ids.iter_mut().find(|(k, _, _)| *k == id) {
                Some(entry) => entry.1 += 1,
                None => ids.push((id, 1, i)),
            }
        }
    }
    let known = |id: &str| ids.iter().any(|(k, _, _)| k == id);
    let mut out = Vec::new();
    for (id, n, first) in &ids {
        if *n > 1 {
            out.push(Problem { severity: "error", code: "duplicateId", params: serde_json::json!({ "id": id, "n": n }), index: Some(*first) });
        }
    }
    for (i, item) in items.iter().enumerate() {
        for (name, value, _) in &item.el.attrs {
            let value = unescape(value);
            let local = name.rsplit(':').next().unwrap_or(name);
            if name == "style" {
                // url(#…) inside the style.
                let mut rest = value.as_str();
                while let Some(at) = rest.find("url(") {
                    if let Some(id) = ref_id(&rest[at..]) {
                        if !known(&id) {
                            out.push(Problem { severity: "error", code: "brokenRef", params: serde_json::json!({ "id": id, "attr": "style" }), index: Some(i) });
                        }
                    }
                    rest = &rest[at + 4..];
                }
                continue;
            }
            if let Some(id) = ref_id(&value) {
                let external = value.starts_with("http:") || value.starts_with("https:") || value.starts_with("data:");
                if (value.contains("url(") || local == "href") && !known(&id) && !external {
                    out.push(Problem { severity: "error", code: "brokenRef", params: serde_json::json!({ "id": id, "attr": name }), index: Some(i) });
                }
            }
        }
    }
    let external = items
        .iter()
        .filter(|item| item.el.name == "image" && !NON_RENDERED.contains(&item.parent))
        .filter(|item| item.el.attr("href").or_else(|| item.el.attr("xlink:href")).is_some_and(|h| !h.is_empty() && !h.starts_with("data:")))
        .count();
    if external > 0 {
        out.push(Problem { severity: "warning", code: "externalImages", params: serde_json::json!({ "n": external }), index: None });
    }
    for (i, item) in items.iter().enumerate().skip(1) {
        let e = item.el;
        // A drawn element of the SVG namespace (no prefix), not a layer.
        let graphic = !e.name.contains(':') && GRAPHIC.contains(&e.local()) && !NON_RENDERED.contains(&item.parent) && !item.hidden_in;
        let layer = e.local() == "g" && e.attr("inkscape:groupmode") == Some("layer");
        if !graphic || layer {
            continue;
        }
        let name = e.attr("inkscape:label").map(unescape).or_else(|| e.attr("id").map(unescape)).unwrap_or_else(|| e.name.clone());
        if e.name == "g" && !e.children.iter().any(|c| matches!(c, Node::Element(_))) {
            out.push(Problem { severity: "info", code: "emptyGroup", params: serde_json::json!({ "name": name }), index: Some(i) });
        } else if e.name == "text" && text_content(e).trim().is_empty() {
            out.push(Problem { severity: "info", code: "emptyText", params: serde_json::json!({ "name": name }), index: Some(i) });
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_text_level_problems() {
        let doc = r##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"><defs><linearGradient id="g1"/></defs><g id="layer1" inkscape:groupmode="layer"><rect id="r" fill="url(#g1)" style="stroke:url(#missing)"/><rect id="r"/><use xlink:href="#nowhere"/><image href="photo.png"/><image href="data:image/png;base64,AAAA"/><g id="empty" inkscape:label="Empty &amp; alone"></g><text id="t"> </text><a href="https://example.com/#top"><rect/></a></g></svg>"##;
        let p = check(doc).unwrap();
        let codes: Vec<&str> = p.iter().map(|x| x.code).collect();
        assert_eq!(codes, vec!["duplicateId", "brokenRef", "brokenRef", "externalImages", "emptyGroup", "emptyText"], "{p:#?}");
        assert_eq!(p[0].params["id"], "r");
        assert_eq!(p[0].index, Some(4), "the first #r (svg, defs, gradient, layer, rect)");
        assert_eq!(p[1].params, serde_json::json!({ "id": "missing", "attr": "style" }));
        assert_eq!(p[2].params, serde_json::json!({ "id": "nowhere", "attr": "xlink:href" }));
        assert_eq!(p[3].params["n"], 1);
        assert_eq!(p[4].params["name"], "Empty & alone");
    }

    #[test]
    fn references_and_escapes() {
        assert_eq!(ref_id("url( '#a b' )").as_deref(), Some("a"));
        assert_eq!(ref_id("url(\"#grad-1\")").as_deref(), Some("grad-1"));
        assert_eq!(ref_id(" #x ").as_deref(), Some("x"));
        assert_eq!(ref_id("none"), None);
        assert_eq!(unescape("a &amp; b &#65;&#x42; &lt;"), "a & b AB <");
    }

    const DOC: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="100.123456" height="50"><!-- a comment --><metadata><x/></metadata><defs><linearGradient id="used"><stop offset="0.123456"/></linearGradient><linearGradient id="unused"/><style id="s">.a{fill:red}</style></defs><g id="empty"></g><g id="layer1" inkscape:label="Layer 1"></g>
  <rect x="1.23456789" y="0" width="10" height="10" fill="url(#used)" class="" style="stroke-width:1.23456;"/><text x="1"> keep  this </text></svg>"##;

    #[test]
    fn reads_and_writes_back_unchanged() {
        let nodes = parse(DOC).unwrap();
        assert_eq!(to_text(&nodes), DOC);
        let tricky = r#"<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "b">]><svg a='x"y' b="1&amp;2"><![CDATA[ <not a tag> ]]></svg>"#;
        assert_eq!(to_text(&parse(tricky).unwrap()), tricky);
        assert!(parse("<svg><g></svg>").is_err());
    }

    #[test]
    fn optimizes_safely() {
        let (text, report) = optimize(DOC, 3).unwrap();
        assert_eq!(report, Report { comments: 1, metadata: 1, empty_groups: 1, unused_defs: 1, empty_attributes: 1 });
        assert!(text.contains(r#"id="used""#) && !text.contains("unused") && text.contains(r#"<style id="s">"#));
        assert!(text.contains(r#"id="layer1""#), "layers stay even when empty");
        assert!(text.contains(r#"x="1.235""#) && text.contains(r#"width="100.123""#) && text.contains(r#"offset="0.123""#));
        assert!(text.contains(r#"style="stroke-width:1.235""#));
        assert!(text.contains("> keep  this <"), "text content stays as written");
        assert!(!text.contains("\n  <rect"), "whitespace between elements goes");
        assert!(text.contains("url(#used)"));
    }

    #[test]
    fn rounds_numbers_like_the_page() {
        assert_eq!(fmt(1.0005, 3), "1.001");
        assert_eq!(fmt(-0.0001, 3), "0");
        assert_eq!(fmt(2.5, 0), "3");
        assert_eq!(fmt(-2.5, 0), "-2");
        assert_eq!(round_numbers("M10.12345 -3.99999L1e2 .5", 2), "M10.12 -4L100 0.5");
        assert_eq!(round_numbers("translate(1.23456,2) url(#a1.234)", 1), "translate(1.2,2) url(#a1.234)");
    }

    #[test]
    fn indents_like_the_page() {
        let text = pretty(r#"<svg><g><rect/><text>A <tspan>b</tspan></text></g></svg>"#);
        assert_eq!(text, "<svg>\n  <g>\n    <rect/>\n    <text>A <tspan>b</tspan></text>\n  </g>\n</svg>");
    }
}
