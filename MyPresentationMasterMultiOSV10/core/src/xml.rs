//! A small XML DOM parser for OOXML parts and escaping helpers for writing.
//!
//! Element and attribute names are rewritten to canonical prefixes by namespace URI
//! (`p:`, `a:`, `r:`, `c:`, `p14:`, `mc:` …; strict OOXML URIs map to the same prefixes),
//! so lookups work whatever prefixes the producer used. Package-level namespaces
//! (relationships, content types) give bare local names.

use std::collections::HashMap;

#[derive(Debug, Clone, Default)]
pub struct Node {
    pub name: String,
    pub attrs: Vec<(String, String)>,
    pub children: Vec<Child>,
}

#[derive(Debug, Clone)]
pub enum Child {
    El(Node),
    Text(String),
}

impl Node {
    pub fn attr(&self, n: &str) -> Option<&str> {
        self.attrs.iter().find(|(k, _)| k == n).map(|(_, v)| v.as_str())
    }
    pub fn attr_f(&self, n: &str) -> Option<f64> {
        self.attr(n).and_then(|v| v.trim().parse::<f64>().ok())
    }
    pub fn attr_bool(&self, n: &str) -> Option<bool> {
        self.attr(n).map(|v| v == "1" || v == "true" || v == "on")
    }
    pub fn elements(&self) -> impl Iterator<Item = &Node> {
        self.children.iter().filter_map(|c| if let Child::El(e) = c { Some(e) } else { None })
    }
    pub fn child(&self, n: &str) -> Option<&Node> {
        self.elements().find(|e| e.name == n)
    }
    pub fn children_named<'a>(&'a self, n: &'a str) -> impl Iterator<Item = &'a Node> + 'a {
        self.elements().filter(move |e| e.name == n)
    }
    /// Path of child names separated by '/'.
    pub fn path(&self, p: &str) -> Option<&Node> {
        let mut cur = self;
        for part in p.split('/') {
            cur = cur.child(part)?;
        }
        Some(cur)
    }
    /// First descendant (depth first, self excluded) with this name.
    pub fn find(&self, n: &str) -> Option<&Node> {
        for e in self.elements() {
            if e.name == n {
                return Some(e);
            }
            if let Some(f) = e.find(n) {
                return Some(f);
            }
        }
        None
    }
    pub fn find_all<'a>(&'a self, n: &str, out: &mut Vec<&'a Node>) {
        for e in self.elements() {
            if e.name == n {
                out.push(e);
            }
            e.find_all(n, out);
        }
    }
    /// Concatenated text of this node and its descendants.
    pub fn text(&self) -> String {
        let mut s = String::new();
        self.collect_text(&mut s);
        s
    }
    fn collect_text(&self, s: &mut String) {
        for c in &self.children {
            match c {
                Child::Text(t) => s.push_str(t),
                Child::El(e) => e.collect_text(s),
            }
        }
    }
}

fn canonical_prefix(uri: &str) -> Option<&'static str> {
    Some(match uri {
        "http://schemas.openxmlformats.org/presentationml/2006/main" | "http://purl.oclc.org/ooxml/presentationml/main" => "p",
        "http://schemas.openxmlformats.org/drawingml/2006/main" | "http://purl.oclc.org/ooxml/drawingml/main" => "a",
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        | "http://purl.oclc.org/ooxml/officeDocument/relationships" => "r",
        "http://schemas.openxmlformats.org/drawingml/2006/chart" | "http://purl.oclc.org/ooxml/drawingml/chart" => "c",
        "http://schemas.microsoft.com/office/drawing/2014/chartex" => "cx", // package charts
        "http://schemas.microsoft.com/office/powerpoint/2010/main" => "p14",
        "http://schemas.microsoft.com/office/powerpoint/2012/main" => "p15",
        "http://schemas.microsoft.com/office/powerpoint/2015/09/main" => "p159",
        "http://schemas.microsoft.com/office/drawing/2010/main" => "a14",
        "http://schemas.openxmlformats.org/markup-compatibility/2006" => "mc",
        "http://schemas.openxmlformats.org/package/2006/metadata/core-properties" => "cp",
        "http://purl.org/dc/elements/1.1/" => "dc",
        "http://purl.org/dc/terms/" => "dcterms",
        "http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" => "ep",
        "http://www.w3.org/2001/XMLSchema-instance" => "xsi",
        "http://www.w3.org/XML/1998/namespace" => "xml",
        "http://schemas.microsoft.com/office/drawing/2008/diagram" => "dsp",
        "http://schemas.openxmlformats.org/drawingml/2006/diagram" => "dgm",
        "http://schemas.microsoft.com/office/powerpoint/2018/8/main" => "p188",
        "http://schemas.microsoft.com/office/drawing/2014/main" => "a16",
        "http://schemas.openxmlformats.org/spreadsheetml/2006/main" => "x",
        "http://schemas.microsoft.com/office/2006/encryption" => "enc",
        "http://schemas.microsoft.com/office/2006/keyEncryptor/password" => "pke",
        "http://schemas.openxmlformats.org/officeDocument/2006/math" => "m",
        "http://schemas.microsoft.com/office/drawing/2016/SVG/main" => "asvg",
        "http://schemas.microsoft.com/office/drawing/2017/model3d" => "am3d",
        "http://schemas.microsoft.com/office/powerpoint/2016/sectionzoom" | "http://schemas.microsoft.com/office/powerpoint/2016/slidezoom" | "http://schemas.microsoft.com/office/powerpoint/2016/summaryzoom" => "pslz",
        "urn:oasis:names:tc:opendocument:xmlns:office:1.0" => "office",
        "urn:oasis:names:tc:opendocument:xmlns:style:1.0" => "style",
        "urn:oasis:names:tc:opendocument:xmlns:text:1.0" => "text",
        "urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" => "draw",
        "urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" => "presentation",
        "urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" => "fo",
        "urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" => "svg",
        "urn:oasis:names:tc:opendocument:xmlns:table:1.0" => "table",
        "urn:oasis:names:tc:opendocument:xmlns:smil-compatible:1.0" => "smil",
        "urn:oasis:names:tc:opendocument:xmlns:animation:1.0" => "anim",
        "urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" => "manifest",
        "urn:oasis:names:tc:opendocument:xmlns:meta:1.0" => "meta",
        "http://www.w3.org/1999/xlink" => "xlink",
        "http://schemas.openxmlformats.org/package/2006/relationships"
        | "http://schemas.openxmlformats.org/package/2006/content-types" => "",
        _ => return None,
    })
}

struct Parser<'a> {
    s: &'a str,
    b: &'a [u8],
    p: usize,
    scopes: Vec<HashMap<String, String>>,
}

pub fn decode_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        if let Some(j) = rest.as_bytes()[..rest.len().min(12)].iter().position(|&b| b == b';') {
            let ent = &rest[1..j];
            let rep = match ent {
                "lt" => Some('<'),
                "gt" => Some('>'),
                "amp" => Some('&'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                _ if ent.starts_with("#x") || ent.starts_with("#X") => u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32),
                _ if ent.starts_with('#') => ent[1..].parse::<u32>().ok().and_then(char::from_u32),
                _ => None,
            };
            if let Some(c) = rep {
                out.push(c);
                rest = &rest[j + 1..];
                continue;
            }
        }
        out.push('&');
        rest = &rest[1..];
    }
    out.push_str(rest);
    out
}

impl<'a> Parser<'a> {
    fn err(&self, m: &str) -> String {
        format!("XML error at byte {}: {}", self.p, m)
    }
    fn starts(&self, t: &str) -> bool {
        self.b[self.p..].starts_with(t.as_bytes())
    }
    fn skip_until(&mut self, t: &str) -> Result<(), String> {
        match self.s[self.p..].find(t) {
            Some(i) => {
                self.p += i + t.len();
                Ok(())
            }
            None => Err(self.err(&format!("missing '{t}'"))),
        }
    }
    fn skip_ws(&mut self) {
        while self.p < self.b.len() && (self.b[self.p] as char).is_ascii_whitespace() {
            self.p += 1;
        }
    }
    fn name(&mut self) -> Result<&'a str, String> {
        let st = self.p;
        while self.p < self.b.len() {
            let c = self.b[self.p];
            if c.is_ascii_whitespace() || c == b'>' || c == b'/' || c == b'=' {
                break;
            }
            self.p += 1;
        }
        if st == self.p {
            return Err(self.err("expected a name"));
        }
        Ok(&self.s[st..self.p])
    }
    fn resolve(&self, qname: &str, is_attr: bool) -> String {
        let (prefix, local) = match qname.find(':') {
            Some(i) => (&qname[..i], &qname[i + 1..]),
            None => ("", qname),
        };
        if prefix.is_empty() && is_attr {
            return local.to_string();
        }
        if prefix == "xml" {
            return qname.to_string();
        }
        let uri = self.scopes.iter().rev().find_map(|m| m.get(prefix));
        match uri.and_then(|u| canonical_prefix(u)) {
            Some("") => local.to_string(),
            Some(cp) => format!("{cp}:{local}"),
            None => qname.to_string(),
        }
    }
    /// Skips the prolog / misc and returns at the next '<' of an element or EOF.
    fn misc(&mut self) -> Result<(), String> {
        loop {
            self.skip_ws();
            if self.p >= self.b.len() {
                return Ok(());
            }
            if self.starts("<?") {
                self.skip_until("?>")?;
            } else if self.starts("<!--") {
                self.skip_until("-->")?;
            } else if self.starts("<!DOCTYPE") || self.starts("<!doctype") {
                // skip with bracket nesting
                let mut depth = 0i32;
                while self.p < self.b.len() {
                    let c = self.b[self.p];
                    self.p += 1;
                    if c == b'[' {
                        depth += 1;
                    } else if c == b']' {
                        depth -= 1;
                    } else if c == b'>' && depth <= 0 {
                        break;
                    }
                }
            } else {
                return Ok(());
            }
        }
    }
    fn element(&mut self, depth: usize) -> Result<Node, String> {
        if depth > 256 {
            return Err(self.err("nesting too deep"));
        }
        if !self.starts("<") {
            return Err(self.err("expected '<'"));
        }
        self.p += 1;
        let qname = self.name()?;
        let mut raw_attrs: Vec<(&str, String)> = Vec::new();
        let mut scope = HashMap::new();
        let self_closing;
        loop {
            self.skip_ws();
            if self.p >= self.b.len() {
                return Err(self.err("unexpected end in tag"));
            }
            if self.starts("/>") {
                self.p += 2;
                self_closing = true;
                break;
            }
            if self.starts(">") {
                self.p += 1;
                self_closing = false;
                break;
            }
            let an = self.name()?;
            self.skip_ws();
            if !self.starts("=") {
                return Err(self.err("expected '=' after attribute name"));
            }
            self.p += 1;
            self.skip_ws();
            let q = *self.b.get(self.p).ok_or_else(|| self.err("unexpected end"))?;
            if q != b'"' && q != b'\'' {
                return Err(self.err("attribute value must be quoted"));
            }
            self.p += 1;
            let st = self.p;
            while self.p < self.b.len() && self.b[self.p] != q {
                self.p += 1;
            }
            if self.p >= self.b.len() {
                return Err(self.err("unterminated attribute value"));
            }
            let val = decode_entities(&self.s[st..self.p]);
            self.p += 1;
            if an == "xmlns" {
                scope.insert(String::new(), val);
            } else if let Some(px) = an.strip_prefix("xmlns:") {
                scope.insert(px.to_string(), val);
            } else {
                raw_attrs.push((an, val));
            }
        }
        self.scopes.push(scope);
        let mut node = Node {
            name: self.resolve(qname, false),
            attrs: raw_attrs.into_iter().map(|(k, v)| (self.resolve(k, true), v)).collect(),
            children: Vec::new(),
        };
        if !self_closing {
            loop {
                if self.p >= self.b.len() {
                    return Err(self.err(&format!("missing </{qname}>")));
                }
                if self.starts("</") {
                    self.p += 2;
                    let en = self.name()?;
                    if en != qname {
                        return Err(self.err(&format!("</{en}> does not close <{qname}>")));
                    }
                    self.skip_ws();
                    if !self.starts(">") {
                        return Err(self.err("expected '>'"));
                    }
                    self.p += 1;
                    break;
                } else if self.starts("<!--") {
                    self.skip_until("-->")?;
                } else if self.starts("<![CDATA[") {
                    self.p += 9;
                    let st = self.p;
                    self.skip_until("]]>")?;
                    node.children.push(Child::Text(self.s[st..self.p - 3].to_string()));
                } else if self.starts("<?") {
                    self.skip_until("?>")?;
                } else if self.starts("<") {
                    let c = self.element(depth + 1)?;
                    node.children.push(Child::El(c));
                } else {
                    let st = self.p;
                    while self.p < self.b.len() && self.b[self.p] != b'<' {
                        self.p += 1;
                    }
                    let t = &self.s[st..self.p];
                    node.children.push(Child::Text(decode_entities(t)));
                }
            }
        }
        self.scopes.pop();
        Ok(node)
    }
}

/// Parses an XML document (UTF-8, or UTF-16 with BOM) into its root element.
pub fn parse(bytes: &[u8]) -> Result<Node, String> {
    let owned;
    let s: &str = if bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]) {
        let le = bytes[0] == 0xFF;
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| if le { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) })
            .collect();
        owned = String::from_utf16_lossy(&units);
        &owned
    } else {
        let b = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
        match std::str::from_utf8(b) {
            Ok(s) => s,
            Err(_) => {
                owned = String::from_utf8_lossy(b).into_owned();
                &owned
            }
        }
    };
    let mut p = Parser { s, b: s.as_bytes(), p: 0, scopes: Vec::new() };
    p.misc()?;
    if p.p >= p.b.len() {
        return Err("XML document is empty".into());
    }
    p.element(0)
}

/// Escapes text for element content and attribute values; drops characters XML 1.0 forbids.
pub fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            '\'' => o.push_str("&apos;"),
            '\t' | '\n' | '\r' => o.push(c),
            c if (c as u32) < 0x20 || c == '\u{FFFE}' || c == '\u{FFFF}' => {}
            c => o.push(c),
        }
    }
    o
}
