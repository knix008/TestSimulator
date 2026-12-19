//! A small XML reader for data files, and text made safe to stand in XML.

#[derive(Debug, Default)]
pub struct Node {
    /// Without the prefix.
    pub tag: String,
    attrs: Vec<(String, String)>,
    pub kids: Vec<Node>,
    pub text: String,
}

impl Node {
    pub fn attr(&self, k: &str) -> Option<&str> {
        self.attrs.iter().find(|a| a.0.eq_ignore_ascii_case(k)).map(|a| a.1.as_str())
    }
    pub fn kid(&self, t: &str) -> Option<&Node> {
        self.kids.iter().find(|k| k.tag.eq_ignore_ascii_case(t))
    }
    pub fn num(&self, k: &str) -> Option<f64> {
        self.attr(k)?.trim().parse().ok()
    }
    /// All the text in it, paragraphs on lines of their own.
    pub fn all(&self) -> String {
        let mut s = self.text.clone();
        for k in &self.kids {
            if !s.is_empty() && matches!(k.tag.as_str(), "p" | "br" | "div") {
                s.push('\n');
            }
            s += &k.all();
        }
        s
    }
}

/// Text for an attribute.
pub fn esc(s: &str) -> String {
    body(s).replace('"', "&quot;").replace('\n', "&#10;")
}

/// Text between tags.
pub fn body(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o += "&amp;",
            '<' => o += "&lt;",
            '>' => o += "&gt;",
            '\r' => {}
            c if (c as u32) < 32 && !matches!(c, '\t' | '\n') => {}
            c => o.push(c),
        }
    }
    o
}

fn unesc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out += &rest[..i];
        rest = &rest[i..];
        let Some(e) = rest.find(';').filter(|e| *e < 12) else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let c = match &rest[1..e] {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            w => match w.strip_prefix("#x").or_else(|| w.strip_prefix("#X")) {
                Some(h) => u32::from_str_radix(h, 16).ok(),
                None => w.strip_prefix('#').and_then(|d| d.parse().ok()),
            }
            .and_then(char::from_u32),
        };
        match c {
            Some(c) => out.push(c),
            None => out += &rest[..=e],
        }
        rest = &rest[e + 1..];
    }
    out + rest
}

pub fn read(s: &str) -> Result<Node, String> {
    const BAD: &str = "the file cannot be read";
    fn close(stack: &mut Vec<Node>) {
        if stack.len() > 1 {
            let k = stack.pop().unwrap_or_default();
            if let Some(p) = stack.last_mut() {
                p.kids.push(k);
            }
        }
    }
    let mut stack = vec![Node::default()];
    let mut rest = s;
    while let Some(i) = rest.find('<') {
        if let Some(t) = stack.last_mut() {
            t.text += &unesc(&rest[..i]);
        }
        rest = &rest[i..];
        if let Some(r) = rest.strip_prefix("<!--") {
            rest = &r[r.find("-->").ok_or(BAD)? + 3..];
        } else if let Some(r) = rest.strip_prefix("<![CDATA[") {
            let e = r.find("]]>").ok_or(BAD)?;
            if let Some(t) = stack.last_mut() {
                t.text += &r[..e];
            }
            rest = &r[e + 3..];
        } else if rest.starts_with("<?") || rest.starts_with("<!") {
            rest = &rest[rest.find('>').ok_or(BAD)? + 1..];
        } else if rest.starts_with("</") {
            rest = &rest[rest.find('>').ok_or(BAD)? + 1..];
            close(&mut stack);
        } else {
            // A tag: its end is the first > outside quotes.
            let mut q = None;
            let mut end = None;
            for (i, c) in rest.char_indices() {
                match q {
                    Some(x) if x == c => q = None,
                    Some(_) => {}
                    None if matches!(c, '"' | '\'') => q = Some(c),
                    None if c == '>' => {
                        end = Some(i);
                        break;
                    }
                    None => {}
                }
            }
            let e = end.ok_or(BAD)?;
            let body = &rest[1..e];
            rest = &rest[e + 1..];
            let (body, closed) = body.strip_suffix('/').map_or((body, false), |b| (b, true));
            let cut = body.find(char::is_whitespace).unwrap_or(body.len());
            let mut node = Node { tag: body[..cut].rsplit(':').next().unwrap_or("").to_string(), ..Node::default() };
            let mut a = body[cut..].trim_start();
            while let Some(eq) = a.find('=') {
                let k = a[..eq].trim().to_string();
                let v = a[eq + 1..].trim_start();
                let Some(q) = v.chars().next().filter(|c| matches!(c, '"' | '\'')) else { break };
                let Some(end) = v[1..].find(q) else { break };
                node.attrs.push((k, unesc(&v[1..=end])));
                a = v[end + 2..].trim_start();
            }
            if stack.len() > 200 {
                return Err(BAD.into());
            }
            stack.push(node);
            if closed {
                close(&mut stack);
            }
        }
    }
    while stack.len() > 1 {
        close(&mut stack);
    }
    stack.pop().and_then(|mut r| r.kids.pop()).ok_or_else(|| BAD.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_xml() {
        let x = read("<?xml version='1.0'?><a b=\"1 &gt; 2\"><!-- <x> --><c>t&#44032;<![CDATA[<]]></c><n:d e='f>'/></a>").unwrap();
        assert_eq!(x.attr("b"), Some("1 > 2"));
        assert_eq!(x.kid("c").unwrap().all(), "t가<");
        assert_eq!(x.kid("d").unwrap().attr("e"), Some("f>"));
    }
}
