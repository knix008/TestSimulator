//! Delimited text (csv / tsv / txt): encoding detection, separator sniffing, RFC 4180 quoting.

use super::Loaded;
use crate::model::{Cell, Doc, Props, Sheet, Style, Styles};
use crate::numfmt::{self, Parsed};
use crate::value::Value;
use crate::Workbook;
use std::collections::HashMap;
use std::sync::Arc;

/// Year assumed for dates typed without one.
const YEAR: i64 = 2026;

/// Decodes text whatever its encoding: BOMs, UTF-8, UTF-16 without a BOM, otherwise CP949.
pub fn decode(bytes: &[u8]) -> String {
    crate::util::decode_text(bytes)
}

/// Splits records and fields; `sep` None sniffs among , \t ; |.
pub fn parse_rows(text: &str, sep: Option<char>) -> Vec<Vec<String>> {
    let sep = sep.unwrap_or_else(|| sniff(text));
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut at_start = true;
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if quoted {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    quoted = false;
                }
            } else {
                field.push(ch);
            }
            continue;
        }
        match ch {
            '"' if at_start => {
                quoted = true;
                at_start = false;
            }
            c if c == sep => {
                row.push(std::mem::take(&mut field));
                at_start = true;
            }
            '\r' | '\n' => {
                if ch == '\r' && chars.peek() == Some(&'\n') {
                    chars.next();
                }
                row.push(std::mem::take(&mut field));
                rows.push(std::mem::take(&mut row));
                at_start = true;
            }
            c => {
                field.push(c);
                at_start = false;
            }
        }
    }
    if !field.is_empty() || !row.is_empty() || quoted {
        row.push(field);
        rows.push(row);
    }
    rows
}

/// Field counts of the first records for a separator (quotes respected).
fn counts(text: &str, sep: char) -> Vec<usize> {
    let mut out = Vec::new();
    let mut n = 0;
    let mut quoted = false;
    for ch in text.chars() {
        if ch == '"' {
            quoted = !quoted;
        } else if !quoted && ch == sep {
            n += 1;
        } else if !quoted && ch == '\n' {
            out.push(n);
            n = 0;
            if out.len() >= 20 {
                return out;
            }
        }
    }
    if n > 0 {
        out.push(n);
    }
    out
}

/// The separator giving the most consistent non-zero field counts.
pub fn sniff(text: &str) -> char {
    let mut best = (',', 0usize, 0usize);
    for sep in [',', '\t', ';', '|'] {
        let c = counts(text, sep);
        let Some(&first) = c.first() else { continue };
        if first == 0 {
            continue;
        }
        let same = c.iter().filter(|&&x| x == first).count();
        // Prefer consistency, then more fields.
        if same > best.1 || (same == best.1 && first > best.2) {
            best = (sep, same, first);
        }
    }
    best.0
}

/// One typed field → cell (formulas parsed, numbers / dates with their implied format).
pub fn typed_cell(field: &str, styles: &mut Styles, cache: &mut HashMap<String, u32>) -> Option<Cell> {
    if field.is_empty() {
        return None;
    }
    if let Some(body) = field.strip_prefix('=').filter(|b| !b.trim().is_empty()) {
        if let Ok(expr) = crate::formula::parse(body) {
            return Some(Cell { input: format!("={}", crate::formula::print(&expr)), formula: Some(Arc::new(expr)), ..Default::default() });
        }
    }
    let (value, fmt) = match numfmt::parse_input(field, YEAR) {
        Parsed::Num(n, f) => (Value::Num(n), f),
        Parsed::Bool(b) => (Value::Bool(b), None),
        Parsed::Err(e) => (Value::Err(e), None),
        Parsed::Text(t) => (Value::Str(t), None),
    };
    let style = match fmt {
        Some(f) => *cache.entry(f.clone()).or_insert_with(|| styles.add(Style { num_fmt: Some(f), ..Default::default() })),
        None => 0,
    };
    Some(Cell { input: field.to_string(), value, style, ..Default::default() })
}

/// Rows of text → one sheet.
pub fn sheet_from_rows(name: &str, rows: &[Vec<String>], styles: &mut Styles) -> Sheet {
    let mut sheet = Sheet::new(name);
    let mut cache = HashMap::new();
    for (r, row) in rows.iter().enumerate() {
        for (c, field) in row.iter().enumerate() {
            if let Some(cell) = typed_cell(field, styles, &mut cache) {
                sheet.cells.insert((r as u32, c as u32), cell);
            }
        }
    }
    sheet
}

pub fn read(bytes: &[u8], sep: Option<char>) -> Result<Loaded, String> {
    let text = decode(bytes);
    let rows = parse_rows(&text, sep);
    let mut styles = Styles::default();
    let sheet = sheet_from_rows("Sheet1", &rows, &mut styles);
    Ok(Loaded { doc: Doc { sheets: vec![Arc::new(sheet)], names: vec![], props: Props::default(), active: 0, protection: None }, styles })
}

fn quote(field: &str, sep: char) -> String {
    if field.contains(sep) || field.contains(['"', '\n', '\r']) || field.starts_with(' ') || field.ends_with(' ') {
        format!("\"{}\"", field.replace('"', "\"\""))
    } else {
        field.to_string()
    }
}

/// A sheet's display text as delimited text (CRLF; UTF-8 with a BOM for commas).
pub fn write(wb: &Workbook, sheet: usize, sep: char) -> Vec<u8> {
    let mut out = String::new();
    if sep == ',' {
        out.push('\u{feff}');
    }
    if let Some(s) = wb.doc.sheets.get(sheet) {
        let (rows, cols) = s.extent();
        for r in 0..rows {
            let mut line: Vec<String> = Vec::with_capacity(cols as usize);
            for c in 0..cols {
                line.push(quote(&wb.display(sheet, r, c), sep));
            }
            while line.last().is_some_and(|f| f.is_empty()) {
                line.pop();
            }
            out.push_str(&line.join(&sep.to_string()));
            out.push_str("\r\n");
        }
    }
    out.into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn val(l: &Loaded, r: u32, c: u32) -> Value {
        l.doc.sheets[0].value(r, c).clone()
    }

    #[test]
    fn utf8_bom_and_quotes() {
        let l = read("\u{feff}a,\"b,c\",\"say \"\"hi\"\"\"\r\n\"line1\nline2\",2\r\n".as_bytes(), None).unwrap();
        assert_eq!(val(&l, 0, 0), Value::Str("a".into()));
        assert_eq!(val(&l, 0, 1), Value::Str("b,c".into()));
        assert_eq!(val(&l, 0, 2), Value::Str("say \"hi\"".into()));
        assert_eq!(val(&l, 1, 0), Value::Str("line1\nline2".into()));
        assert_eq!(val(&l, 1, 1), Value::Num(2.0));
    }

    #[test]
    fn utf16_and_euc_kr() {
        let mut bytes = vec![0xFF, 0xFE];
        for u in "이름,값\n홍길동,3\n".encode_utf16() {
            bytes.extend_from_slice(&u.to_le_bytes());
        }
        let l = read(&bytes, None).unwrap();
        assert_eq!(val(&l, 1, 0), Value::Str("홍길동".into()));
        assert_eq!(val(&l, 1, 1), Value::Num(3.0));
        // Without a BOM.
        let l = read(&bytes[2..], None).unwrap();
        assert_eq!(val(&l, 0, 1), Value::Str("값".into()));
        let (euc, _, _) = encoding_rs::EUC_KR.encode("가나,다라\n1,2\n");
        let l = read(&euc, None).unwrap();
        assert_eq!(val(&l, 0, 0), Value::Str("가나".into()));
        assert_eq!(val(&l, 1, 1), Value::Num(2.0));
    }

    #[test]
    fn sniffing() {
        assert_eq!(sniff("a;b;c\n1;2;3\n"), ';');
        assert_eq!(sniff("a\tb\n1\t2\n"), '\t');
        assert_eq!(sniff("a|b\n1|2\n"), '|');
        assert_eq!(sniff("a,b\n\"x;y\",2\n"), ',');
        assert_eq!(parse_rows("a;b\n1;2", None), vec![vec!["a", "b"], vec!["1", "2"]]);
        assert_eq!(parse_rows("a,b", Some('\t')), vec![vec!["a,b"]]);
    }

    #[test]
    fn typed_fields() {
        let l = read(b"\"1,234\",2026-12-18,50%,TRUE,=A1+1,=bad(\n", None).unwrap();
        assert_eq!(val(&l, 0, 0), Value::Num(1234.0));
        let s0 = l.doc.sheets[0].get(0, 0).unwrap().style;
        assert_eq!(l.styles.num_fmt(s0), "#,##0");
        assert_eq!(val(&l, 0, 1), Value::Num(46374.0));
        assert_eq!(l.styles.num_fmt(l.doc.sheets[0].get(0, 1).unwrap().style), "yyyy-mm-dd");
        assert_eq!(val(&l, 0, 2), Value::Num(0.5));
        assert_eq!(val(&l, 0, 3), Value::Bool(true));
        let f = l.doc.sheets[0].get(0, 4).unwrap();
        assert!(f.formula.is_some());
        assert_eq!(f.input, "=A1+1");
        assert_eq!(val(&l, 0, 5), Value::Str("=bad(".into()));
    }

    #[test]
    fn write_then_read() {
        let mut wb = Workbook::new("en");
        wb.set_input(0, 0, 0, "name, with comma").unwrap();
        wb.set_input(0, 0, 1, "2026-12-18").unwrap();
        wb.set_input(0, 1, 0, "say \"x\"").unwrap();
        wb.set_input(0, 1, 2, "1,234").unwrap();
        let bytes = write(&wb, 0, ',');
        assert!(bytes.starts_with(&[0xEF, 0xBB, 0xBF]));
        let text = String::from_utf8(bytes.clone()).unwrap();
        assert!(text.contains("\"name, with comma\",2026-12-18\r\n"));
        let l = read(&bytes, None).unwrap();
        assert_eq!(val(&l, 0, 0), Value::Str("name, with comma".into()));
        assert_eq!(val(&l, 0, 1), Value::Num(46374.0));
        assert_eq!(val(&l, 1, 0), Value::Str("say \"x\"".into()));
        assert_eq!(val(&l, 1, 2), Value::Num(1234.0));
        let tsv = write(&wb, 0, '\t');
        assert!(!tsv.starts_with(&[0xEF]));
        let l = read(&tsv, Some('\t')).unwrap();
        assert_eq!(val(&l, 0, 0), Value::Str("name, with comma".into()));
    }

    #[test]
    fn empty_fields_and_line_ends() {
        assert_eq!(parse_rows("a,,c\r\n,\r\nx", Some(',')), vec![vec!["a", "", "c"], vec!["", ""], vec!["x"]]);
        assert_eq!(parse_rows("\"\"\n", Some(',')), vec![vec![""]]);
        assert_eq!(parse_rows("", None), Vec::<Vec<String>>::new());
        assert_eq!(quote(" pad", ','), "\" pad\"");
        assert_eq!(quote("plain", ','), "plain");
        assert_eq!(quote("a\tb", '\t'), "\"a\tb\"");
    }
}
