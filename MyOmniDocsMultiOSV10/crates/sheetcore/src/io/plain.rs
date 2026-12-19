//! The older exchange formats: DIF, SYLK (.slk), dBASE tables (.dbf) and text aligned with spaces (.prn),
//! and how delimited text is written (separator, encoding, quotes, what the cells show or hold).

use super::csv::sheet_from_rows;
use super::{input_for_value, Loaded};
use crate::dates;
use crate::formula::r1c1::{from_r1c1, to_r1c1};
use crate::model::{Cell, Doc, Props, Sheet, Style, Styles};
use crate::util::decode_text;
use crate::value::{num_text, ErrKind, Value};
use crate::Workbook;
use std::collections::HashMap;
use std::fmt::Write as _;
use std::sync::Arc;

/// One sheet as a read file.
pub fn one(sheet: Sheet, styles: Styles) -> Loaded {
    Loaded { doc: Doc { sheets: vec![Arc::new(sheet)], names: vec![], props: Props::default(), active: 0, protection: None }, styles }
}

/// Text as bytes: these formats know no Unicode, so the Korean code page is used where it has every letter.
fn ansi(text: &str) -> Vec<u8> {
    let (bytes, _, lost) = encoding_rs::EUC_KR.encode(text);
    if lost {
        text.as_bytes().to_vec()
    } else {
        bytes.into_owned()
    }
}

fn put(sheet: &mut Sheet, r: u32, c: u32, value: Value, style: u32, fmt: &str) {
    if !value.is_empty() {
        let input = input_for_value(&value, fmt);
        sheet.cells.insert((r, c), Cell { input, value, style, ..Default::default() });
    }
}

// ───────────────────────── delimited text, as asked

/// How text is written: `sep`, `encoding` (utf-8, utf-8-bom, utf-16, euc-kr …), `quote_all`, `values` (what the
/// cells hold instead of what they show), `formulas`, `lf` (line ends without a carriage return).
#[derive(Default, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TextOptions {
    pub sep: Option<String>,
    pub encoding: Option<String>,
    pub quote_all: bool,
    pub values: bool,
    pub formulas: bool,
    pub lf: bool,
}

pub fn encode(text: &str, encoding: &str) -> Result<Vec<u8>, String> {
    Ok(match encoding {
        "utf-8" => text.as_bytes().to_vec(),
        "utf-8-bom" => [&[0xEF, 0xBB, 0xBF], text.as_bytes()].concat(),
        "utf-16" => std::iter::once(0xFEFFu16).chain(text.encode_utf16()).flat_map(u16::to_le_bytes).collect(),
        other => encoding_rs::Encoding::for_label(other.as_bytes()).ok_or_else(|| format!("unknown encoding {other}"))?.encode(text).0.into_owned(),
    })
}

pub fn write_text(wb: &Workbook, sheet: usize, o: &TextOptions) -> Result<Vec<u8>, String> {
    let sep = o.sep.as_deref().unwrap_or(",");
    let end = if o.lf { "\n" } else { "\r\n" };
    let s = wb.doc.sheets.get(sheet).ok_or("no such sheet")?;
    let (rows, cols) = s.extent();
    let mut out = String::new();
    for r in 0..rows {
        let mut line: Vec<String> = (0..cols)
            .map(|c| {
                let value = s.value(r, c);
                let text = match (s.get(r, c), value) {
                    (Some(x), _) if o.formulas && x.formula.is_some() => x.input.clone(),
                    (Some(_), Value::Num(n)) if o.values => num_text(*n),
                    _ => wb.display(sheet, r, c),
                };
                let is_text = matches!(value, Value::Str(_));
                if (o.quote_all && is_text) || (!sep.is_empty() && text.contains(sep)) || text.contains(['"', '\n', '\r']) || text.starts_with(' ') || text.ends_with(' ') {
                    format!("\"{}\"", text.replace('"', "\"\""))
                } else {
                    text
                }
            })
            .collect();
        while line.last().is_some_and(String::is_empty) {
            line.pop();
        }
        out.push_str(&line.join(sep));
        out.push_str(end);
    }
    encode(&out, o.encoding.as_deref().unwrap_or("utf-8-bom"))
}

// ───────────────────────── DIF

pub fn read_dif(bytes: &[u8]) -> Result<Loaded, String> {
    let text = decode_text(bytes);
    let mut lines = text.lines();
    for l in lines.by_ref() {
        if l.trim().eq_ignore_ascii_case("DATA") {
            break;
        }
    }
    // The two lines of the DATA entry.
    lines.next();
    lines.next();
    let mut sheet = Sheet::new("Sheet1");
    let (mut r, mut c) = (-1i64, 0u32);
    while let Some(head) = lines.next() {
        let Some((kind, n)) = head.split_once(',') else { continue };
        let what = lines.next().unwrap_or("");
        match kind.trim() {
            "-1" if what.trim().eq_ignore_ascii_case("BOT") => {
                r += 1;
                c = 0;
            }
            "-1" => break,
            k => {
                let row = r.max(0) as u32;
                let value = if k == "1" {
                    let mut t = what.to_string();
                    // A text of several lines goes on to its closing quote.
                    while t.starts_with('"') && t.matches('"').count() % 2 == 1 {
                        let Some(more) = lines.next() else { break };
                        t.push('\n');
                        t.push_str(more);
                    }
                    Value::Str(t.strip_prefix('"').and_then(|x| x.strip_suffix('"')).unwrap_or(&t).replace("\"\"", "\""))
                } else {
                    match what.trim().to_ascii_uppercase().as_str() {
                        "TRUE" => Value::Bool(true),
                        "FALSE" => Value::Bool(false),
                        "NA" => Value::Err(ErrKind::NA),
                        "ERROR" => Value::Err(ErrKind::Value),
                        "NULL" => Value::Empty,
                        _ => n.trim().parse().map_or(Value::Empty, Value::Num),
                    }
                };
                if value != Value::Str(String::new()) {
                    put(&mut sheet, row, c, value, 0, "General");
                }
                c += 1;
            }
        }
    }
    if r < 0 {
        return Err("not a readable DIF file".into());
    }
    Ok(one(sheet, Styles::default()))
}

pub fn write_dif(wb: &Workbook, sheet: usize) -> Vec<u8> {
    let s = &wb.doc.sheets[sheet];
    let (rows, cols) = s.extent();
    let mut o = format!("TABLE\r\n0,1\r\n\"{}\"\r\nVECTORS\r\n0,{cols}\r\n\"\"\r\nTUPLES\r\n0,{rows}\r\n\"\"\r\nDATA\r\n0,0\r\n\"\"\r\n", s.name.replace('"', "\"\""));
    for r in 0..rows {
        o.push_str("-1,0\r\nBOT\r\n");
        for c in 0..cols {
            let _ = match s.value(r, c).clone() {
                Value::Num(n) => write!(o, "0,{}\r\nV\r\n", num_text(n)),
                Value::Bool(b) => write!(o, "0,{}\r\n{}\r\n", u8::from(b), if b { "TRUE" } else { "FALSE" }),
                Value::Err(ErrKind::NA) => write!(o, "0,0\r\nNA\r\n"),
                Value::Err(_) => write!(o, "0,0\r\nERROR\r\n"),
                _ => write!(o, "1,0\r\n\"{}\"\r\n", wb.display(sheet, r, c).replace('"', "\"\"")),
            };
        }
    }
    o.push_str("-1,0\r\nEOD\r\n");
    ansi(&o)
}

// ───────────────────────── SYLK

/// The fields of one record; `;;` stands for a semicolon.
fn fields(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut one = String::new();
    let mut it = line.chars().peekable();
    while let Some(ch) = it.next() {
        if ch != ';' {
            one.push(ch);
        } else if it.peek() == Some(&';') {
            it.next();
            one.push(';');
        } else {
            out.push(std::mem::take(&mut one));
        }
    }
    out.push(one);
    out
}

pub fn read_slk(bytes: &[u8]) -> Result<Loaded, String> {
    let text = decode_text(bytes);
    if !text.starts_with("ID") {
        return Err("not a readable SYLK file".into());
    }
    let mut styles = Styles::default();
    let mut sheet = Sheet::new("Sheet1");
    let mut formats: Vec<String> = Vec::new();
    let (mut r, mut c) = (0u32, 0u32);
    let mut looks: HashMap<(u32, u32), Style> = HashMap::new();
    for line in text.lines() {
        let f = fields(line);
        let mut at = |f: &[String]| {
            for x in f {
                let n = x.get(1..).and_then(|n| n.parse::<u32>().ok()).filter(|n| *n > 0);
                match (x.chars().next(), n) {
                    (Some('Y'), Some(n)) => r = (n - 1).min(1_048_575),
                    (Some('X'), Some(n)) => c = (n - 1).min(16_383),
                    _ => {}
                }
            }
            (r, c)
        };
        match f[0].as_str() {
            "P" => {
                if let Some(p) = f.get(1).and_then(|x| x.strip_prefix('P')) {
                    formats.push(p.to_string());
                }
            }
            "F" => {
                let p = at(&f[1..]);
                let mut s = Style::default();
                let mut whole = false;
                for x in &f[1..] {
                    if let Some(n) = x.strip_prefix('P').and_then(|n| n.parse::<usize>().ok()) {
                        s.num_fmt = formats.get(n).filter(|f| *f != "General").cloned();
                    } else if let Some(look) = x.strip_prefix('S') {
                        s.bold = look.contains('D').then_some(true);
                        s.italic = look.contains('I').then_some(true);
                    } else if let Some(w) = x.strip_prefix('W') {
                        let n: Vec<u32> = w.split(' ').filter_map(|n| n.parse().ok()).collect();
                        if let [a, b, w] = n[..] {
                            for k in a.max(1)..=b.min(16_384) {
                                sheet.col_widths.insert(k - 1, f64::from(w) * 7.0 + 5.0);
                            }
                        }
                        whole = true;
                    } else if x.starts_with(['C', 'R']) && x[1..].parse::<u32>().is_ok() {
                        whole = true;
                    }
                }
                if !whole && s != Style::default() {
                    looks.insert(p, s);
                }
            }
            "C" => {
                let (r, c) = at(&f[1..]);
                let mut value = Value::Empty;
                let mut formula = None;
                for x in &f[1..] {
                    if let Some(k) = x.strip_prefix('K') {
                        value = if let Some(t) = k.strip_prefix('"') {
                            Value::Str(t.strip_suffix('"').unwrap_or(t).replace("\"\"", "\"").replace("\u{1b} :", "\n"))
                        } else if k == "TRUE" || k == "FALSE" {
                            Value::Bool(k == "TRUE")
                        } else if let Some(e) = ErrKind::parse(k) {
                            Value::Err(e)
                        } else {
                            k.parse().map_or_else(|_| Value::Str(k.to_string()), Value::Num)
                        };
                    } else if let Some(e) = x.strip_prefix('E') {
                        formula = crate::formula::parse(&from_r1c1(e, r, c)).ok();
                    }
                }
                if let Some(expr) = formula {
                    sheet.cells.insert((r, c), Cell { input: format!("={}", crate::formula::print(&expr)), formula: Some(Arc::new(expr)), value, ..Default::default() });
                } else {
                    put(&mut sheet, r, c, value, 0, "General");
                }
            }
            "E" => break,
            _ => {}
        }
    }
    for (p, s) in looks {
        let fmt = s.num_fmt.clone().unwrap_or_default();
        let id = styles.add(s);
        let cell = sheet.cells.entry(p).or_default();
        cell.style = id;
        if cell.formula.is_none() && !fmt.is_empty() {
            cell.input = input_for_value(&cell.value, &fmt);
        }
    }
    Ok(one(sheet, styles))
}

pub fn write_slk(wb: &Workbook, sheet: usize) -> Vec<u8> {
    let s = &wb.doc.sheets[sheet];
    let mut formats = vec!["General".to_string()];
    let mut body = String::new();
    for ((r, c), cell) in &s.cells {
        let st = wb.styles.get(cell.style);
        let fmt = st.num_fmt.clone().unwrap_or_else(|| "General".into());
        let n = formats.iter().position(|f| *f == fmt).unwrap_or_else(|| {
            formats.push(fmt);
            formats.len() - 1
        });
        let look = format!("{}{}", if st.bold == Some(true) { "D" } else { "" }, if st.italic == Some(true) { "I" } else { "" });
        if n > 0 || !look.is_empty() {
            let look = if look.is_empty() { look } else { format!(";S{look}") };
            let _ = write!(body, "F;P{n};FG0G{look};Y{};X{}\r\n", r + 1, c + 1);
        }
        let k = match &cell.value {
            Value::Empty if cell.formula.is_none() => continue,
            Value::Num(n) => num_text(*n),
            Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
            Value::Err(e) => e.text().into(),
            Value::Str(t) => format!("\"{}\"", t.replace('"', "\"\"").replace("\r\n", "\n").replace('\n', "\u{1b} :").replace(';', ";;")),
            _ => format!("\"{}\"", wb.display(sheet, *r, *c).replace('"', "\"\"").replace(';', ";;")),
        };
        let e = cell.formula.as_ref().map(|f| format!(";E{}", to_r1c1(&crate::formula::print(f), *r, *c).replace(';', ";;"))).unwrap_or_default();
        let _ = write!(body, "C;Y{};X{};K{k}{e}\r\n", r + 1, c + 1);
    }
    let (rows, cols) = s.extent();
    let mut o = String::from("ID;PWXL;N;E\r\n");
    for f in &formats {
        let _ = write!(o, "P;P{}\r\n", f.replace(';', ";;"));
    }
    for (c, w) in &s.col_widths {
        let _ = write!(o, "F;W{} {} {}\r\n", c + 1, c + 1, ((w - 5.0) / 7.0).round().max(1.0));
    }
    let _ = write!(o, "B;Y{};X{};D0 0 {} {}\r\n{body}E\r\n", rows.max(1), cols.max(1), rows.max(1) - 1, cols.max(1) - 1);
    ansi(&o)
}

// ───────────────────────── dBASE

fn dbf_text(bytes: &[u8], page: u8) -> String {
    let end = bytes.iter().position(|b| *b == 0).unwrap_or(bytes.len());
    let b = &bytes[..end];
    let text = match page {
        0x03 | 0x57 | 0x58 | 0x59 => encoding_rs::WINDOWS_1252.decode(b).0.into_owned(),
        0x7B | 0x13 => encoding_rs::SHIFT_JIS.decode(b).0.into_owned(),
        0x7A | 0x4D => encoding_rs::GBK.decode(b).0.into_owned(),
        _ => decode_text(b),
    };
    text.trim_end().to_string()
}

pub fn read_dbf(bytes: &[u8]) -> Result<Loaded, String> {
    let bad = || "not a readable dBASE file".to_string();
    let u16at = |i: usize| bytes.get(i..i + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize).ok_or_else(bad);
    let count = bytes.get(4..8).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize).ok_or_else(bad)?;
    let (start, size) = (u16at(8)?, u16at(10)?);
    let page = *bytes.get(29).ok_or_else(bad)?;
    if start < 33 || size == 0 {
        return Err(bad());
    }
    let mut styles = Styles::default();
    let mut sheet = Sheet::new("Sheet1");
    let mut list: Vec<(u8, usize, usize, u32)> = Vec::new();
    let mut at = 1;
    for f in bytes.get(32..start.min(bytes.len())).ok_or_else(bad)?.chunks_exact(32) {
        if f[0] == 0x0D {
            break;
        }
        let kind = f[11].to_ascii_uppercase();
        // A text field may use both bytes for its length.
        let (len, dec) = if kind == b'C' { (f[16] as usize | (f[17] as usize) << 8, 0) } else { (f[16] as usize, f[17] as usize) };
        let fmt = match kind {
            b'D' => Some("yyyy-mm-dd".to_string()),
            b'T' => Some("yyyy-mm-dd hh:mm".to_string()),
            b'N' | b'F' if dec > 0 => Some(format!("0.{}", "0".repeat(dec.min(15)))),
            _ => None,
        };
        let style = if fmt.is_some() { styles.add(Style { num_fmt: fmt, ..Default::default() }) } else { 0 };
        put(&mut sheet, 0, list.len() as u32, Value::Str(dbf_text(&f[..11], page)), 0, "General");
        list.push((kind, at, len, style));
        at += len;
    }
    let mut row = 0;
    for rec in bytes.get(start..).unwrap_or(&[]).chunks_exact(size).take(count.min(1_048_575)) {
        // A deleted record.
        if rec[0] == b'*' {
            continue;
        }
        row += 1;
        for (c, (kind, at, len, style)) in list.iter().enumerate() {
            let Some(raw) = rec.get(*at..at + len) else { continue };
            let text = || String::from_utf8_lossy(raw).trim().to_string();
            let long = |i: usize| raw.get(i..i + 4).map_or(0, |b| i32::from_le_bytes([b[0], b[1], b[2], b[3]]));
            let eight = || raw.try_into().unwrap_or([0u8; 8]);
            let value = match kind {
                b'N' | b'F' => text().parse().map_or(Value::Empty, Value::Num),
                b'L' => match text().as_str() {
                    "T" | "t" | "Y" | "y" => Value::Bool(true),
                    "F" | "f" | "N" | "n" => Value::Bool(false),
                    _ => Value::Empty,
                },
                b'D' => {
                    let t = text();
                    let n = |a: usize, b: usize| t.get(a..b).and_then(|x| x.parse::<i64>().ok());
                    match (n(0, 4), n(4, 6), n(6, 8)) {
                        (Some(y), Some(m), Some(d)) => dates::serial(y, m, d).map_or(Value::Empty, Value::Num),
                        _ => Value::Empty,
                    }
                }
                b'I' | b'+' => Value::Num(f64::from(long(0))),
                b'B' | b'O' if *len == 8 => Value::Num(f64::from_le_bytes(eight())),
                b'Y' if *len == 8 => Value::Num(i64::from_le_bytes(eight()) as f64 / 10_000.0),
                // A Julian day number and the milliseconds of the day.
                b'T' if *len == 8 && long(0) > 0 => Value::Num(f64::from(long(0)) - 2_415_019.0 + f64::from(long(4)) / 86_400_000.0),
                b'C' => Value::Str(dbf_text(raw, page)),
                _ => Value::Empty,
            };
            if value != Value::Str(String::new()) {
                let fmt = styles.num_fmt(*style).to_string();
                put(&mut sheet, row, c as u32, value, *style, &fmt);
            }
        }
    }
    Ok(one(sheet, styles))
}

/// As many bytes of a text as fit, never half a letter.
fn cut(text: &str, max: usize) -> Vec<u8> {
    let mut b = Vec::new();
    for ch in text.chars() {
        let x = ansi(&ch.to_string());
        if b.len() + x.len() > max {
            break;
        }
        b.extend(x);
    }
    b
}

/// The sheet as a table: its first row names the fields.
pub fn write_dbf(wb: &Workbook, sheet: usize) -> Result<Vec<u8>, String> {
    let s = &wb.doc.sheets[sheet];
    let (rows, cols) = s.extent();
    let cols = cols.min(255);
    // Per field: its name, its kind, its length, its decimals.
    let mut list: Vec<(Vec<u8>, u8, usize, usize)> = Vec::new();
    for c in 0..cols {
        let mut name = cut(&wb.display(sheet, 0, c).trim().to_uppercase().replace(char::is_whitespace, "_"), 10);
        if name.is_empty() || list.iter().any(|f| f.0 == name) {
            name = format!("FIELD{}", c + 1).into_bytes();
        }
        let values: Vec<(u32, Value)> = (1..rows).map(|r| (r, s.value(r, c).clone())).filter(|(_, v)| !v.is_empty()).collect();
        let all = |f: fn(&Value) -> bool| !values.is_empty() && values.iter().all(|(_, v)| f(v));
        let day = |r: u32, v: &Value| crate::numfmt::is_date_format(wb.styles.num_fmt(s.get(r, c).map_or(0, |x| x.style))) && matches!(v, Value::Num(n) if n.fract() == 0.0 && *n >= 1.0);
        let (kind, len, dec) = if all(|v| matches!(v, Value::Bool(_))) {
            (b'L', 1, 0)
        } else if all(|v| matches!(v, Value::Num(_))) {
            if values.iter().all(|(r, v)| day(*r, v)) {
                (b'D', 8, 0)
            } else {
                let dec = values.iter().map(|(_, v)| if let Value::Num(n) = v { num_text(*n).split_once('.').map_or(0, |x| x.1.len()) } else { 0 }).max().unwrap_or(0);
                (b'N', 20, dec.min(15))
            }
        } else {
            let len = values.iter().map(|(r, _)| ansi(&wb.display(sheet, *r, c)).len()).max().unwrap_or(1);
            (b'C', len.clamp(1, 254), 0)
        };
        list.push((name, kind, len, dec));
    }
    if list.is_empty() {
        return Err("the sheet is empty".into());
    }
    let size = 1 + list.iter().map(|f| f.2).sum::<usize>();
    let start = 32 + 32 * list.len() + 1;
    let mut b = vec![0x03, 126, 1, 1];
    b.extend(rows.saturating_sub(1).to_le_bytes());
    b.extend((start as u16).to_le_bytes());
    b.extend(u16::try_from(size).map_err(|_| "the rows are too long for this format")?.to_le_bytes());
    b.resize(32, 0);
    b[29] = 0x78; // the Korean code page
    for (name, kind, len, dec) in &list {
        let mut d = name.clone();
        d.resize(11, 0);
        d.extend([*kind, 0, 0, 0, 0, *len as u8, *dec as u8]);
        d.resize(32, 0);
        b.extend(d);
    }
    b.push(0x0D);
    for r in 1..rows {
        b.push(b' ');
        for (c, (_, kind, len, dec)) in list.iter().enumerate() {
            let mut x = match (kind, s.value(r, c as u32).clone()) {
                (b'L', Value::Bool(t)) => vec![if t { b'T' } else { b'F' }],
                (b'L', _) => vec![b'?'],
                (b'D', Value::Num(n)) => {
                    let (y, m, d) = dates::ymd(n);
                    format!("{y:04}{m:02}{d:02}").into_bytes()
                }
                (b'N', Value::Num(n)) => format!("{n:>20.*}", *dec).into_bytes(),
                (b'C', v) if !v.is_empty() => cut(&wb.display(sheet, r, c as u32), *len),
                _ => Vec::new(),
            };
            x.resize(*len, b' ');
            b.extend(x);
        }
    }
    b.push(0x1A);
    Ok(b)
}

// ───────────────────────── text aligned with spaces

/// How many columns a letter takes: East Asian ones take two.
fn wide(ch: char) -> usize {
    if matches!(ch as u32, 0x1100..=0x115F | 0x2E80..=0xA4CF | 0xAC00..=0xD7A3 | 0xF900..=0xFAFF | 0xFE30..=0xFE6F | 0xFF00..=0xFF60 | 0xFFE0..=0xFFE6 | 0x20000..=0x3FFFD) {
        2
    } else {
        1
    }
}

pub fn write_prn(wb: &Workbook, sheet: usize) -> Vec<u8> {
    let s = &wb.doc.sheets[sheet];
    let (rows, cols) = s.extent();
    let len = |t: &str| t.chars().map(wide).sum::<usize>();
    let shown: Vec<Vec<String>> = (0..rows).map(|r| (0..cols).map(|c| wb.display(sheet, r, c).replace(['\r', '\n'], " ")).collect()).collect();
    // As wide as the column, and at least what it holds: nothing is cut or runs together.
    let widths: Vec<usize> = (0..cols)
        .map(|c| {
            let widest = shown.iter().map(|l| len(&l[c as usize]) + 1).max().unwrap_or(0);
            widest.max(((s.col_widths.get(&c).copied().unwrap_or(s.default_col_width) - 5.0) / 7.0).round().max(1.0) as usize)
        })
        .collect();
    let mut o = String::new();
    for (r, texts) in shown.iter().enumerate() {
        let mut line = String::new();
        for (c, text) in texts.iter().enumerate() {
            let pad = " ".repeat(widths[c].saturating_sub(len(text) + 1));
            let (r, c) = (r as u32, c as u32);
            let right = match wb.styles.get(s.get(r, c).map_or(0, |x| x.style)).h_align.as_deref() {
                Some("right") => true,
                Some("left" | "center") => false,
                _ => matches!(s.value(r, c), Value::Num(_)),
            };
            line += &if right { format!("{pad}{text} ") } else { format!("{text}{pad} ") };
        }
        o.push_str(line.trim_end());
        o.push_str("\r\n");
    }
    ansi(&o)
}

/// Lines of text whose columns are aligned: a column of spaces in every line separates two columns.
pub fn read_prn(bytes: &[u8]) -> Result<Loaded, String> {
    let text = decode_text(bytes);
    // Each line as (place, letter).
    let mut lines: Vec<Vec<(usize, char)>> = Vec::new();
    for l in text.lines() {
        let mut at = 0;
        lines.push(
            l.chars()
                .map(|ch| {
                    at += wide(ch);
                    (at - wide(ch), ch)
                })
                .collect(),
        );
    }
    let width = lines.iter().flatten().map(|(p, ch)| p + wide(*ch)).max().unwrap_or(0);
    let mut used = vec![false; width + 1];
    for (p, ch) in lines.iter().flatten().filter(|(_, ch)| !ch.is_whitespace()) {
        used[*p..p + wide(*ch)].fill(true);
    }
    let mut spans: Vec<(usize, usize)> = Vec::new();
    let mut from = None;
    for (i, u) in used.iter().enumerate() {
        match (u, from) {
            (true, None) => from = Some(i),
            (false, Some(a)) => {
                spans.push((a, i));
                from = None;
            }
            _ => {}
        }
    }
    // A heading at the left of a column of numbers at its right: two places that no line fills both are one column.
    let filled = |l: &[(usize, char)], (a, b): (usize, usize)| l.iter().any(|(p, ch)| *p >= a && *p < b && !ch.is_whitespace());
    let mut i = 1;
    while i < spans.len() {
        if lines.iter().any(|l| filled(l, spans[i - 1]) && filled(l, spans[i])) {
            i += 1;
        } else {
            spans[i - 1].1 = spans[i].1;
            spans.remove(i);
        }
    }
    let field = |l: &[(usize, char)], (a, b): (usize, usize)| l.iter().filter(|(p, _)| *p >= a && *p < b).map(|x| x.1).collect::<String>().trim().to_string();
    let rows: Vec<Vec<String>> = lines.iter().map(|l| spans.iter().map(|s| field(l, *s)).collect()).collect();
    let mut styles = Styles::default();
    let sheet = sheet_from_rows("Sheet1", &rows, &mut styles);
    Ok(one(sheet, styles))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn book() -> Workbook {
        let mut wb = Workbook::new("en");
        for (r, row) in [["이름", "Amount", "Day", "Paid"], ["a;\"b\"", "1.5", "2026-12-18", "TRUE"], ["홍길동", "-20", "2026-01-02", "FALSE"], ["", "=SUM(B2:B3)", "", ""]].iter().enumerate() {
            for (c, t) in row.iter().enumerate() {
                wb.set_input(0, r as u32, c as u32, t).unwrap();
            }
        }
        wb.recalc_all();
        wb
    }
    pub(crate) fn grid(l: Loaded) -> Vec<Vec<Value>> {
        let mut wb = l.into_workbook("en");
        wb.recalc_all();
        values(&wb)
    }
    pub(crate) fn values(wb: &Workbook) -> Vec<Vec<Value>> {
        let s = &wb.doc.sheets[0];
        let (r, c) = s.extent();
        (0..r).map(|r| (0..c).map(|c| s.value(r, c).clone()).collect()).collect()
    }

    #[test]
    fn dif_and_back() {
        let b = book();
        assert_eq!(grid(read_dif(&write_dif(&b, 0)).unwrap()), values(&b));
        assert!(read_dif(b"nothing").is_err());
    }

    #[test]
    fn sylk_keeps_formulas_and_formats() {
        let b = book();
        let bytes = write_slk(&b, 0);
        let text = decode_text(&bytes);
        assert!(text.contains("C;Y4;X2;K-18.5;ESUM(R[-2]C:R[-1]C)"), "{text}");
        assert!(text.contains(r#"K"a;;""b"""#), "{text}");
        let wb = read_slk(&bytes).unwrap().into_workbook("en");
        assert_eq!(wb.doc.sheets[0].get(3, 1).unwrap().input, "=SUM(B2:B3)");
        assert_eq!(wb.display(0, 1, 2), "2026-12-18");
        assert_eq!(wb.display(0, 1, 0), "a;\"b\"");
        assert_eq!(wb.display(0, 2, 0), "홍길동");
        // Written by another program: a number, a name and a format.
        let l = read_slk(b"ID;PABC\r\nP;PGeneral\r\nP;P0.00\r\nF;P1;F2;Y1;X1\r\nC;X1;Y1;K3\r\nC;X2;K\"x\"\r\nC;X3;ER1C1*2;K6\r\nE\r\n").unwrap().into_workbook("en");
        assert_eq!((l.display(0, 0, 0), l.display(0, 0, 1), l.doc.sheets[0].get(0, 2).unwrap().input.clone()), ("3.00".into(), "x".into(), "=$A$1*2".into()));
    }

    #[test]
    fn dbase_and_back() {
        let bytes = write_dbf(&book(), 0).unwrap();
        assert_eq!(bytes.len(), 32 + 32 * 4 + 1 + 3 * (1 + 6 + 20 + 8 + 1) + 1);
        let g = grid(read_dbf(&bytes).unwrap());
        assert_eq!(g[0], ["이름", "AMOUNT", "DAY", "PAID"].map(|t| Value::Str(t.into())));
        assert_eq!(g[1], vec![Value::Str("a;\"b\"".into()), Value::Num(1.5), Value::Num(46374.0), Value::Bool(true)]);
        assert_eq!(g[3][1], Value::Num(-18.5));
        assert!(read_dbf(b"short").is_err());
    }

    #[test]
    fn aligned_text_and_back() {
        let g = grid(read_prn(&write_prn(&book(), 0)).unwrap());
        assert_eq!(g[2], vec![Value::Str("홍길동".into()), Value::Num(-20.0), Value::Num(46024.0), Value::Bool(false)]);
    }

    #[test]
    fn text_as_asked() {
        let b = book();
        let o = TextOptions { sep: Some(";".into()), encoding: Some("euc-kr".into()), quote_all: true, formulas: true, lf: true, ..Default::default() };
        let t = encoding_rs::EUC_KR.decode(&write_text(&b, 0, &o).unwrap()).0.into_owned();
        assert_eq!(t, "\"이름\";\"Amount\";\"Day\";\"Paid\"\n\"a;\"\"b\"\"\";1.5;2026-12-18;TRUE\n\"홍길동\";-20;2026-01-02;FALSE\n;=SUM(B2:B3)\n");
        assert!(write_text(&b, 0, &TextOptions { encoding: Some("utf-16".into()), ..Default::default() }).unwrap().starts_with(&[0xFF, 0xFE, 0x74, 0xC7]));
        let v = String::from_utf8(write_text(&b, 0, &TextOptions { values: true, encoding: Some("utf-8".into()), ..Default::default() }).unwrap()).unwrap();
        assert!(v.contains("1.5,46374,TRUE"), "{v}");
    }
}
