//! Formatting (UltraEdit "Format"): JSON and XML pretty-printed or minified, and the brace languages re-indented.
use serde_json::Value;

pub fn json(text: &str, indent: usize, minify: bool, sort_keys: bool) -> Result<String, String> {
    let v: Value = serde_json::from_str(text).map_err(|e| format!("JSON: {e}"))?;
    let v = if sort_keys { sort(v) } else { v };
    if minify {
        return serde_json::to_string(&v).map_err(|e| e.to_string());
    }
    let pad = vec![b' '; indent.clamp(1, 8)];
    let mut out = Vec::new();
    let fmt = serde_json::ser::PrettyFormatter::with_indent(&pad);
    let mut ser = serde_json::Serializer::with_formatter(&mut out, fmt);
    serde::Serialize::serialize(&v, &mut ser).map_err(|e| e.to_string())?;
    String::from_utf8(out).map_err(|e| e.to_string())
}

fn sort(v: Value) -> Value {
    match v {
        Value::Object(m) => {
            let mut keys: Vec<(String, Value)> = m.into_iter().collect();
            keys.sort_by(|a, b| a.0.cmp(&b.0));
            Value::Object(keys.into_iter().map(|(k, v)| (k, sort(v))).collect())
        }
        Value::Array(a) => Value::Array(a.into_iter().map(sort).collect()),
        v => v,
    }
}

/// XML/HTML: one element per line, children indented; text, comments, CDATA and `<pre>` kept as they are.
pub fn xml(text: &str, indent: usize, minify: bool) -> Result<String, String> {
    let pad = " ".repeat(indent.clamp(1, 8));
    let mut out = String::with_capacity(text.len() + text.len() / 4);
    let mut depth: usize = 0;
    let b = text.as_bytes();
    let mut i = 0;
    let mut last_was_text = false;
    let void = ["br", "img", "input", "meta", "link", "hr", "area", "base", "col", "embed", "source", "track", "wbr", "param"];
    let newline = |out: &mut String, depth: usize| {
        if !out.is_empty() {
            out.push('\n');
        }
        for _ in 0..depth {
            out.push_str(&pad);
        }
    };
    while i < b.len() {
        if b[i] == b'<' {
            let (end, raw) = if text[i..].starts_with("<!--") {
                (text[i..].find("-->").map(|e| i + e + 3).unwrap_or(b.len()), true)
            } else if text[i..].starts_with("<![CDATA[") {
                (text[i..].find("]]>").map(|e| i + e + 3).unwrap_or(b.len()), true)
            } else {
                // a tag; quotes may contain '>'
                let mut j = i + 1;
                let mut q = 0u8;
                while j < b.len() {
                    let c = b[j];
                    if q != 0 {
                        if c == q {
                            q = 0;
                        }
                    } else if c == b'"' || c == b'\'' {
                        q = c;
                    } else if c == b'>' {
                        break;
                    }
                    j += 1;
                }
                ((j + 1).min(b.len()), false)
            };
            let tag = &text[i..end];
            let closing = tag.starts_with("</");
            let self_closing = tag.ends_with("/>") || tag.starts_with("<?") || tag.starts_with("<!");
            let name: String = tag.trim_start_matches(['<', '/']).chars().take_while(|c| c.is_alphanumeric() || *c == ':' || *c == '-' || *c == '_').collect::<String>().to_ascii_lowercase();
            let is_void = void.contains(&name.as_str());
            if minify {
                out.push_str(tag);
            } else {
                if closing {
                    depth = depth.saturating_sub(1);
                    if !last_was_text {
                        newline(&mut out, depth);
                    }
                } else {
                    newline(&mut out, depth);
                }
                out.push_str(tag);
                if !closing && !self_closing && !raw && !is_void {
                    depth += 1;
                }
            }
            // keep <pre>, <script>, <style>, <textarea> bodies as they are
            if !closing && !self_closing && matches!(name.as_str(), "pre" | "script" | "style" | "textarea") {
                let close = format!("</{name}");
                if let Some(e) = text[end..].to_ascii_lowercase().find(&close) {
                    out.push_str(&text[end..end + e]);
                    i = end + e;
                    last_was_text = true;
                    continue;
                }
            }
            last_was_text = false;
            i = end;
        } else {
            let end = text[i..].find('<').map(|e| i + e).unwrap_or(b.len());
            let t = text[i..end].trim();
            if !t.is_empty() {
                out.push_str(if minify { t } else { t });
                last_was_text = !minify && !t.contains('\n');
                if t.contains('\n') && !minify {
                    last_was_text = false;
                }
            }
            i = end;
        }
    }
    if !minify {
        out.push('\n');
    }
    Ok(out)
}

/// Re-indents brace languages by nesting depth ({ } ( ) [ ]), outside strings and comments.
pub fn reindent(text: &str, indent: &str, lang: &'static crate::lang::Language) -> String {
    let lx = crate::lexer::lex(text, lang);
    let mut depth_at_line: Vec<i32> = vec![0; lx.lines() as usize + 2];
    let mut opens_first: Vec<i32> = vec![0; lx.lines() as usize + 2];
    let mut depth = 0i32;
    let mut last_line = 0u32;
    for t in &lx.toks {
        if t.line != last_line {
            depth_at_line[t.line as usize] = depth;
            last_line = t.line;
        }
        let w = lx.text(t);
        if t.kind == crate::lexer::Kind::Punct {
            match w {
                "{" | "(" | "[" => depth += 1,
                "}" | ")" | "]" => {
                    depth -= 1;
                    if t.first {
                        opens_first[t.line as usize] = 1;
                    }
                }
                _ => {}
            }
        }
    }
    let mut out = String::with_capacity(text.len());
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut in_comment_block = false;
    for (i, line) in text.split('\n').enumerate() {
        let line = line.strip_suffix('\r').unwrap_or(line);
        let ln = i + 1;
        if i > 0 {
            out.push_str(eol);
        }
        let t = line.trim_start();
        // lines inside a block comment or a multi-line string keep their indentation
        let has_tok = lx.toks.iter().any(|x| x.line as usize == ln);
        if t.is_empty() {
            continue;
        }
        if !has_tok && (in_comment_block || t.starts_with('*') || t.starts_with("/*")) {
            in_comment_block = !t.contains("*/");
            let d = depth_at_line.get(ln).copied().unwrap_or(0).max(0);
            let star = if t.starts_with('*') { " " } else { "" };
            out.push_str(&indent.repeat(d as usize));
            out.push_str(star);
            out.push_str(t);
            continue;
        }
        let d = (depth_at_line.get(ln).copied().unwrap_or(0) - opens_first.get(ln).copied().unwrap_or(0)).max(0);
        out.push_str(&indent.repeat(d as usize));
        out.push_str(t);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_pretty_and_min() {
        assert_eq!(json("{\"b\":1,\"a\":[1,2]}", 2, false, true).unwrap(), "{\n  \"a\": [\n    1,\n    2\n  ],\n  \"b\": 1\n}");
        assert_eq!(json("{ \"a\" : 1 }", 2, true, false).unwrap(), "{\"a\":1}");
        assert!(json("{", 2, false, false).is_err());
    }

    #[test]
    fn xml_pretty() {
        let out = xml("<a><b x=\"1>2\">t</b><c/></a>", 2, false).unwrap();
        assert_eq!(out, "<a>\n  <b x=\"1>2\">t</b>\n  <c/>\n</a>\n");
    }

    #[test]
    fn reindent_c() {
        let c = crate::lang::by_id("c").unwrap();
        assert_eq!(reindent("int f() {\nif (x) {\ny();\n}\n}", "    ", c), "int f() {\n    if (x) {\n        y();\n    }\n}");
    }
}
