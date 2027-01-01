//! Small helpers.
use serde_json::Value;

/// Reading arguments.
pub trait Args {
    fn s(&self, k: &str) -> &str;
    fn i(&self, k: &str) -> Option<i64>;
    fn n(&self, k: &str) -> Option<f64>;
    fn b(&self, k: &str) -> bool;
}
impl Args for Value {
    fn s(&self, k: &str) -> &str { self[k].as_str().unwrap_or("") }
    fn i(&self, k: &str) -> Option<i64> { self[k].as_i64().or_else(|| self[k].as_f64().map(|f| f as i64)) }
    fn n(&self, k: &str) -> Option<f64> { self[k].as_f64() }
    fn b(&self, k: &str) -> bool { self[k].as_bool().unwrap_or(false) }
}

/// Byte places of a text as the editor counts them: UTF-16 units, and lines from 1. Ask in rising order.
pub struct Places<'a> { text: &'a str, byte: usize, units: usize, line: usize }
impl<'a> Places<'a> {
    pub fn new(text: &'a str) -> Self { Places { text, byte: 0, units: 0, line: 1 } }
    /// (UTF-16 offset, line) of a byte offset.
    pub fn at(&mut self, byte: usize) -> (usize, usize) {
        if byte < self.byte { *self = Places::new(self.text) }
        for c in self.text[self.byte..byte].chars() { self.units += c.len_utf16(); if c == '\n' { self.line += 1 } }
        self.byte = byte;
        (self.units, self.line)
    }
}
/// The byte offset of a UTF-16 offset.
pub fn byte_of(text: &str, units: usize) -> usize {
    let mut n = 0;
    for (i, c) in text.char_indices() { if n >= units { return i } n += c.len_utf16() }
    text.len()
}
pub fn esc(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;") }

/// A path inside a project: forward slashes, no "." and "..".
pub fn tidy(path: &str) -> String {
    let p = path.replace('\\', "/");
    let mut out: Vec<&str> = vec![];
    for part in p.split('/') { match part { "" | "." => {} ".." => { out.pop(); } x => out.push(x) } }
    out.join("/")
}
pub fn folder(path: &str) -> &str { path.rfind('/').map_or("", |i| &path[..i]) }
